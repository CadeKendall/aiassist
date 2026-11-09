import test from 'node:test';
import assert from 'node:assert/strict';
import { LESSON_EXAMPLE } from '../electron/lesson-assistant';
import { LessonStream } from '../shared/lesson-stream';

const part = (id: string, extra: object = {}) => JSON.stringify({ part: { id, shape: 'sphere', color: '#112233', position: [0, 0, 0], radius: 1, ...extra } });
const kinds = (items: { kind: string }[]) => items.map(item => item.kind);

test('the example shown to Codex reads as a complete, valid lesson', () => {
  const stream = new LessonStream();
  const items = [...stream.push(LESSON_EXAMPLE), ...stream.end()];
  assert.deepEqual(kinds(items.filter(item => item.kind !== 'reveal')), ['title', 'line', 'part', 'part', 'line', 'part', 'line']);
  const lesson = stream.lesson();
  assert.equal(lesson?.title, 'Why a seesaw balances');
  assert.equal(lesson?.parts.length, 3);
  assert.deepEqual(lesson?.lines[0].steps.map(step => step.op), ['show', 'show']);
  assert.equal(lesson?.lines[1].steps.length, 3);
});

test('text arriving in small pieces gives each item once, when it is complete', () => {
  const stream = new LessonStream();
  const text = `${part('a')}\n{"say":"Hi.","steps":[]}\n`;
  const seen: string[] = [];
  for (const character of text) seen.push(...kinds(stream.push(character)));
  assert.deepEqual(seen, ['part', 'line']);
});

test('bad pieces are skipped, and what follows still plays', () => {
  const stream = new LessonStream();
  const items = stream.push(
    [
      'Sure, here is your lesson:',
      '```json',
      '{"part":{"id":"x","shape":"pyramid","color":"#112233","position":[0,0,0]}}',
      part('a'),
      part('a'),
      '{"unknown":true}',
      '[1,2]',
      'null',
      '{"say":"Still here.","steps":[{"op":"show","part":"a"}]}',
      '```',
      '',
    ].join('\n'),
  );
  assert.deepEqual(kinds(items), ['part', 'line']);
});

test('a step naming a missing part is dropped, but the sentence stays', () => {
  const stream = new LessonStream();
  stream.push(`${part('a')}\n`);
  const [item] = stream.push('{"say":"Hi.","steps":[{"op":"show","part":"a"},{"op":"show","part":"ghost"},null]}\n');
  assert.equal(item.kind, 'line');
  assert.deepEqual(item.kind === 'line' && item.line.steps, [{ op: 'show', part: 'a' }]);
});

test('malformed steps cost the steps, not the sentence', () => {
  const stream = new LessonStream();
  stream.push(`${part('a')}\n`);
  const [item] = stream.push('{"say":"Hi.","steps":[{"op":"explode","part":"a"}]}\n');
  assert.deepEqual(item.kind === 'line' && item.line, { say: 'Hi.', steps: [] });
  assert.equal(stream.push(`{"say":"${'x'.repeat(241)}","steps":[]}\n`).length, 0);
});

test('a part cannot run code or smuggle extra fields', () => {
  const stream = new LessonStream();
  assert.equal(stream.push(`${part('a', { onload: 'alert(1)' })}\n`).length, 0);
});

test('limits stop a runaway reply', () => {
  const stream = new LessonStream();
  let parts = 0;
  for (let i = 0; i < 120; i++) parts += stream.push(`${part(`p${i}`, { position: [i - 60, 0, 0] })}\n`).length;
  assert.equal(parts, 100);
  let lines = 0;
  for (let i = 0; i < 70; i++) lines += stream.push('{"say":"Hi.","steps":[]}\n').length;
  assert.equal(lines, 60);
});

test('with too little to replay, there is no saved lesson', () => {
  const stream = new LessonStream();
  stream.push('{"say":"Words only.","steps":[]}\n');
  assert.equal(stream.lineCount, 1);
  assert.equal(stream.lesson(), undefined);
});

test('plain prose stays available as text', () => {
  const stream = new LessonStream();
  stream.push('Hello there.');
  assert.deepEqual(stream.end(), []);
  assert.equal(stream.text, 'Hello there.');
});
