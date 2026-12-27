import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { ClaudeAssistant } from '../electron/claude-assistant';
import type { AssistantResult } from '../electron/lesson-assistant';
import { LessonHistory } from '../electron/history';
import { WhisperEngine } from '../electron/whisper';
import { LessonStream } from '../shared/lesson-stream';

const SUCCESS = { type: 'result', subtype: 'success', is_error: false, result: 'done' };
const LESSON = '{"part":{"id":"a","shape":"sphere","color":"#112233","position":[0,0,0],"radius":1}}\n{"say":"Hello.","steps":[]}\n';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reliability-'));

function harness(limits: object = {}, signedIn: () => Promise<boolean> = async () => true) {
  const children: { questions: string[]; answer: () => void; killed: boolean }[] = [];
  const results: AssistantResult[] = [];
  const assistant = new ClaudeAssistant(
    temporary(),
    { onItem: () => undefined, onFinished: result => results.push(result) },
    () => {
      const child = new EventEmitter() as ChildProcessWithoutNullStreams;
      const stdout = new PassThrough();
      const send = (message: unknown) => stdout.write(`${JSON.stringify(message)}\n`);
      const entry = {
        questions: [] as string[],
        killed: false,
        answer: () => {
          send({ type: 'stream_event', event: { delta: { type: 'text_delta', text: LESSON } } });
          send(SUCCESS);
        },
      };
      const stdin = new Writable({
        write(chunk, _encoding, done) {
          for (const line of String(chunk).split('\n').filter(Boolean)) {
            const message = JSON.parse(line);
            if (message.type === 'user') entry.questions.push(message.message.content[0].text);
          }
          done();
        },
      });
      Object.assign(child, { stdout, stderr: new PassThrough(), stdin, kill: () => (entry.killed = true) });
      children.push(entry);
      return child;
    },
    signedIn,
    'test-model',
    limits,
  );
  return { assistant, children, results };
}

test('a question replaced while Claude is still starting does not block the new one', async () => {
  let ready = (_: boolean) => {};
  const h = harness({}, () => new Promise(resolve => (ready = resolve)));
  const first = h.assistant.ask('First');
  await h.assistant.cancel();
  assert.equal(h.assistant.busy, false);
  const second = h.assistant.ask('Second');
  ready(true);
  await Promise.all([first, second]);
  await wait(20);
  assert.deepEqual(h.children.map(child => child.questions), [['Second']]);
  h.children[0].answer();
  await wait(20);
  assert.deepEqual(h.results.map(result => result.outcome), ['cancelled', 'lesson']);
});

test('after an answer that never comes, the next question still works', async () => {
  const h = harness({ turnTimeoutMs: 40 });
  await h.assistant.ask('Lost');
  await wait(80);
  assert.equal(h.results[0].outcome, 'error');
  await h.assistant.ask('Next');
  h.children.at(-1)!.answer();
  await wait(20);
  assert.equal(h.results[1]?.outcome, 'lesson');
  assert.equal(h.children[0].killed, true);
  h.assistant.stop();
});

test('a session left idle, or grown long, is replaced by a fresh one', async () => {
  const idle = harness({ idleResetMs: 40 });
  await idle.assistant.ask('One');
  idle.children[0].answer();
  await wait(100);
  assert.equal(idle.children[0].killed, true);
  assert.equal(idle.children.length, 2, 'the new one is started ahead of the next question');
  await wait(80);
  assert.equal(idle.children.length, 2, 'an unused session is left alone');
  idle.assistant.stop();

  const long = harness({ maxQuestions: 2 });
  for (const question of ['One', 'Two', 'Three']) {
    await long.assistant.ask(question);
    long.children.at(-1)!.answer();
    await wait(30);
  }
  assert.deepEqual(long.children.map(child => child.questions), [['One', 'Two'], ['Three']]);
  long.assistant.stop();
});

test('a stage name that matches a built-in property cannot crash the app', () => {
  const stream = new LessonStream();
  stream.push('{"title":"Heart"}\n{"say":"It pumps blood.","steps":[]}\n{"model":{"type":"heart"}}\n');
  const items = stream.push('{"say":"Next.","steps":[{"op":"phase","part":"model","name":"constructor"}]}\n');
  assert.equal(items[0]?.kind, 'line');
});

const sha = async (text: string) => (await import('node:crypto')).createHash('sha256').update(text).digest('hex');

test('a damaged speech program is downloaded again instead of failing forever', async () => {
  const directory = temporary();
  fs.mkdirSync(path.join(directory, 'program'));
  const whisper = new WhisperEngine({
    directory,
    files: { program: { url: 'https://example.test/p', sha256: await sha('body') }, model: { url: 'https://example.test/m', sha256: await sha('body') } },
    fetcher: (async () => new Response('body')) as unknown as typeof fetch,
    extract: async (_zip, destination) => fs.writeFileSync(path.join(destination, 'whisper-cli.exe'), 'exe'),
  });
  assert.match((await whisper.install()).program, /whisper-cli\.exe$/);
});

test('a disk error while downloading is reported, not thrown past everything', async () => {
  const directory = temporary();
  // A folder where the partial file should go makes the write fail.
  fs.mkdirSync(path.join(directory, 'ggml-base.en.bin.partial'));
  const whisper = new WhisperEngine({ directory, fetcher: (async () => new Response('body')) as unknown as typeof fetch, extract: async () => undefined });
  await assert.rejects(whisper.install(), /EISDIR|EPERM|EACCES|illegal/i);
});

test('lessons survive a restart, newest first, and a damaged file is left out', () => {
  const directory = path.join(temporary(), 'lessons');
  const lesson = (title: string) => ({ version: 1 as const, title, parts: [{ id: 'a', shape: 'sphere' as const, color: '#112233', position: [0, 0, 0] as [number, number, number], radius: 1 }], lines: [{ say: 'Hi.', steps: [] }] });
  const history = new LessonHistory(directory);
  assert.equal(history.lessons.length, 0);
  for (let i = 0; i < 52; i++) history.add(lesson(`Lesson ${i}`));
  fs.writeFileSync(path.join(directory, 'lesson-1.json'), '{broken');
  fs.writeFileSync(path.join(directory, 'notes.txt'), 'mine');

  const reopened = new LessonHistory(directory);
  assert.equal(reopened.lessons.length, 50);
  assert.equal(reopened.lessons[0].lesson.title, 'Lesson 51');
  reopened.clear();
  assert.equal(new LessonHistory(directory).lessons.length, 0);
  assert.ok(fs.existsSync(path.join(directory, 'notes.txt')), 'only its own files are deleted');
});
