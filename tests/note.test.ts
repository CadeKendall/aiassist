import test from 'node:test';
import assert from 'node:assert/strict';
import { clampNote, contains, defaultNotePosition } from '../shared/note';

const note = { x: 100, y: 100, width: 600, height: 500 };

test('a point counts as on the note only inside it', () => {
  assert.ok(contains(note, 100, 100));
  assert.ok(contains(note, 699, 599));
  assert.equal(contains(note, 700, 300), false);
  assert.equal(contains(note, 300, 99), false);
});

test('a note dragged off any edge stays fully on screen', () => {
  assert.deepEqual(clampNote({ ...note, x: -50, y: -9 }, 1536, 824), { ...note, x: 0, y: 0 });
  assert.deepEqual(clampNote({ ...note, x: 2000, y: 2000 }, 1536, 824), { ...note, x: 936, y: 324 });
});

test('a note taller than the screen keeps its title bar reachable', () => {
  assert.equal(clampNote({ ...note, height: 2000, y: 40 }, 1536, 824).y, 0);
});

test('a new note starts on the right, centered vertically and fully on screen', () => {
  const placed = defaultNotePosition(600, 500, 1536, 824);
  assert.ok(placed.x > 1536 / 2 - 300 && placed.x + placed.width <= 1536);
  assert.equal(placed.y, 162);
});
