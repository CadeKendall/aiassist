import test from 'node:test';
import assert from 'node:assert/strict';
import { HoldDetector } from '../electron/hold-detector';
import { cropRect, isCircle, clampPanel, defaultPanelPosition, panelBeside } from '../shared/region';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function detector() {
  const events: string[] = [];
  const hold = new HoldDetector({ onHold: () => events.push('hold'), onRelease: () => events.push('release') }, 10);
  return { hold, events };
}

test('holding both keys starts a hold, and releasing either ends it', async () => {
  const { hold, events } = detector();
  hold.keyDown('ctrl');
  hold.keyDown('alt');
  await wait(30);
  hold.keyUp('alt');
  assert.deepEqual(events, ['hold', 'release']);
});

test('a quick shortcut such as Ctrl+Alt+A is not a hold', async () => {
  const { hold, events } = detector();
  hold.keyDown('ctrl');
  hold.keyDown('alt');
  hold.keyDown('other');
  await wait(30);
  assert.deepEqual(events, []);

  // Still a shortcut if the keys stay down, until both are let go.
  hold.keyUp('alt');
  hold.keyDown('alt');
  await wait(30);
  assert.deepEqual(events, []);
  hold.keyUp('alt');
  hold.keyUp('ctrl');
  hold.keyDown('ctrl');
  hold.keyDown('alt');
  await wait(30);
  assert.deepEqual(events, ['hold']);
});

test('releasing before the delay is not a hold, and key repeat changes nothing', async () => {
  const { hold, events } = detector();
  hold.keyDown('ctrl');
  hold.keyDown('alt');
  hold.keyDown('alt');
  hold.keyUp('ctrl');
  await wait(30);
  assert.deepEqual(events, []);
});

test('pressing another key during a hold ends it', async () => {
  const { hold, events } = detector();
  hold.keyDown('ctrl');
  hold.keyDown('alt');
  await wait(30);
  hold.keyDown('other');
  assert.deepEqual(events, ['hold', 'release']);
});

test('reset clears keys whose release was missed', async () => {
  const { hold, events } = detector();
  hold.keyDown('ctrl');
  hold.keyDown('alt');
  hold.reset();
  hold.keyDown('alt');
  await wait(30);
  assert.deepEqual(events, []);
});

test('a stray click does not count as a circle', () => {
  assert.equal(isCircle({ x: 5, y: 5, width: 3, height: 3 }), false);
  assert.equal(isCircle({ x: 5, y: 5, width: 200, height: 2 }), false);
  assert.equal(isCircle({ x: 5, y: 5, width: 40, height: 40 }), true);
});

test('the crop converts to image pixels and stays inside the screenshot', () => {
  const display = { width: 1536, height: 864 };
  assert.deepEqual(cropRect({ x: 100, y: 100, width: 200, height: 100 }, display, 1.25), { x: 110, y: 110, width: 280, height: 155 });
  assert.deepEqual(cropRect({ x: 2, y: 2, width: 40, height: 40 }, display, 1), { x: 0, y: 0, width: 54, height: 54 });
  const corner = cropRect({ x: 1500, y: 840, width: 36, height: 24 }, display, 1.25);
  assert.equal(corner.x + corner.width, 1920);
  assert.equal(corner.y + corner.height, 1080);
});

const area = { x: 0, y: 0, width: 1536, height: 824 };
const size = { width: 440, height: 340 };
const overlaps = (a: { x: number; y: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && a.x + size.width > b.x && a.y < b.y + b.height && a.y + size.height > b.y;

test('the panel opens beside what you circled, on the roomier side, without covering it', () => {
  assert.deepEqual(panelBeside({ x: 100, y: 100, width: 300, height: 100 }, area, size), { x: 416, y: 100 });
  assert.deepEqual(panelBeside({ x: 1100, y: 700, width: 300, height: 100 }, area, size), { x: 644, y: 484 });
  for (const target of [{ x: 300, y: 40, width: 1000, height: 120 }, { x: 300, y: 600, width: 1000, height: 200 }]) {
    assert.equal(overlaps(panelBeside(target, area, size), target), false);
  }
});

test('circling the whole screen still leaves the panel on screen', () => {
  assert.deepEqual(panelBeside(area, area, size), { x: 1072, y: 72 });
});

test('the panel comes back where you left it, and never off screen', () => {
  const second = { ...area, x: 1536, y: -200 };
  assert.deepEqual(defaultPanelPosition(second, size), { x: 1536 + 1072, y: -128 });
  assert.deepEqual(defaultPanelPosition(second, size, { x: 20, y: 30 }), { x: 1556, y: -170 });
  assert.deepEqual(defaultPanelPosition(area, size, { x: 5000, y: 5000 }), { x: 1096, y: 484 });
  assert.equal(clampPanel({ x: 1072, y: 500, width: 440, height: 600 }, area).y, 224);
});
