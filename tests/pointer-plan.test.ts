import test from 'node:test';
import assert from 'node:assert/strict';
import { findName, planPointer, readableName, type PointerTarget } from '../shared/pointer-plan';
import type { LessonStep } from '../shared/lesson';

const target = (name: string, arrow = false): PointerTarget => ({ name, arrow });
const show = (part: string): LessonStep => ({ op: 'show', part });
const targets = new Map([
  ['compressor', target('compressor')],
  ['turbine', target('turbine')],
  ['left_atrium', target('left atrium')],
  ['right_atrium', target('right atrium')],
  ['x', target('some casing')],
  ['y', target('other shell')],
  ['a-to-b', target('', true)],
]);

test('ids become readable names', () => {
  assert.equal(readableName('left_atrium'), 'left atrium');
  assert.equal(readableName('turbineStage'), 'turbine stage');
  assert.equal(readableName('fuel-line'), 'fuel line');
});

test('a name is found as a whole word, a plural, or by its longest word', () => {
  assert.equal(findName('Air enters the Compressor.', 'compressor'), 15);
  assert.equal(findName('The ventricles squeeze.', 'ventricle'), 4);
  assert.equal(findName('The fans spin.', 'fans'), 4);
  assert.equal(findName('Blood fills the atrium.', 'right atrium'), 16);
  assert.equal(findName('She has a heart.', 'art'), -1);
  assert.equal(findName('Nothing here.', 'compressor'), -1);
});

test('the pointer follows the order things are mentioned, not the order they were shown', () => {
  const say = 'The compressor squeezes the air, and then the turbine spins round.';
  assert.deepEqual(planPointer(say, [show('turbine'), show('compressor')], targets).map(stop => stop.part), ['compressor', 'turbine']);
});

test('the whole name wins, so left and right go to the right places', () => {
  const say = 'Blood enters the right atrium first, and then later on the left atrium fills.';
  const stops = planPointer(say, [show('left_atrium'), show('right_atrium')], targets);
  assert.deepEqual(stops.map(stop => stop.part), ['right_atrium', 'left_atrium']);
});

test('something new that the sentence does not name is pointed at straight away', () => {
  assert.deepEqual(planPointer('This part holds everything together.', [show('x')], targets), [{ part: 'x', at: 0 }]);
});

test('a label counts as the name', () => {
  const say = 'Fuel burns in the combustor and the gas expands.';
  const stops = planPointer(say, [{ op: 'label', part: 'y', text: 'Combustor' }], targets);
  assert.deepEqual(stops, [{ part: 'y', at: say.indexOf('combustor') }]);
});

test('stops are spaced out enough to be seen, and capped', () => {
  const many = new Map(Array.from({ length: 8 }, (_, i) => [`p${i}`, target(`thing ${i}`)]));
  const say = 'x'.repeat(200);
  const stops = planPointer(say, Array.from({ length: 8 }, (_, i) => show(`p${i}`)), many);
  assert.equal(stops.length, 4);
  stops.slice(1).forEach((stop, index) => assert.ok(stop.at - stops[index].at >= 18));
});

test('hiding something, or an arrow merely appearing, is not worth pointing at', () => {
  assert.deepEqual(planPointer('Gone now.', [{ op: 'hide', part: 'x' }], targets), []);
  assert.deepEqual(planPointer('They connect.', [show('a-to-b')], targets), []);
  assert.equal(planPointer('Air flows along here.', [{ op: 'flow', part: 'a-to-b' }], targets).length, 1);
});

test('an explicit point step overrides the guessing', () => {
  const say = 'Now look back at this while the turbine spins.';
  const stops = planPointer(say, [{ op: 'spin', part: 'turbine', speed: 1 }, { op: 'point', part: 'x' }], targets);
  assert.deepEqual(stops.map(stop => stop.part), ['x']);
});

test('a target that does not exist is ignored', () => {
  assert.deepEqual(planPointer('Hello there.', [show('nope')], targets), []);
});
