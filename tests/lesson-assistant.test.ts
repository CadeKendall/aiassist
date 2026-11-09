import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { INSTRUCTIONS, LessonAssistant, SCREEN_NOTE, type AssistantResult } from '../electron/lesson-assistant';
import type { StreamItem } from '../shared/lesson-stream';

const tick = async () => {
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
};

const PART = '{"part":{"id":"a","shape":"sphere","color":"#112233","position":[0,0,0],"radius":1}}\n';
const LINE = '{"say":"Hello.","steps":[{"op":"show","part":"a"}]}\n';

function harness(options: { signedIn?: boolean } = {}) {
  const child = new EventEmitter() as ChildProcessWithoutNullStreams;
  const received: any[] = [];
  const stdout = new PassThrough();
  const send = (message: unknown) => stdout.write(`${JSON.stringify(message)}\n`);
  let turns = 0;

  const stdin = new Writable({
    write(chunk, _encoding, callback) {
      const message = JSON.parse(String(chunk));
      received.push(message);
      const reply = (result: unknown) => send({ id: message.id, result });
      if (message.method === 'initialize') reply({});
      if (message.method === 'account/read') reply({ account: options.signedIn === false ? null : { type: 'chatgpt' } });
      if (message.method === 'model/list') reply({ data: [{ model: 'test-model', isDefault: true }] });
      if (message.method === 'thread/start') reply({ thread: { id: 'thread-1' } });
      if (message.method === 'turn/start') {
        turns += 1;
        send({ method: 'turn/started', params: { threadId: 'thread-1', turn: { id: `turn-${turns}` } } });
        reply({ turn: { id: `turn-${turns}` } });
      }
      if (message.method === 'turn/interrupt') {
        reply({});
        send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: message.params.turnId, status: 'interrupted' } } });
      }
      callback();
    },
  });
  Object.assign(child, { stdout, stderr: new PassThrough(), stdin, kill: () => true });

  const items: StreamItem[] = [];
  const results: AssistantResult[] = [];
  const assistant = new LessonAssistant('.', { onItem: item => items.push(item), onFinished: result => results.push(result) }, () => child);
  const write = (delta: string, turn = turns) =>
    send({ method: 'item/agentMessage/delta', params: { threadId: 'thread-1', turnId: `turn-${turn}`, delta } });
  const completeTurn = () =>
    send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: `turn-${turns}`, status: 'completed' } } });
  const replyTo = (id: number) => received.find(message => message.id === id && !message.method)?.result;

  return { assistant, child, send, received, items, results, write, completeTurn, replyTo };
}

test('pieces reach the overlay as they are written, before the turn ends', async () => {
  const h = harness();
  await h.assistant.ask('How do gears work?');
  await tick();
  h.write(PART);
  h.write(LINE.slice(0, 10));
  await tick();
  assert.deepEqual(h.items.map(item => item.kind), ['part']);
  h.write(LINE.slice(10));
  await tick();
  assert.deepEqual(h.items.map(item => item.kind), ['part', 'line']);
  assert.equal(h.results.length, 0);

  h.completeTurn();
  await tick();
  assert.equal(h.results.length, 1);
  assert.equal(h.results[0].outcome, 'lesson');
  assert.equal((h.results[0] as { lesson?: { lines: unknown[] } }).lesson?.lines.length, 1);
  assert.equal(h.assistant.busy, false);
});

test('a last line with no newline still counts', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  h.write(PART + LINE.trim());
  h.completeTurn();
  await tick();
  assert.deepEqual(h.items.map(item => item.kind), ['part', 'line']);
  assert.equal(h.results[0].outcome, 'lesson');
});

test('the session is locked down: read-only, ephemeral and no tools', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  const start = h.received.find(message => message.method === 'thread/start').params;
  assert.equal(start.sandbox, 'read-only');
  assert.equal(start.approvalPolicy, 'never');
  assert.equal(start.ephemeral, true);
  assert.equal(start.dynamicTools, undefined);
});

test('tool calls are refused and approval requests are declined', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  h.send({ id: 100, method: 'item/tool/call', params: { threadId: 'thread-1', tool: 'run_shell', arguments: { command: 'dir' } } });
  h.send({ id: 101, method: 'item/commandExecution/requestApproval', params: {} });
  h.send({ id: 102, method: 'item/fileChange/requestApproval', params: {} });
  await tick();
  assert.equal(h.replyTo(100).success, false);
  assert.equal(h.replyTo(101).decision, 'decline');
  assert.equal(h.replyTo(102).decision, 'decline');
});

test('a reply that is not a lesson falls back to its text', async () => {
  const h = harness();
  await h.assistant.ask('Hello');
  await tick();
  h.write('Hello there.');
  h.completeTurn();
  await tick();
  assert.deepEqual(h.results, [{ outcome: 'text', text: 'Hello there.' }]);
});

test('parts with no spoken line are an error, not garbled text', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  h.write(PART);
  h.completeTurn();
  await tick();
  assert.equal(h.results[0].outcome, 'error');
});

test('a failure after lines were spoken still counts as a lesson', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  h.write(PART + LINE);
  await tick();
  h.send({ method: 'error', params: { threadId: 'thread-1', error: { message: 'boom' } } });
  await tick();
  assert.equal(h.results[0].outcome, 'lesson');
});

test('a failure before anything was spoken is reported', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  h.send({ method: 'error', params: { threadId: 'thread-1', error: { message: 'boom' } } });
  await tick();
  assert.deepEqual(h.results, [{ outcome: 'error', message: 'boom' }]);
});

test('cancelling interrupts the turn, and anything written later is ignored', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  await h.assistant.cancel();
  await tick();
  assert.ok(h.received.some(message => message.method === 'turn/interrupt'));
  assert.deepEqual(h.results, [{ outcome: 'cancelled' }]);

  h.write(PART + LINE);
  await tick();
  assert.equal(h.items.length, 0);
});

test('late messages from a cancelled question cannot affect the next one', async () => {
  const h = harness();
  await h.assistant.ask('First');
  await tick();
  await h.assistant.cancel();
  await h.assistant.ask('Second');
  await tick();
  h.send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'interrupted' } } });
  h.write(PART + LINE, 1);
  await tick();
  assert.equal(h.assistant.busy, true);
  assert.equal(h.items.length, 0);

  h.write(PART + LINE);
  h.completeTurn();
  await tick();
  assert.equal(h.items.length, 2);
  assert.deepEqual(h.results.map(result => result.outcome), ['cancelled', 'lesson']);
});

test('not being signed in gives instructions, not a hang', async () => {
  const h = harness({ signedIn: false });
  await h.assistant.ask('Explain');
  await tick();
  assert.equal(h.results.length, 1);
  assert.equal(h.results[0].outcome, 'error');
  assert.match((h.results[0] as { message: string }).message, /codex login/);
});

test('Codex exiting mid-question ends the question with an error', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  h.child.emit('exit', 1);
  await tick();
  assert.equal(h.results[0].outcome, 'error');
  assert.equal(h.assistant.busy, false);
});

test('follow-ups stay in the same conversation', async () => {
  const h = harness();
  await h.assistant.ask('First');
  await tick();
  h.write(PART + LINE);
  h.completeTurn();
  await tick();
  await h.assistant.ask('Second');
  await tick();
  assert.equal(h.received.filter(message => message.method === 'thread/start').length, 1);
  assert.equal(h.received.filter(message => message.method === 'turn/start').length, 2);
});

test('a circled area goes to Codex as an image with the question', async () => {
  const h = harness();
  await h.assistant.ask('What is this?', 'data:image/jpeg;base64,AAAA');
  await tick();
  const input = h.received.find(message => message.method === 'turn/start').params.input;
  assert.equal(input[0].text, 'What is this?');
  assert.deepEqual(input[1], { type: 'image', url: 'data:image/jpeg;base64,AAAA' });
});

test('a whole-screen picture is labeled, so Codex can ignore it when it is irrelevant', async () => {
  const h = harness();
  await h.assistant.ask('Why is the sky blue?', 'data:image/jpeg;base64,AAAA', 'screen');
  await tick();
  const input = h.received.find(message => message.method === 'turn/start').params.input;
  assert.equal(input[0].text, `Why is the sky blue?\n\n${SCREEN_NOTE}`);
  assert.equal(input[1].type, 'image');
  assert.ok(INSTRUCTIONS.includes(SCREEN_NOTE));
});

test('the screen note is not added when no picture was taken', async () => {
  const h = harness();
  await h.assistant.ask('Why is the sky blue?', undefined, 'screen');
  await tick();
  assert.deepEqual(h.received.find(message => message.method === 'turn/start').params.input.map((item: any) => item.text), ['Why is the sky blue?']);
});

test('a typed question sends no image', async () => {
  const h = harness();
  await h.assistant.ask('What is this?');
  await tick();
  assert.equal(h.received.find(message => message.method === 'turn/start').params.input.length, 1);
});

test('warming up connects once, and the first question reuses it', async () => {
  const h = harness();
  h.assistant.warmUp();
  await h.assistant.ask('First');
  await tick();
  assert.equal(h.received.filter(message => message.method === 'initialize').length, 1);
  assert.equal(h.received.filter(message => message.method === 'thread/start').length, 1);
  assert.equal(h.received.filter(message => message.method === 'turn/start').length, 1);
});

test('a failed warm-up stays quiet, and the question reports it', async () => {
  const h = harness({ signedIn: false });
  h.assistant.warmUp();
  await tick();
  assert.equal(h.results.length, 0);
  await h.assistant.ask('First');
  await tick();
  assert.equal(h.results[0].outcome, 'error');
});

test('empty and oversized questions are rejected before reaching Codex', async () => {
  const h = harness();
  await assert.rejects(h.assistant.ask('   '));
  await assert.rejects(h.assistant.ask('x'.repeat(2001)));
  assert.equal(h.received.length, 0);
});
