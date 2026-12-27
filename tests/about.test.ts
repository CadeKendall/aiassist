import test from 'node:test';
import assert from 'node:assert/strict';
import { aboutNote, readPick } from '../shared/about';

test('a clicked part carries its name, its lesson and what was said', () => {
  const part = readPick({ name: ' Turbine ', title: 'How a jet engine works', said: ['Air goes in.', 'Fuel burns.'] })!;
  assert.equal(aboutNote(part), '(I clicked "Turbine" in the lesson "How a jet engine works". So far it said: Air goes in. Fuel burns.)');
  assert.equal(aboutNote({ name: 'Fan', title: '', said: [] }), '(I clicked "Fan" in the lesson "Lesson".)');
});

test('a malformed pick is refused, and a long one is trimmed', () => {
  for (const bad of [null, {}, { name: '', title: 'x', said: [] }, { name: 'x', title: 'x', said: 'x' }, { name: 'x', title: 'x', said: [1] }]) assert.equal(readPick(bad), undefined);
  const long = readPick({ name: 'n'.repeat(500), title: 't'.repeat(500), said: Array.from({ length: 60 }, (_, i) => `Line ${i}.`) })!;
  assert.equal(long.name.length, 80);
  assert.equal(long.title.length, 120);
  assert.equal(long.said.length, 8);
  assert.equal(long.said.at(-1), 'Line 59.');
});
