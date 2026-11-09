import test from 'node:test';
import assert from 'node:assert/strict';
import { DIAGRAM_EXAMPLE, INSTRUCTIONS } from '../electron/lesson-assistant';
import { chartFrame, dataToBoard, edgePoint, formatTick, linkPath, linkTextCenter, niceTicks, pathThrough, readableColor, wrapText, type Axes, type Node } from '../shared/diagram';
import { figureSchema, validateOverlayLesson, type LessonFigure } from '../shared/lesson';
import { LessonStream } from '../shared/lesson-stream';

const box = (id: string, x: number, y: number): Node => ({ id, kind: 'box', x, y, width: 20, height: 10, color: '#4C8BF5' });
const line = (id = 'a') => JSON.stringify({ figure: box(id, 40, 40) });
const axes: Axes = { id: 'chart', kind: 'axes', x: 80, y: 45, width: 120, height: 70, xMin: 0, xMax: 10, yMin: -5, yMax: 5 };

test('the diagram example shown to Codex is a complete, valid lesson', () => {
  const stream = new LessonStream();
  const items = [...stream.push(DIAGRAM_EXAMPLE), ...stream.end()];
  assert.deepEqual(items.map(item => item.kind), ['title', 'line', 'figure', 'figure', 'figure', 'figure', 'figure', 'figure', 'figure', 'figure', 'line', 'line']);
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

test('axis numbers are round and stay inside the range', () => {
  assert.deepEqual(niceTicks(0, 10), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(niceTicks(-5, 5), [-4, -2, 0, 2, 4]);
  assert.deepEqual(niceTicks(0, 1), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.equal(formatTick(0.30000000000000004), '0.3');
  assert.equal(formatTick(2500000), '3e6');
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
