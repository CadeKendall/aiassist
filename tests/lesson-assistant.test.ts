import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { LessonAssistant, type AssistantResult } from '../electron/lesson-assistant';
import { demoLesson } from '../shared/demo-lesson';
import type { OverlayLesson } from '../shared/lesson';

const tick = async () => {
  for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
};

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

  const lessons: OverlayLesson[] = [];
  const results: AssistantResult[] = [];
  const assistant = new LessonAssistant(
    '.',
    { onLesson: lesson => lessons.push(lesson), onFinished: result => results.push(result) },
    () => child,
  );
  const callTool = (id: number, args: unknown, tool = 'play_lesson') =>
    send({ id, method: 'item/tool/call', params: { threadId: 'thread-1', turnId: `turn-${turns}`, tool, arguments: args } });
  const completeTurn = () =>
    send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: `turn-${turns}`, status: 'completed' } } });
  const toolReply = (id: number) => received.find(message => message.id === id && !message.method)?.result;

  return { assistant, child, send, received, lessons, results, callTool, completeTurn, toolReply };
}

test('a valid lesson reaches the overlay and the question finishes once', async () => {
  const h = harness();
  await h.assistant.ask('How do gears work?');
  await tick();
  h.callTool(100, { lesson: demoLesson });
  await tick();
  assert.equal(h.lessons.length, 1);
  assert.equal(h.toolReply(100).success, true);
  h.completeTurn();
  await tick();
  assert.deepEqual(h.results, [{ outcome: 'lesson' }]);
  assert.equal(h.assistant.busy, false);
});

test('a bad lesson never plays, and Codex is told why so it can retry', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  const broken = structuredClone(demoLesson) as OverlayLesson;
  broken.lines[0].steps.push({ op: 'show', part: 'absent' });
  h.callTool(100, { lesson: broken });
  await tick();
  assert.equal(h.lessons.length, 0);
  assert.equal(h.toolReply(100).success, false);
  assert.match(h.toolReply(100).contentItems[0].text, /missing part/);

  h.callTool(101, JSON.stringify({ lesson: demoLesson }));
  await tick();
  assert.equal(h.lessons.length, 1);
});

test('the session is locked down: read-only, ephemeral and one tool', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  const start = h.received.find(message => message.method === 'thread/start').params;
  assert.equal(start.sandbox, 'read-only');
  assert.equal(start.approvalPolicy, 'never');
  assert.equal(start.ephemeral, true);
  assert.deepEqual(start.dynamicTools.map((tool: any) => tool.name), ['play_lesson']);
});

test('other tools are refused and approval requests are declined', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  h.callTool(100, { command: 'dir' }, 'run_shell');
  h.send({ id: 101, method: 'item/commandExecution/requestApproval', params: {} });
  h.send({ id: 102, method: 'item/fileChange/requestApproval', params: {} });
  await tick();
  assert.equal(h.toolReply(100).success, false);
  assert.equal(h.toolReply(101).decision, 'decline');
  assert.equal(h.toolReply(102).decision, 'decline');
});

test('a reply with no lesson falls back to its text', async () => {
  const h = harness();
  await h.assistant.ask('Hello');
  await tick();
  h.send({ method: 'item/agentMessage/delta', params: { threadId: 'thread-1', turnId: 'turn-1', delta: 'Hello there.' } });
  h.completeTurn();
  await tick();
  assert.deepEqual(h.results, [{ outcome: 'text', text: 'Hello there.' }]);
});

test('cancelling interrupts the turn, and a late lesson is refused', async () => {
  const h = harness();
  await h.assistant.ask('Explain');
  await tick();
  await h.assistant.cancel();
  await tick();
  assert.ok(h.received.some(message => message.method === 'turn/interrupt'));
  assert.deepEqual(h.results, [{ outcome: 'cancelled' }]);

  h.callTool(100, { lesson: demoLesson });
  await tick();
  assert.equal(h.lessons.length, 0);
  assert.equal(h.toolReply(100).success, false);
});

test('late messages from a cancelled question cannot affect the next one', async () => {
  const h = harness();
  await h.assistant.ask('First');
  await tick();
  await h.assistant.cancel();
  await h.assistant.ask('Second');
  await tick();
  h.send({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'interrupted' } } });
  h.send({ method: 'item/agentMessage/delta', params: { threadId: 'thread-1', turnId: 'turn-1', delta: 'stale' } });
  h.send({ id: 100, method: 'item/tool/call', params: { threadId: 'thread-1', turnId: 'turn-1', tool: 'play_lesson', arguments: { lesson: demoLesson } } });
  await tick();
  assert.equal(h.assistant.busy, true);
  assert.equal(h.lessons.length, 0);
  assert.equal(h.toolReply(100).success, false);

  h.callTool(101, { lesson: demoLesson });
  h.completeTurn();
  await tick();
  assert.equal(h.lessons.length, 1);
  assert.deepEqual(h.results, [{ outcome: 'cancelled' }, { outcome: 'lesson' }]);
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

test('a typed question sends no image', async () => {
  const h = harness();
  await h.assistant.ask('What is this?');
  await tick();
  assert.equal(h.received.find(message => message.method === 'turn/start').params.input.length, 1);
});

test('empty and oversized questions are rejected before reaching Codex', async () => {
  const h = harness();
  await assert.rejects(h.assistant.ask('   '));
  await assert.rejects(h.assistant.ask('x'.repeat(2001)));
  assert.equal(h.received.length, 0);
});
