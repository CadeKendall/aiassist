import test from 'node:test';
import assert from 'node:assert/strict';
import { demoLesson } from '../shared/demo-lesson';
import { pitchRadius, validateOverlayLesson, type OverlayLesson } from '../shared/lesson';

const clone = (): OverlayLesson => structuredClone(demoLesson);

test('the demo lesson is valid', () => {
  assert.equal(validateOverlayLesson(clone()).parts.length, 2);
});

test('rejects code and unknown fields rather than ignoring them', () => {
  const lesson = clone() as unknown as { lines: { steps: unknown[] }[] };
  lesson.lines[0].steps.push({ op: 'eval', part: 'small', code: 'process.exit()' });
  assert.throws(() => validateOverlayLesson(lesson));

  const extra = clone() as unknown as { script: string };
  extra.script = 'alert(1)';
  assert.throws(() => validateOverlayLesson(extra));
});

test('rejects steps for missing parts and duplicate part ids', () => {
  const missing = clone();
  missing.lines[0].steps.push({ op: 'show', part: 'absent' });
  assert.throws(() => validateOverlayLesson(missing), /missing part/);

  const duplicate = clone();
  duplicate.parts.push(duplicate.parts[0]);
  assert.throws(() => validateOverlayLesson(duplicate), /Duplicate/);
});

test('rejects non-finite numbers and a bore larger than the gear', () => {
  const infinite = clone();
  infinite.parts[0].position = [Infinity, 0, 0];
  assert.throws(() => validateOverlayLesson(infinite));

  const bore = clone();
  const gear = bore.parts[0];
  assert.equal(gear.shape, 'gear');
  if (gear.shape === 'gear') gear.bore = 50;
  assert.throws(() => validateOverlayLesson(bore), /bore/);
});

test('the demo gears really mesh: spacing and speeds follow the gear ratio', () => {
  const [small, large] = demoLesson.parts;
  assert.ok(small.shape === 'gear' && large.shape === 'gear');
  assert.equal(small.module, large.module);

  const distance = large.position[0] - small.position[0];
  const pitchSum = pitchRadius(small.teeth, small.module) + pitchRadius(large.teeth, large.module);
  assert.ok(Math.abs(distance - pitchSum) < 1e-9);

  const spins = demoLesson.lines.flatMap(line => line.steps).filter(step => step.op === 'spin');
  const speedOf = (part: string) => {
    const spin = spins.find(step => step.part === part);
    assert.ok(spin?.op === 'spin');
    return spin.speed;
  };
  assert.ok(Math.abs(speedOf('small') * small.teeth + speedOf('large') * large.teeth) < 1e-9);
});
