import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { ClaudeAssistant, claudeArguments } from '../electron/claude-assistant';
import { INSTRUCTIONS, SCREEN_NOTE, type AssistantResult } from '../electron/lesson-assistant';
import type { StreamItem } from '../shared/lesson-stream';

const tick = async () => {
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
};

const PART = '{"part":{"id":"a","shape":"sphere","color":"#112233","position":[0,0,0],"radius":1}}\n';
const LINE = '{"say":"Hello.","steps":[{"op":"show","part":"a"}]}\n';

const SUCCESS = { type: 'result', subtype: 'success', is_error: false, result: 'done' };
const INTERRUPTED = { type: 'result', subtype: 'error_during_execution', is_error: true };

function makeChild() {
  const child = new EventEmitter() as ChildProcessWithoutNullStreams;
  const received: any[] = [];
  const stdout = new PassThrough();
  const stdin = new Writable({
    write(chunk, _encoding, callback) {
      for (const line of String(chunk).split('\n')) if (line.trim()) received.push(JSON.parse(line));
      callback();
    },
  });
  Object.assign(child, { stdout, stderr: new PassThrough(), stdin, kill: () => true });
  const send = (message: unknown) => stdout.write(`${JSON.stringify(message)}\n`);
  const write = (text: string) => send({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
  return { child, received, send, write };
}

function harness(options: { signedIn?: boolean } = {}) {
  const children: ReturnType<typeof makeChild>[] = [];
  const spawned: { cwd: string; args: string[] }[] = [];
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-assistant-'));
  const items: StreamItem[] = [];
  const results: AssistantResult[] = [];
  const assistant = new ClaudeAssistant(
    cwd,
    { onItem: item => items.push(item), onFinished: result => results.push(result) },
    (dir, args) => {
      spawned.push({ cwd: dir, args });
      const made = makeChild();
      children.push(made);
      return made.child;
    },
    async () => options.signedIn !== false,
    'test-model',
  );
  return { assistant, cwd, children, spawned, items, results, current: () => children[children.length - 1] };
}

test('claudeArguments switches everything off and points at the instructions file', () => {
  const args = claudeArguments('/x/instructions.md', 'm');
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.ok(args.includes('--safe-mode'));
  assert.ok(args.includes('--no-session-persistence'));
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(args[args.indexOf('--system-prompt-file') + 1], '/x/instructions.md');
  assert.equal(args[args.indexOf('--model') + 1], 'm');
});

test('the spawned process is locked down and reads INSTRUCTIONS from its file', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  assert.equal(h.spawned.length, 1);
  assert.equal(h.spawned[0].cwd, h.cwd);
  const args = h.spawned[0].args;
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.ok(args.includes('--safe-mode'));
  assert.ok(args.includes('--no-session-persistence'));
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(args[args.indexOf('--model') + 1], 'test-model');
  const file = args[args.indexOf('--system-prompt-file') + 1];
  assert.equal(fs.readFileSync(file, 'utf8'), INSTRUCTIONS);
});

test('pieces reach the overlay as they are written, before the result arrives', async () => {
  const h = harness();
  await h.assistant.ask('How do gears work?');
  await tick();
  const c = h.current();
  assert.deepEqual(c.received[0].message.content[0], { type: 'text', text: 'How do gears work?' });
  c.write(PART);
  c.write(LINE.slice(0, 10));
  await tick();
  assert.deepEqual(h.items.map(item => item.kind), ['part']);
  c.write(LINE.slice(10));
  await tick();
  assert.deepEqual(h.items.map(item => item.kind), ['part', 'line']);
  assert.equal(h.results.length, 0);
  assert.equal(h.assistant.busy, true);

  c.send(SUCCESS);
  await tick();
  assert.equal(h.results.length, 1);
  assert.equal(h.results[0].outcome, 'lesson');
  assert.equal(h.assistant.busy, false);
});

test('a data-URL picture is sent as a base64 image block', async () => {
  const h = harness();
  await h.assistant.ask('What is this?', 'data:image/jpeg;base64,AAAA');
  await tick();
  const message = h.current().received[0];
  assert.equal(message.type, 'user');
  assert.equal(message.message.role, 'user');
  assert.equal(message.message.content[0].text, 'What is this?');
  assert.deepEqual(message.message.content[1], { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } });
});

test('a whole-screen picture is labeled, a circled one is not', async () => {
  const screen = harness();
  await screen.assistant.ask('Why is the sky blue?', 'data:image/jpeg;base64,AAAA', 'screen');
  await tick();
  assert.equal(screen.current().received[0].message.content[0].text, `Why is the sky blue?\n\n${SCREEN_NOTE}`);

  const circled = harness();
  await circled.assistant.ask('Why is the sky blue?', 'data:image/jpeg;base64,AAAA', 'circled');
  await tick();
  assert.equal(circled.current().received[0].message.content[0].text, 'Why is the sky blue?');
});

test('a picture that is not a data URL is reported as an error', async () => {
  const h = harness();
  await h.assistant.ask('What is this?', 'https://example.com/a.png');
  await tick();
  assert.equal(h.results.length, 1);
  assert.equal(h.results[0].outcome, 'error');
  assert.equal(h.assistant.busy, false);
});

test('not being signed in gives instructions, and no process is started', async () => {
  const h = harness({ signedIn: false });
  await h.assistant.ask('Explain');
  await tick();
  assert.equal(h.spawned.length, 0);
  assert.equal(h.results.length, 1);
  assert.equal(h.results[0].outcome, 'error');
  assert.match((h.results[0] as { message: string }).message, /sign/i);
});

test('cancelling interrupts the answer and reports cancelled exactly once', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  const c = h.current();
  c.write(PART);
  await tick();
  assert.equal(h.items.length, 1);

  await h.assistant.cancel();
  await tick();
  const interrupt = c.received.find(m => m.type === 'control_request');
  assert.equal(interrupt.request.subtype, 'interrupt');
  assert.match(interrupt.request_id, /^stop-/);
  assert.deepEqual(h.results, [{ outcome: 'cancelled' }]);

  c.write(LINE);
  c.send(INTERRUPTED);
  await tick();
  assert.equal(h.items.length, 1);
  assert.deepEqual(h.results, [{ outcome: 'cancelled' }]);
});

test('a late result from a cancelled answer cannot finish the next question', async () => {
  const h = harness();
  await h.assistant.ask('First');
  await tick();
  const c = h.current();
  c.write(PART);
  await tick();
  await h.assistant.cancel();
  await h.assistant.ask('Second');
  await tick();
  assert.equal(h.spawned.length, 1);
  assert.equal(c.received.filter(m => m.type === 'user').length, 2);

  // The old answer's leftovers: a delta, then its result.
  c.write(LINE);
  await tick();
  assert.equal(h.items.length, 1, 'only the part streamed before cancelling');
  c.send(INTERRUPTED);
  await tick();
  assert.equal(h.assistant.busy, true);
  assert.deepEqual(h.results.map(r => r.outcome), ['cancelled']);

  // Now the new answer.
  c.write(PART + LINE);
  await tick();
  assert.equal(h.items.length, 3);
  c.send(SUCCESS);
  await tick();
  assert.deepEqual(h.results.map(r => r.outcome), ['cancelled', 'lesson']);
  assert.equal(h.assistant.busy, false);
});

test('an error result with no lines reports the result text', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  h.current().send({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in' });
  await tick();
  assert.equal(h.results.length, 1);
  assert.equal(h.results[0].outcome, 'error');
  assert.match((h.results[0] as { message: string }).message, /Not logged in/);
});

test('a plain-text answer falls back to its text', async () => {
  const h = harness();
  await h.assistant.ask('Hello');
  await tick();
  const c = h.current();
  c.write('Hello there.');
  c.send(SUCCESS);
  await tick();
  assert.deepEqual(h.results, [{ outcome: 'text', text: 'Hello there.' }]);
});

test('the process exiting mid-question is an error, and the next question starts a new process', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  h.current().child.emit('exit', 1);
  await tick();
  assert.equal(h.results.length, 1);
  assert.equal(h.results[0].outcome, 'error');
  assert.equal(h.assistant.busy, false);

  await h.assistant.ask('Again');
  await tick();
  assert.equal(h.spawned.length, 2);
  assert.equal(h.children[1].received.filter(m => m.type === 'user').length, 1);
});

test('permission requests from Claude are always refused', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  const c = h.current();
  c.send({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool' } });
  await tick();
  const reply = c.received.find(m => m.type === 'control_response');
  assert.ok(reply);
  assert.equal(reply.response.subtype, 'error');
  assert.equal(reply.response.request_id, 'r1');
});

test('a second question reuses the same process, so Claude remembers the first', async () => {
  const h = harness();
  await h.assistant.ask('First');
  await tick();
  const c = h.current();
  c.write(PART + LINE);
  c.send(SUCCESS);
  await tick();
  assert.equal(h.results[0].outcome, 'lesson');

  await h.assistant.ask('Second');
  await tick();
  assert.equal(h.spawned.length, 1);
  assert.deepEqual(c.received.filter(m => m.type === 'user').map(m => m.message.content[0].text), ['First', 'Second']);
});

test('what a question is about goes after it, before any screen note', async () => {
  const h = harness();
  await h.assistant.ask('What does it do?', 'data:image/jpeg;base64,AAAA', 'screen', '(I clicked "Fan")');
  await tick();
  assert.equal(h.current().received[0].message.content[0].text, `What does it do?\n\n(I clicked "Fan")\n\n${SCREEN_NOTE}`);
});
