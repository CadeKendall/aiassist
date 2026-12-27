import test from 'node:test';
import assert from 'node:assert/strict';
import { composeMessage, INSTRUCTIONS, outcomeOf, QUICK_EXAMPLE, QUICK_NOTE, QUICK_PICTURE_EXAMPLE, SCREEN_NOTE } from '../electron/lesson-assistant';
import { LessonStream, type StreamItem } from '../shared/lesson-stream';

const read = (...lines: string[]): { stream: LessonStream; items: StreamItem[] } => {
  const stream = new LessonStream();
  return { stream, items: [...stream.push(lines.join('\n')), ...stream.end()] };
};

test('the quick examples shown to the AI read as complete answers', () => {
  assert.ok(INSTRUCTIONS.includes(QUICK_EXAMPLE) && INSTRUCTIONS.includes(QUICK_PICTURE_EXAMPLE));
  const { items, stream } = read(QUICK_EXAMPLE);
  assert.deepEqual(items.map(item => item.kind === 'answer' && item.block.type), ['text', 'formula', 'code', 'text', 'read']);
  assert.ok(items[1].kind === 'answer' && items[1].block.text.startsWith('PMT = \\frac{P'));
  assert.deepEqual(outcomeOf(stream, 'quick', 'Claude'), { outcome: 'answer' });

  const picture = read(QUICK_PICTURE_EXAMPLE).items;
  assert.deepEqual(picture.map(item => item.kind), ['answer', 'figure', 'reveal', 'figure', 'reveal', 'answer']);
});

test('all of a diagram shows at once in a quick answer', () => {
  const { items } = read('{"answer":"It goes round."}', '{"diagram":{"type":"cycle","nodes":[{"id":"a","text":"A"},{"id":"b","text":"B"},{"id":"c","text":"C"}]}}');
  const figures = items.flatMap(item => (item.kind === 'figure' ? [item.figure.id] : []));
  const shown = items.flatMap(item => (item.kind === 'reveal' ? item.steps.filter(step => step.op === 'show').map(step => step.part) : []));
  assert.ok(figures.length >= 6);
  assert.deepEqual([...shown].sort(), [...figures].sort());
});

test('labels for a quick picture are kept, and bad steps are dropped', () => {
  const { items } = read(
    '{"answer":"A ball."}',
    '{"part":{"id":"ball","shape":"sphere","color":"#112233","position":[0,0,0],"radius":1}}',
    '{"steps":[{"op":"label","part":"ball","text":"Ball"},{"op":"explode","part":"ball"},{"op":"label","part":"ghost","text":"No"},null]}',
  );
  const last = items.at(-1);
  assert.deepEqual(last?.kind === 'reveal' && last.steps, [{ op: 'label', part: 'ball', text: 'Ball' }]);
});

test('a runaway quick answer is cut off', () => {
  const { items } = read(...Array.from({ length: 30 }, () => JSON.stringify({ answer: 'x'.repeat(5000) })));
  assert.equal(items.length, 10);
  assert.ok(items.every(item => item.kind === 'answer' && item.block.text.length === 700));
});

test('only quick questions carry the quick note, and the screen note stays last', () => {
  assert.equal(composeMessage('Why?', undefined, 'lesson', false), 'Why?');
  assert.equal(composeMessage('Why?', '(about)', 'quick', true), `Why?\n\n(about)\n\n${QUICK_NOTE}\n\n${SCREEN_NOTE}`);
});

test('plain prose and empty replies are told apart', () => {
  assert.deepEqual(outcomeOf(read('Just words.').stream, 'quick', 'Claude'), { outcome: 'text', text: 'Just words.' });
  assert.equal(outcomeOf(read('').stream, 'quick', 'Claude').outcome, 'error');
});
