import test from 'node:test';
import assert from 'node:assert/strict';
import { HoldDetector } from '../electron/hold-detector';
import { cropRect, isCircle, promptBoxPosition } from '../shared/region';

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

test('the prompt box goes below, then above, and is never off screen', () => {
  const area = { x: 0, y: 0, width: 1536, height: 824 };
  const box = { width: 640, height: 64 };
  assert.deepEqual(promptBoxPosition({ x: 500, y: 100, width: 100, height: 100 }, area, box), { x: 230, y: 216 });
  assert.deepEqual(promptBoxPosition({ x: 500, y: 700, width: 100, height: 100 }, area, box), { x: 230, y: 620 });
  assert.deepEqual(promptBoxPosition({ x: 0, y: 0, width: 1536, height: 824 }, area, box), { x: 448, y: 744 });
  assert.equal(promptBoxPosition({ x: 1500, y: 100, width: 30, height: 30 }, area, box).x, 896);
});
