import type { LessonPart, LessonStep } from '../lesson';

// A ready-made 3D model: ordinary parts plus named stages, each of which is ordinary steps.
// The overlay only ever sees parts and steps, so a saved lesson replays without any of this.

export type Xy = readonly [number, number];
export type Xyz = [number, number, number];
export type Pose = [number, number, number, number, number, number];

export interface Stage {
  /** Words that mean a sentence is about this stage. */
  words: string[];
  steps: LessonStep[];
}

export interface Assembly {
  parts: LessonPart[];
  /** Parts that only appear during a stage. */
  hidden: string[];
  /** In teaching order. */
  stages: Record<string, Stage>;
  /** The stage a line goes to when it is not about any particular one. */
  idle: string;
  /** Motion that starts once and never stops, so that changing stage cannot make it jump. */
  always?: LessonStep[];
}

export const COPPER = '#C8814A';
export const STEEL = '#B8C0CC';
export const DARK = '#3A4048';
export const SEE_THROUGH = '#9FB4C7';
export const BLUE = '#3B7BE0';
export const RED = '#E0463C';
export const GREEN = '#57C26B';

const round = (value: number) => Math.round(value * 1000) / 1000;
export const roundPose = (pose: Pose): Pose => pose.map(round) as Pose;

/** A smooth closed outline through these corners. */
export function smooth(points: readonly Xy[], perSide = 4): [number, number][] {
  const count = points.length;
  const result: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const [p0, p1, p2, p3] = [points[(i - 1 + count) % count], points[i], points[(i + 1) % count], points[(i + 2) % count]];
    for (let step = 0; step < perSide; step++) {
      const t = step / perSide;
      const at = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
      result.push([round(at(p0[0], p1[0], p2[0], p3[0])), round(at(p0[1], p1[1], p2[1], p3[1]))]);
    }
  }
  return result;
}

export function moves(part: string, period: number, frames: Pose[], loop = false): LessonStep {
  return { op: 'animate', part, period, frames, ...(loop ? { loop } : {}) };
}

/** Holds a part at one pose, reached from wherever it was. */
export const holds = (part: string, pose: Pose): LessonStep => moves(part, 1, [pose, pose]);

export const labels = (part: string, text: string, side?: 'above' | 'below'): LessonStep => ({ op: 'label', part, text, ...(side ? { side } : {}) });
export const highlights = (part: string): LessonStep => ({ op: 'highlight', part });
export const shows = (part: string): LessonStep => ({ op: 'show', part });

/** What is left of a stage when the lesson moves on: everything it switched on is switched off. */
export function undo(steps: readonly LessonStep[]): LessonStep[] {
  return steps.flatMap((step): LessonStep[] => {
    if (step.op === 'show') return [{ op: 'hide', part: step.part }];
    if (step.op === 'highlight') return [{ op: 'unhighlight', part: step.part }];
    if (step.op === 'label') return [{ op: 'unlabel', part: step.part }];
    if (step.op === 'pulse') return [{ op: 'stop', part: step.part }];
    return [];
  });
}
