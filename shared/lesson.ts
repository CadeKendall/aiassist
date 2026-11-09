import { z } from 'zod';

// The format the overlay plays. Later the AI writes this instead of the demo.
// It is data only: nothing in a lesson is ever executed.

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const finite = z.number().finite();
const coordinate = finite.min(-100).max(100);
const vec3 = z.tuple([coordinate, coordinate, coordinate]);
const positive = finite.positive().max(100);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const axis = z.enum(['x', 'y', 'z']);
/** The scenery of a ready-made form, which should appear but is not worth pointing at. */
export const BACKDROP_ID = 'backdrop';

export const materialSchema = z.enum(['plastic', 'metal', 'matte', 'rubber', 'glass', 'glow']);
const path3d = z.array(vec3).min(2).max(60);
const point2d = z.tuple([coordinate, coordinate]);
const outline = z.array(point2d).min(3).max(400);

const placement = {
  id,
  color,
  position: vec3,
  /** Degrees, applied X then Y then Z. */
  rotation: z.tuple([finite.min(-360).max(360), finite.min(-360).max(360), finite.min(-360).max(360)]).optional(),
  material: materialSchema.optional(),
  /** An earlier part this one is attached to. Its position is then relative, and it moves with it. */
  parent: id.optional(),
  /** Copies in a line, each one step further along. */
  repeat: z.strictObject({ count: z.number().int().min(2).max(60), step: vec3 }).optional(),
  /** Copies evenly around a circle centered on the part. */
  around: z.strictObject({ count: z.number().int().min(2).max(120), radius: finite.min(0).max(100), axis }).optional(),
  /** Adds a mirror image across this axis. */
  mirror: axis.optional(),
};

/** Ready-made parts drawn in code, so one short line gets a detailed model. */
export const COMPONENT_TYPES = [
  'wheel', 'piston', 'casing', 'turbine', 'fan', 'bearing', 'pulley', 'bolt', 'battery', 'resistor', 'capacitor',
  'bulb', 'magnet', 'coil', 'dna', 'atom', 'cell', 'neuron', 'heart', 'lens', 'person',
] as const;

export const partSchema = z.discriminatedUnion('shape', [
  z.strictObject({
    ...placement,
    shape: z.literal('gear'),
    teeth: z.number().int().min(6).max(120),
    /** Pitch diameter per tooth. Gears only mesh when their modules match. */
    module: finite.min(0.01).max(5),
    thickness: positive,
    bore: positive.optional(),
  }),
  z.strictObject({ ...placement, shape: z.literal('box'), size: z.tuple([positive, positive, positive]) }),
  z.strictObject({ ...placement, shape: z.literal('cylinder'), radius: positive, height: positive }),
  z.strictObject({ ...placement, shape: z.literal('sphere'), radius: positive }),
  z.strictObject({ ...placement, shape: z.literal('torus'), radius: positive, tube: positive }),
  z.strictObject({ ...placement, shape: z.literal('cone'), radius: positive, height: positive }),
  z.strictObject({ ...placement, shape: z.literal('capsule'), radius: positive, length: positive }),
  z.strictObject({ ...placement, shape: z.literal('arrow'), length: positive, radius: positive }),
  /** A profile of [radius, y] points, spun around Y. */
  z.strictObject({ ...placement, shape: z.literal('lathe'), profile: z.array(z.tuple([finite.min(0).max(100), coordinate])).min(2).max(60) }),
  /** A round pipe along a smooth path. */
  z.strictObject({ ...placement, shape: z.literal('tube'), path: path3d, radius: positive, closed: z.boolean().optional() }),
  z.strictObject({ ...placement, shape: z.literal('spring'), radius: positive, wire: positive, coils: finite.min(1).max(40), length: positive }),
  /** A flat outline in X and Y, given thickness along Z. */
  z.strictObject({ ...placement, shape: z.literal('extrude'), outline, depth: positive, holes: z.array(outline).max(12).optional() }),
  /** Smoothly blended balls [x, y, z, radius] and tapered sticks [x1, y1, z1, r1, x2, y2, z2, r2]. */
  z.strictObject({
    ...placement,
    shape: z.literal('blob'),
    balls: z.array(z.tuple([coordinate, coordinate, coordinate, positive])).min(1).max(24),
    sticks: z.array(z.tuple([coordinate, coordinate, coordinate, positive, coordinate, coordinate, coordinate, positive])).max(24).optional(),
  }),
  z.strictObject({ ...placement, shape: z.literal('component'), type: z.enum(COMPONENT_TYPES), size: positive, count: z.number().int().min(2).max(60).optional() }),
  /** Atoms ["C", x, y, z] and bonds [firstIndex, secondIndex]. */
  z.strictObject({
    ...placement,
    shape: z.literal('molecule'),
    atoms: z.array(z.tuple([z.string().regex(/^[A-Z][a-z]?$/), coordinate, coordinate, coordinate])).min(1).max(60),
    bonds: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0)])).max(80).optional(),
  }),
  /** Particles flowing along a path, such as air, blood or current. */
  z.strictObject({ ...placement, shape: z.literal('stream'), path: path3d, count: z.number().int().min(1).max(200), size: positive, speed: finite.min(0).max(5), spread: finite.min(0).max(50).optional() }),
]);

// A 2D lesson draws on a board this many units across, with y going down.
export const BOARD_WIDTH = 160;
export const BOARD_HEIGHT = 90;

const boardX = finite.min(0).max(BOARD_WIDTH);
const boardY = finite.min(0).max(BOARD_HEIGHT);
const boardPoint = z.tuple([boardX, boardY]);
const extent = finite.positive().max(BOARD_WIDTH);
const figureText = z.string().min(1).max(80);
const value = finite.min(-1e12).max(1e12);
const chartBox = { x: boardX, y: boardY, width: extent, height: extent };

export const figureSchema = z.discriminatedUnion('kind', [
  z.strictObject({ id, color, kind: z.literal('box'), x: boardX, y: boardY, width: extent, height: extent, text: figureText.optional() }),
  z.strictObject({ id, color, kind: z.literal('ellipse'), x: boardX, y: boardY, rx: extent, ry: extent, text: figureText.optional() }),
  z.strictObject({ id, color, kind: z.literal('polygon'), points: z.array(boardPoint).min(3).max(60) }),
  z.strictObject({
    id,
    color,
    kind: z.literal('line'),
    points: z.array(boardPoint).min(2).max(200),
    arrow: z.boolean().optional(),
    dashed: z.boolean().optional(),
    smooth: z.boolean().optional(),
  }),
  z.strictObject({ id, color, kind: z.literal('link'), from: id, to: id, text: figureText.optional() }),
  z.strictObject({ id, color, kind: z.literal('text'), x: boardX, y: boardY, text: z.string().min(1).max(120), size: z.enum(['small', 'medium', 'large']).optional(), width: extent.optional() }),
  z.strictObject({
    id,
    color: color.optional(),
    kind: z.literal('axes'),
    ...chartBox,
    xMin: value,
    xMax: value,
    yMin: value,
    yMax: value,
    xLabel: figureText.optional(),
    yLabel: figureText.optional(),
  }),
  z.strictObject({ id, color: color.optional(), kind: z.literal('equation'), x: boardX, y: boardY, tex: z.string().min(1).max(240), size: z.enum(['small', 'medium', 'large']).optional() }),
  /** Several figures that appear and are highlighted as one. */
  z.strictObject({ id, kind: z.literal('group'), members: z.array(id).min(1).max(30), text: figureText.optional() }),
  /** One line of source code, left-aligned in a fixed-width font. */
  z.strictObject({ id, color, kind: z.literal('codeline'), x: boardX, y: boardY, width: extent, text: z.string().min(1).max(120) }),
  z.strictObject({ id, color, kind: z.literal('plot'), axes: id, points: z.array(z.tuple([value, value])).min(2).max(200), smooth: z.boolean().optional() }),
  z.strictObject({
    id,
    color,
    kind: z.literal('bars'),
    ...chartBox,
    labels: z.array(z.string().min(1).max(40)).min(1).max(12),
    values: z.array(value).min(1).max(12),
    yLabel: figureText.optional(),
  }),
]);

const nodeId = z.string().regex(/^[a-zA-Z0-9_]{1,24}$/);
const diagramNode = z.strictObject({ id: nodeId, text: figureText, color: color.optional(), date: z.string().min(1).max(24).optional() });
const diagramEdge = z.strictObject({ from: nodeId, to: nodeId, text: figureText.optional() });

/** What is connected to what. The app works out where everything goes. */
export const diagramSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.enum(['flow', 'tree', 'cycle', 'timeline']), nodes: z.array(diagramNode).min(1).max(24), edges: z.array(diagramEdge).max(40).optional() }),
  z.strictObject({
    type: z.literal('compare'),
    columns: z.array(z.strictObject({ id: nodeId, text: figureText, color: color.optional(), items: z.array(z.string().min(1).max(60)).min(1).max(8) })).min(2).max(4),
  }),
]);

const motionSpeed = finite.min(0).max(10);

const stepSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('show'), part: id }),
  z.strictObject({ op: z.literal('hide'), part: id }),
  z.strictObject({
    op: z.literal('spin'),
    part: id,
    axis: z.enum(['x', 'y', 'z']).optional(),
    /** Radians per second. 0 stops the part. */
    speed: finite.min(-30).max(30),
  }),
  z.strictObject({ op: z.literal('slide'), part: id, axis, distance: finite.min(0).max(50), speed: motionSpeed }),
  z.strictObject({ op: z.literal('swing'), part: id, axis, angle: finite.min(0).max(180), speed: motionSpeed }),
  z.strictObject({ op: z.literal('pulse'), part: id, amount: finite.min(0).max(1), speed: motionSpeed }),
  z.strictObject({ op: z.literal('follow'), part: id, path: path3d, speed: finite.min(0).max(5) }),
  z.strictObject({ op: z.literal('stop'), part: id }),
  /** Moves through poses [x, y, z, rotX, rotY, rotZ] in time, so linked parts can stay exactly in step. */
  z.strictObject({ op: z.literal('animate'), part: id, period: finite.min(0.2).max(30), frames: z.array(z.tuple([coordinate, coordinate, coordinate, finite.min(-7200).max(7200), finite.min(-7200).max(7200), finite.min(-7200).max(7200)])).min(2).max(200), loop: z.boolean().optional() }),
  /** Makes a part see-through, to show what is inside it. */
  z.strictObject({ op: z.literal('ghost'), part: id, opacity: finite.min(0).max(1).optional() }),
  z.strictObject({ op: z.literal('solid'), part: id }),
  /** Slices away the half of a part facing along this axis. */
  z.strictObject({ op: z.literal('cut'), part: id, axis: axis.optional() }),
  z.strictObject({ op: z.literal('uncut'), part: id }),
  /** Sends the on-screen pointer here without changing anything. */
  z.strictObject({ op: z.literal('point'), part: id }),
  z.strictObject({ op: z.literal('highlight'), part: id }),
  z.strictObject({ op: z.literal('unhighlight'), part: id }),
  z.strictObject({
    op: z.literal('label'),
    part: id,
    text: z.string().min(1).max(60),
    side: z.enum(['above', 'below']).optional(),
  }),
  z.strictObject({ op: z.literal('unlabel'), part: id }),
  /** Sends moving dots along a 2D line or link. */
  z.strictObject({ op: z.literal('flow'), part: id }),
]);

export const lineSchema = z.strictObject({
  /** One spoken sentence, also shown as the caption. */
  say: z.string().min(1).max(240),
  /** Applied when this line's speech starts. */
  steps: z.array(stepSchema).max(40),
});

export const lessonSchema = z.strictObject({
  version: z.literal(1),
  title: z.string().min(1).max(120),
  /** A lesson has either 3D parts or 2D figures. */
  parts: z.array(partSchema).max(100),
  figures: z.array(figureSchema).max(100).optional(),
  lines: z.array(lineSchema).min(1).max(60),
});

export type LessonPart = z.infer<typeof partSchema>;
export type LessonFigure = z.infer<typeof figureSchema>;
export type LessonDiagram = z.infer<typeof diagramSchema>;
export type MaterialName = z.infer<typeof materialSchema>;
export type LessonStep = z.infer<typeof stepSchema>;
export type LessonLine = z.infer<typeof lineSchema>;
export type OverlayLesson = z.infer<typeof lessonSchema>;

/** Rejects a bad lesson as a whole, before anything reaches the screen. */
export function validateOverlayLesson(value: unknown): OverlayLesson {
  const lesson = lessonSchema.parse(value);
  const figures = lesson.figures ?? [];
  if (lesson.parts.length + figures.length === 0) throw new Error('A lesson needs something to show.');
  const ids = new Set<string>();
  for (const part of lesson.parts) {
    if (part.parent && !ids.has(part.parent)) throw new Error(`Part ${part.id}: its parent must come first.`);
    ids.add(part.id);
  }
  const known = new Map<string, LessonFigure>();
  for (const figure of figures) {
    if (ids.has(figure.id)) throw new Error(`Duplicate figure id: ${figure.id}`);
    const problem = figureProblem(figure, known);
    if (problem) throw new Error(`Figure ${figure.id}: ${problem}`);
    ids.add(figure.id);
    known.set(figure.id, figure);
  }
  const partIds = new Set<string>();
  for (const part of lesson.parts) {
    if (partIds.has(part.id)) throw new Error(`Duplicate part id: ${part.id}`);
    partIds.add(part.id);
    if (part.shape === 'gear' && part.bore !== undefined && part.bore >= rootRadius(part.teeth, part.module)) {
      throw new Error(`Gear ${part.id}: bore does not fit inside the teeth.`);
    }
  }
  for (const line of lesson.lines) {
    for (const step of line.steps) {
      if (!ids.has(step.part)) throw new Error(`Step refers to a missing part: ${step.part}`);
    }
  }
  return lesson;
}

/** What a single figure gets wrong beyond its fields, given the figures before it. */
export function figureProblem(figure: LessonFigure, known: ReadonlyMap<string, LessonFigure>): string | undefined {
  const isNode = (name: string) => ['box', 'ellipse'].includes(known.get(name)?.kind ?? '');
  switch (figure.kind) {
    case 'link':
      if (figure.from === figure.to) return 'a link needs two different ends';
      return isNode(figure.from) && isNode(figure.to) ? undefined : 'a link must join two earlier boxes or ellipses';
    case 'plot':
      return known.get(figure.axes)?.kind === 'axes' ? undefined : 'a plot needs earlier axes';
    case 'axes':
      return figure.xMin < figure.xMax && figure.yMin < figure.yMax ? undefined : 'the axis ranges are backwards or empty';
    case 'bars':
      return figure.labels.length === figure.values.length ? undefined : 'bars need one label per value';
    case 'group':
      return figure.members.every(member => known.has(member)) ? undefined : 'a group needs earlier members';
    default:
      return undefined;
  }
}

export const pitchRadius = (teeth: number, module: number) => (teeth * module) / 2;
export const tipRadius = (teeth: number, module: number) => pitchRadius(teeth, module) + module;
export const rootRadius = (teeth: number, module: number) => pitchRadius(teeth, module) - 1.25 * module;
