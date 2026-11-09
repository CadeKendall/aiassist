import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutLabels, type LabelBounds, type LabelBox, type LabelPosition } from '../shared/label-layout';

const BOUNDS: LabelBounds = { left: 0, top: 0, right: 800, bottom: 600 };

function assertSeparate(boxes: readonly LabelBox[], spots: readonly LabelPosition[], gap = 0): void {
  for (let a = 0; a < spots.length; a++) {
    for (let b = a + 1; b < spots.length; b++) {
      const apart =
        spots[a].x + boxes[a].width + gap <= spots[b].x + 1e-5 ||
        spots[b].x + boxes[b].width + gap <= spots[a].x + 1e-5 ||
        spots[a].y + boxes[a].height + gap <= spots[b].y + 1e-5 ||
        spots[b].y + boxes[b].height + gap <= spots[a].y + 1e-5;
      assert.ok(apart, `labels ${a} and ${b} overlap: ${JSON.stringify([spots[a], spots[b], boxes[a], boxes[b]])}`);
    }
  }
}

function assertInside(boxes: readonly LabelBox[], spots: readonly LabelPosition[], bounds: LabelBounds): void {
  spots.forEach((spot, index) => {
    assert.ok(spot.x >= bounds.left - 1e-5 && spot.x + boxes[index].width <= bounds.right + 1e-5, `label ${index} is outside horizontally`);
    assert.ok(spot.y >= bounds.top - 1e-5 && spot.y + boxes[index].height <= bounds.bottom + 1e-5, `label ${index} is outside vertically`);
  });
}

/** Repeatable random numbers, so a failure can be reproduced. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

test('labels that already clear each other stay exactly where they want to be', () => {
  const boxes = [
    { x: 100, y: 100, width: 80, height: 24 },
    { x: 300, y: 100, width: 80, height: 24 },
  ];
  assert.deepEqual(layoutLabels(boxes, BOUNDS, { gap: 4 }), [
    { x: 100, y: 100 },
    { x: 300, y: 100 },
  ]);
});

test('side by side labels that mostly overlap stack the short way, keeping each over its part', () => {
  const boxes = [
    { x: 300, y: 200, width: 110, height: 26 },
    { x: 350, y: 200, width: 100, height: 26 },
  ];
  const spots = layoutLabels(boxes, BOUNDS, { gap: 4 });
  assertSeparate(boxes, spots, 4);
  assert.deepEqual(spots[0], { x: 300, y: 200 });
  assert.equal(spots[1].x, 350);
  assert.equal(Math.abs(spots[1].y - 200), 30);
});

test('labels that barely overlap slide sideways, which is the shorter move', () => {
  const boxes = [
    { x: 300, y: 200, width: 100, height: 26 },
    { x: 395, y: 200, width: 100, height: 26 },
  ];
  const spots = layoutLabels(boxes, BOUNDS, { gap: 4 });
  assert.deepEqual(spots[1], { x: 404, y: 200 });
});

test('a straight move is chosen over a diagonal one', () => {
  const boxes = [
    { x: 300, y: 200, width: 100, height: 30 },
    { x: 320, y: 215, width: 100, height: 30 },
  ];
  const spots = layoutLabels(boxes, BOUNDS);
  assert.deepEqual(spots[1], { x: 320, y: 230 });
});

test('a label wanted outside the bounds is brought back in', () => {
  const boxes = [{ x: 760, y: -10, width: 100, height: 26 }];
  assert.deepEqual(layoutLabels(boxes, BOUNDS), [{ x: 700, y: 0 }]);
});

test('pushing apart respects the bounds', () => {
  const boxes = [
    { x: 300, y: 0, width: 100, height: 26 },
    { x: 310, y: 0, width: 100, height: 26 },
  ];
  const spots = layoutLabels(boxes, BOUNDS, { gap: 4 });
  assertSeparate(boxes, spots, 4);
  assertInside(boxes, spots, BOUNDS);
});

test('earlier labels are not disturbed by one added later', () => {
  const boxes = [
    { x: 300, y: 200, width: 100, height: 26 },
    { x: 310, y: 205, width: 100, height: 26 },
    { x: 305, y: 195, width: 100, height: 26 },
  ];
  const twoSpots = layoutLabels(boxes.slice(0, 2), BOUNDS, { gap: 4 });
  const threeSpots = layoutLabels(boxes, BOUNDS, { gap: 4 });
  assert.deepEqual(threeSpots.slice(0, 2), twoSpots);
  assertSeparate(boxes, threeSpots, 4);
});

test('a crowded area never overlaps, even when the bounds cannot hold everything', () => {
  const bounds = { left: 0, top: 0, right: 200, bottom: 60 };
  const boxes = Array.from({ length: 8 }, () => ({ x: 50, y: 20, width: 120, height: 26 }));
  assertSeparate(boxes, layoutLabels(boxes, bounds, { gap: 2 }), 2);
});

test('a label wider than the bounds still gets a position and does not cover another', () => {
  const bounds = { left: 0, top: 0, right: 100, bottom: 200 };
  const boxes = [
    { x: 10, y: 50, width: 160, height: 26 },
    { x: 20, y: 55, width: 160, height: 26 },
  ];
  const spots = layoutLabels(boxes, bounds, { gap: 2 });
  assertSeparate(boxes, spots, 2);
  assert.equal(spots[0].x, 0);
});

test('random layouts are always separated and inside when there is room', () => {
  const next = random(42);
  for (let round = 0; round < 300; round++) {
    const count = 2 + Math.floor(next() * 11);
    const boxes = Array.from({ length: count }, () => ({
      x: next() * 760 - 30,
      y: next() * 560 - 20,
      width: 40 + next() * 120,
      height: 20 + next() * 10,
    }));
    const spots = layoutLabels(boxes, BOUNDS, { gap: 4 });
    assertSeparate(boxes, spots, 4);
    assertInside(boxes, spots, BOUNDS);
  }
});

test('a free held position is kept when it is nearly as good as the best one', () => {
  const boxes = [
    { x: 300, y: 200, width: 100, height: 26 },
    { x: 320, y: 200, width: 100, height: 26, held: { x: 320, y: 170 } },
  ];
  // Moving below costs the same as staying above, and a nudge must not change sides.
  const spots = layoutLabels(boxes, BOUNDS, { gap: 4, hold: 10 });
  assert.deepEqual(spots[1], { x: 320, y: 170 });
});

test('a held position is given up once it is much worse than the best one', () => {
  const boxes = [{ x: 300, y: 200, width: 100, height: 26, held: { x: 300, y: 150 } }];
  assert.deepEqual(layoutLabels(boxes, BOUNDS, { hold: 10 }), [{ x: 300, y: 200 }]);
});

test('a held position that would overlap or leave the bounds is never kept', () => {
  const blocked = [
    { x: 300, y: 200, width: 100, height: 26 },
    { x: 305, y: 205, width: 100, height: 26, held: { x: 310, y: 205 } },
  ];
  assertSeparate(blocked, layoutLabels(blocked, BOUNDS, { gap: 4, hold: 100 }), 4);

  const outside = [{ x: 10, y: 10, width: 100, height: 26, held: { x: -5, y: 10 } }];
  assert.deepEqual(layoutLabels(outside, BOUNDS, { hold: 100 }), [{ x: 10, y: 10 }]);
});

test('with holding, a slow drift moves labels smoothly and never flips sides', () => {
  // Two labels whose parts drift against each other, the same way a model drifts in the overlay.
  const options = { gap: 4, hold: 10 };
  const size = { width: 110, height: 26 };
  let held: LabelPosition | undefined;
  let lastOffset: LabelPosition | undefined;
  for (let frame = 0; frame < 2000; frame++) {
    const wobble = Math.sin(frame * 0.02) * 6;
    const first = { x: 300, y: 200, ...size };
    const second = { x: 350 + wobble, y: 200 + wobble / 2, ...size };
    const boxes = [first, held ? { ...second, held: { x: second.x + held.x, y: second.y + held.y } } : second];
    const spots = layoutLabels(boxes, BOUNDS, options);
    assertSeparate(boxes, spots, 4);
    const offset = { x: spots[1].x - second.x, y: spots[1].y - second.y };
    if (lastOffset) {
      assert.ok(Math.abs(offset.x - lastOffset.x) + Math.abs(offset.y - lastOffset.y) < 12, `jumped at frame ${frame}`);
    }
    lastOffset = offset;
    held = offset;
  }
});

test('inputs are left unchanged', () => {
  const boxes: LabelBox[] = [
    { x: 300, y: 200, width: 100, height: 26 },
    { x: 310, y: 205, width: 100, height: 26, held: { x: 310, y: 170 } },
  ];
  const before = structuredClone(boxes);
  layoutLabels(boxes, BOUNDS, { gap: 4, hold: 10 });
  assert.deepEqual(boxes, before);
});
