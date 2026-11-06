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
  parts: z.array(partSchema).min(1).max(100),
  lines: z.array(lineSchema).min(1).max(60),
});

export type LessonPart = z.infer<typeof partSchema>;
export type LessonStep = z.infer<typeof stepSchema>;
export type LessonLine = z.infer<typeof lineSchema>;
export type OverlayLesson = z.infer<typeof lessonSchema>;

/** Rejects a bad lesson as a whole, before anything reaches the screen. */
export function validateOverlayLesson(value: unknown): OverlayLesson {
  const lesson = lessonSchema.parse(value);
  const ids = new Set<string>();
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

export const pitchRadius = (teeth: number, module: number) => (teeth * module) / 2;
export const tipRadius = (teeth: number, module: number) => pitchRadius(teeth, module) + module;
export const rootRadius = (teeth: number, module: number) => pitchRadius(teeth, module) - 1.25 * module;
