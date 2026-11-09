import test from 'node:test';
import assert from 'node:assert/strict';
import { DIAGRAM_EXAMPLE, INSTRUCTIONS } from '../electron/lesson-assistant';
import { arrowFlowPath, arrowHead, chartFrame, dataToBoard, edgePoint, formatTick, linkPath, linkTextCenter, niceTicks, pathPieces, pathThrough, readableColor, trimPathEnd, wrapText, type Axes, type Node, type PathPiece, type Point } from '../shared/diagram';
import { figureSchema, validateOverlayLesson, type LessonFigure } from '../shared/lesson';
import { LessonStream } from '../shared/lesson-stream';

const box = (id: string, x: number, y: number): Node => ({ id, kind: 'box', x, y, width: 20, height: 10, color: '#4C8BF5' });
const line = (id = 'a') => JSON.stringify({ figure: box(id, 40, 40) });
const axes: Axes = { id: 'chart', kind: 'axes', x: 80, y: 45, width: 120, height: 70, xMin: 0, xMax: 10, yMin: -5, yMax: 5 };

test('the diagram example shown to Codex is a complete, valid lesson', () => {
  const stream = new LessonStream();
  const items = [...stream.push(DIAGRAM_EXAMPLE), ...stream.end()];
  assert.deepEqual(items.filter(item => item.kind !== 'reveal').map(item => item.kind), ['title', 'line', 'figure', 'figure', 'figure', 'figure', 'figure', 'figure', 'figure', 'figure', 'line', 'line']);
  assert.equal(stream.lesson()?.figures?.length, 8);
  assert.equal(stream.lesson()?.parts.length, 0);
  assert.ok(INSTRUCTIONS.includes(DIAGRAM_EXAMPLE));
});

test('the instructions name every kind of figure', () => {
  for (const option of figureSchema.options) assert.ok(INSTRUCTIONS.includes(`"${option.shape.kind.value}"`), option.shape.kind.value);
});

test('a lesson cannot mix a 3D model and a diagram: the first kind wins', () => {
  const part = '{"part":{"id":"s","shape":"sphere","color":"#112233","position":[0,0,0],"radius":1}}\n';
  const diagramFirst = new LessonStream();
  assert.equal(diagramFirst.push(`${line()}\n`).length, 1);
  assert.equal(diagramFirst.push(part).length, 0);
  const modelFirst = new LessonStream();
  assert.equal(modelFirst.push(part).length, 1);
  assert.equal(modelFirst.push(`${line()}\n`).length, 0);
});

test('a link or plot naming something that does not exist is skipped', () => {
  const stream = new LessonStream();
  stream.push(`${line('a')}\n`);
  assert.equal(stream.push('{"figure":{"id":"l","kind":"link","from":"a","to":"ghost","color":"#FFFFFF"}}\n').length, 0);
  assert.equal(stream.push('{"figure":{"id":"l","kind":"link","from":"a","to":"a","color":"#FFFFFF"}}\n').length, 0);
  assert.equal(stream.push('{"figure":{"id":"p","kind":"plot","axes":"a","color":"#FFFFFF","points":[[0,0],[1,1]]}}\n').length, 0);
});

test('figures are checked: backwards axes, mismatched bars and off-board points are refused', () => {
  const stream = new LessonStream();
  assert.equal(stream.push(`${JSON.stringify({ figure: { ...axes, xMin: 5, xMax: 1 } })}\n`).length, 0);
  assert.equal(stream.push('{"figure":{"id":"b","kind":"bars","x":80,"y":45,"width":100,"height":60,"color":"#FFFFFF","labels":["a","b"],"values":[1]}}\n').length, 0);
  assert.equal(stream.push('{"figure":{"id":"l","kind":"line","color":"#FFFFFF","points":[[0,0],[500,1]]}}\n').length, 0);
  assert.equal(stream.push('{"figure":{"id":"x","kind":"text","x":1,"y":1,"color":"#FFFFFF","text":"hi","onclick":"alert(1)"}}\n').length, 0);
});

test('a saved diagram lesson can be replayed, and an empty one cannot', () => {
  const figure: LessonFigure = box('a', 40, 40);
  const line2 = { say: 'Hi.', steps: [{ op: 'flow' as const, part: 'a' }] };
  assert.equal(validateOverlayLesson({ version: 1, title: 'T', parts: [], figures: [figure], lines: [line2] }).figures?.length, 1);
  assert.throws(() => validateOverlayLesson({ version: 1, title: 'T', parts: [], lines: [{ say: 'Hi.', steps: [] }] }));
  assert.throws(() => validateOverlayLesson({ version: 1, title: 'T', parts: [], figures: [figure, figure], lines: [line2] }), /Duplicate/);
  assert.throws(
    () => validateOverlayLesson({ version: 1, title: 'T', parts: [], figures: [{ id: 'l', kind: 'link', from: 'a', to: 'b', color: '#FFFFFF' }], lines: [line2] }),
    /link/,
  );
});

test('text wraps at spaces, and a very long word stays whole', () => {
  assert.deepEqual(wrapText('one two three four', 8), ['one two', 'three', 'four']);
  assert.deepEqual(wrapText('photosynthesis in', 5), ['photosynthesis', 'in']);
});

test('arrows meet the outline of a box and of an ellipse, not the center', () => {
  assert.deepEqual(edgePoint(box('a', 50, 50), [90, 50]), [60, 50]);
  assert.deepEqual(edgePoint(box('a', 50, 50), [50, 10]), [50, 45]);
  const ellipse: Node = { id: 'e', kind: 'ellipse', x: 0, y: 0, rx: 10, ry: 5, color: '#FFFFFF' };
  assert.deepEqual(edgePoint(ellipse, [20, 0]), [10, 0]);
  assert.deepEqual(edgePoint(ellipse, [0, 20]), [0, 5]);
});

test('an arrow stops just short of both nodes, and overlapping nodes get none', () => {
  const route = linkPath(box('a', 30, 50), box('b', 90, 50));
  assert.ok(route && route.start[0] > 40 && route.end[0] < 80 && !route.control);
  assert.equal(linkPath(box('a', 30, 50), box('b', 30, 50)), undefined);
  assert.equal(linkPath(box('a', 30, 50), box('b', 35, 50)), undefined);
});

test('a return arrow bends away from the outward one', () => {
  const route = linkPath(box('b', 90, 50), box('a', 30, 50), 7);
  assert.ok(route?.control);
  assert.notEqual(route.control[1], 50);
});

test('arrow text sits beside the line instead of covering it', () => {
  const across = linkTextCenter([10, 50], [50, 50], undefined, 20, 4);
  assert.equal(across[0], 30);
  assert.ok(50 - across[1] >= 2.8 - 1e-9);
  const down = linkTextCenter([50, 10], [50, 50], undefined, 20, 4);
  assert.equal(down[1], 30);
  assert.ok(Math.abs(down[0] - 50) >= 10.8 - 1e-9);
  const bent = linkTextCenter([10, 50], [50, 50], [30, 40], 20, 4);
  assert.ok(bent[1] < 45);
});

test('smooth curves still pass through every point', () => {
  assert.equal(pathThrough([[0, 0], [10, 5]]), 'M0 0L10 5');
  const curve = pathThrough([[0, 0], [10, 10], [20, 0]], true);
  assert.equal(curve.match(/C/g)?.length, 2);
  assert.match(curve, / 10 10C/);
  assert.match(curve, / 20 0$/);
});

const curveAt = (piece: PathPiece, t: number): Point => {
  const [a, b, c] = piece;
  return [0, 1].map(axis => (1 - t) ** 2 * a[axis] + 2 * (1 - t) * t * b[axis] + t ** 2 * c[axis]) as unknown as Point;
};
const lengthOf = (piece: PathPiece, from = 0, to = 1) => {
  let total = 0;
  for (let i = 0; i < 2000; i++) {
    const a = curveAt(piece, from + ((to - from) * i) / 2000);
    const b = curveAt(piece, from + ((to - from) * (i + 1)) / 2000);
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return total;
};

test('an arrow\'s moving dots stop behind the head, on a straight line', () => {
  assert.equal(arrowFlowPath([[[0, 0], [40, 0]]]), 'M0 0L36.65 0');
  const route = linkPath(box('a', 30, 50), box('b', 90, 50))!;
  const flowEnd = Number(arrowFlowPath([[route.start, route.end]])!.split('L')[1].split(' ')[0]);
  const headBase = arrowHead(route.end, route.start)[1][0];
  assert.ok(flowEnd + 0.65 <= headBase + 0.01, 'the round end of the last dot stays behind the base');
});

test('moving dots start clear of the box the arrow leaves', () => {
  for (const route of [linkPath(box('a', 30, 50), box('b', 90, 50))!, linkPath(box('a', 30, 50), box('b', 90, 50), 12)!]) {
    assert.ok(route.start[0] - 40 > 0.65, 'a dot at the start does not reach the box');
  }
});

test('a curved arrow is shortened along the curve, and stays on it', () => {
  const piece: PathPiece = [[0, 0], [20, 40], [40, 0]];
  const trimmed = trimPathEnd([piece], 10)![0];
  assert.equal(trimmed.length, 3);
  const end = trimmed[2];
  // Find how far along the original curve the new end sits; it has to be on the curve.
  let best = 0;
  for (let t = 0; t <= 1; t += 1e-4) if (Math.hypot(curveAt(piece, t)[0] - end[0], curveAt(piece, t)[1] - end[1]) < Math.hypot(curveAt(piece, best)[0] - end[0], curveAt(piece, best)[1] - end[1])) best = t;
  const on = curveAt(piece, best);
  assert.ok(Math.hypot(on[0] - end[0], on[1] - end[1]) < 0.01);
  assert.ok(Math.abs(lengthOf(piece, best) - 10) < 0.02);
  // The kept part follows the same curve, so its midpoint is on it too.
  const middle = curveAt(trimmed, 0.5);
  const off = Math.min(...Array.from({ length: 2001 }, (_, i) => Math.hypot(curveAt(piece, i / 2000)[0] - middle[0], curveAt(piece, i / 2000)[1] - middle[1])));
  assert.ok(off < 0.05);
});

test('a smooth arrow is shortened along its last curve', () => {
  const pieces = pathPieces([[0, 0], [30, 20], [60, 0]], true);
  const trimmed = trimPathEnd(pieces, 5)!;
  assert.equal(trimmed.length, 2);
  assert.equal(trimmed[1].length, 4);
  assert.deepEqual(trimmed[0], pieces[0]);
});

test('shortening a path can use up its last stretch, or all of it', () => {
  const corner: PathPiece[] = [[[0, 0], [10, 0]], [[10, 0], [10, 2]]];
  const trimmed = trimPathEnd(corner, 5)!;
  assert.equal(trimmed.length, 1);
  assert.ok(Math.abs(trimmed[0][1][0] - 7) < 1e-6);
  assert.equal(trimPathEnd(corner, 13), undefined);
  assert.equal(arrowFlowPath([[[0, 0], [2, 0]]]), null);
});

test('axis numbers are round and stay inside the range', () => {
  assert.deepEqual(niceTicks(0, 10), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(niceTicks(-5, 5), [-4, -2, 0, 2, 4]);
  assert.deepEqual(niceTicks(0, 1), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.equal(formatTick(0.30000000000000004), '0.3');
  assert.equal(formatTick(2500000), '2.5M');
  assert.equal(formatTick(-355600), '-356K');
  assert.equal(formatTick(2024), '2024');
});

test('chart values land on the right spot, and values off the chart are held at its edge', () => {
  const frame = chartFrame(axes);
  assert.deepEqual(dataToBoard(axes, [0, -5]), [frame.left, frame.bottom]);
  assert.deepEqual(dataToBoard(axes, [10, 5]), [frame.right, frame.top]);
  assert.deepEqual(dataToBoard(axes, [99, 99]), [frame.right, frame.top]);
});

test('a dark color is lightened for the dark card, and a bright one is left alone', () => {
  assert.equal(readableColor('#F2B134'), '#F2B134');
  assert.notEqual(readableColor('#112233'), '#112233');
  assert.match(readableColor('#000000'), /^#[0-9a-f]{6}$/);
});
