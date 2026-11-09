import { z } from 'zod';

// The format the overlay plays. Later the AI writes this instead of the demo.
// It is data only: nothing in a lesson is ever executed.

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const finite = z.number().finite();
const coordinate = finite.min(-100).max(100);
const vec3 = z.tuple([coordinate, coordinate, coordinate]);
const positive = finite.positive().max(100);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const placement = {
  id,
  color,
  position: vec3,
  /** Degrees, applied X then Y then Z. */
  rotation: vec3.optional(),
};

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
  z.strictObject({ id, color, kind: z.literal('text'), x: boardX, y: boardY, text: z.string().min(1).max(120), size: z.enum(['small', 'medium', 'large']).optional() }),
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
export type LessonStep = z.infer<typeof stepSchema>;
export type LessonLine = z.infer<typeof lineSchema>;
export type OverlayLesson = z.infer<typeof lessonSchema>;

/** Rejects a bad lesson as a whole, before anything reaches the screen. */
export function validateOverlayLesson(value: unknown): OverlayLesson {
  const lesson = lessonSchema.parse(value);
  const figures = lesson.figures ?? [];
  if (lesson.parts.length + figures.length === 0) throw new Error('A lesson needs something to show.');
  const ids = new Set<string>();
  const known = new Map<string, LessonFigure>();
  for (const figure of figures) {
    if (ids.has(figure.id)) throw new Error(`Duplicate figure id: ${figure.id}`);
    const problem = figureProblem(figure, known);
    if (problem) throw new Error(`Figure ${figure.id}: ${problem}`);
    ids.add(figure.id);
    known.set(figure.id, figure);
  }
  for (const part of lesson.parts) {
    if (ids.has(part.id)) throw new Error(`Duplicate part id: ${part.id}`);
    ids.add(part.id);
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
    default:
      return undefined;
  }
}

export const pitchRadius = (teeth: number, module: number) => (teeth * module) / 2;
export const tipRadius = (teeth: number, module: number) => pitchRadius(teeth, module) + module;
export const rootRadius = (teeth: number, module: number) => pitchRadius(teeth, module) - 1.25 * module;
