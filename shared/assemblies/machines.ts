import { z } from 'zod';
import type { LessonPart, LessonStep } from '../lesson';
import { form, type Form } from '../packs/form';
import { COPPER, DARK, BLUE, RED, STEEL, highlights, holds, labels, moves, roundPose, shows, type Assembly, type Pose, type Xyz } from './common';

// ---- Gears. Tooth counts decide everything: sizes, spacing, speeds and how the teeth interlock.

const MODULE = 0.25;
const DEGREES = 180 / Math.PI;
const MAX_SPIN = 4;

export const pitchRadius = (teeth: number) => (teeth * MODULE) / 2;

/** Each gear turns the other way from the last, slower by the ratio of their teeth. */
export function gearSpeeds(teeth: readonly number[], first: number): number[] {
  return teeth.reduce<number[]>((speeds, count, index) => [...speeds, index === 0 ? first : (-speeds[index - 1] * teeth[index - 1]) / count], []);
}

/** Starting angles, in radians, that put a tooth of each gear into a gap of the next. */
export function meshAngles(teeth: readonly number[]): number[] {
  return teeth.reduce<number[]>((angles, count, index) => {
    if (index === 0) return [0];
    const pitch = (Math.PI * 2) / count;
    const angle = Math.PI + pitch / 2 - (angles[index - 1] * teeth[index - 1]) / count;
    // Whole turns change nothing about where the teeth are.
    return [...angles, Math.atan2(Math.sin(angle), Math.cos(angle))];
  }, []);
}

function gearTrain({ teeth, rpm }: { teeth: number[]; rpm?: number }): Assembly {
  const speeds = gearSpeeds(teeth, 1);
  // Slow enough to see, even if the fastest gear is a small one further down.
  const scale = Math.min(1.2, MAX_SPIN / Math.max(...speeds.map(Math.abs)));
  const angles = meshAngles(teeth);
  let x = 0;
  const parts = teeth.map((count, index): LessonPart => {
    if (index > 0) x += pitchRadius(teeth[index - 1]) + pitchRadius(count);
    return { id: `g${index}`, shape: 'gear', color: ['#4C8BF5', '#57C26B', '#F2B134', '#E8665A', '#A77BEA'][index % 5], position: [Math.round(x * 1000) / 1000, 0, 0], rotation: [0, 0, Math.round(angles[index] * DEGREES * 100) / 100], teeth: count, module: MODULE, thickness: 0.5, material: 'metal' };
  });
  const last = teeth.length - 1;
  const ratio = Math.abs(speeds[last]);
  const outSpeed = rpm === undefined ? `${Math.round(ratio * 100) / 100}x input speed` : `${Math.round(rpm * ratio * 10) / 10} rpm`;
  const torque = Math.round((1 / ratio) * 100) / 100;
  const spins: LessonStep[] = speeds.map((speed, index) => ({ op: 'spin', part: `g${index}`, axis: 'z', speed: Math.round(speed * scale * 1000) / 1000 }));
  return {
    parts,
    hidden: [],
    idle: 'run',
    stages: {
      input: { words: ['input', 'driver', 'drive gear'], steps: [...spins, highlights('g0'), labels('g0', rpm === undefined ? `${teeth[0]} teeth: input` : `${teeth[0]} teeth, ${rpm} rpm`)] },
      output: { words: ['output', 'driven', 'last gear'], steps: [...spins, highlights(`g${last}`), labels(`g${last}`, `${teeth[last]} teeth, ${outSpeed}`)] },
      ratio: { words: ['ratio', 'torque'], steps: [...spins, highlights('g0'), highlights(`g${last}`), labels(`g${last}`, `Speed x${Math.round(ratio * 100) / 100}, torque x${torque}`)] },
      run: { words: [], steps: spins },
    },
  };
}

export const GEAR_TRAIN: Form<Assembly> = form(
  'gear_train',
  'teeth (2 to 5 whole numbers, from 6 to 80, input gear first), and rpm (of the input; give it whenever the lesson states a speed). Stages: input, output, ratio',
  z.strictObject({ teeth: z.array(z.number().int().min(6).max(80)).min(2).max(5), rpm: z.number().finite().positive().max(1e6).optional() }),
  { teeth: [40, 20, 10], rpm: 60 },
  gearTrain,
);

// ---- A simple DC motor. Field runs along x and the coil's long sides along y, so the
// forces are along z. The whole thing is turned on a stand so that those forces can be seen.

const TURN_SECONDS = 2.8;
const STAGE_SECONDS = 5;
const COIL_SIDE = 2.2;
const RAD = Math.PI / 180;

// Which way the forces turn it: the right side is pushed toward +z, which is a negative turn about y.
const ANGLE_AT = { start: 0, currentOn: -30, forced: -120, halfTurnLater: -300 };

/** A force stays on its side of the coil as it turns, and keeps pointing the same way. */
function forceFollowing(part: string, side: 1 | -1, from: number, to: number): LessonStep {
  const frames = Array.from({ length: 25 }, (_, index): Pose => {
    const angle = (from + (index * (to - from)) / 24) * RAD;
    return roundPose([side * COIL_SIDE * Math.cos(angle), 0, -side * COIL_SIDE * Math.sin(angle), side * 90, 0, 0]);
  });
  return moves(part, STAGE_SECONDS, frames);
}

const coilPose = (degrees: number): Pose => [0, 0, 0, 0, degrees, 0];
const coilTurn = (from: number, to: number) => Array.from({ length: 25 }, (_, index) => coilPose(from + (index * (to - from)) / 24));

/** Square corners, so the current can follow exactly the same path as the wire. */
const COIL: Xyz[] = [
  [-0.3, -1.5, 0], [-2.05, -1.5, 0], [-2.2, -1.4, 0], [-2.2, 1.4, 0], [-2.05, 1.5, 0],
  [2.05, 1.5, 0], [2.2, 1.4, 0], [2.2, -1.4, 0], [2.05, -1.5, 0], [0.3, -1.5, 0],
];

function dcMotor(): Assembly {
  const metal = { material: 'metal' } as const;
  const onStand = { parent: 'stand' } as const;
  const held = holds('shaft', coilPose(ANGLE_AT.start));
  const turning = (from: number, to: number) => moves('shaft', STAGE_SECONDS, coilTurn(from, to));
  const line = (id: string, y: number): LessonPart => ({ id, shape: 'stream', color: '#F2B134', position: [0, 0, 0], path: [[-3.6, y, 0], [3.6, y, 0]], count: 14, size: 0.08, speed: 0.3, material: 'glow', ...onStand });
  const fieldLines = ['field_top', 'field_middle', 'field_bottom'];
  const parts: LessonPart[] = [
    { id: 'stand', shape: 'sphere', color: DARK, position: [0, 0, 0], rotation: [0, -30, 0], radius: 0.01 },
    { id: 'magnet_n', shape: 'box', color: RED, position: [-4.4, 0, 0], size: [1.5, 3.2, 1.4], ...onStand },
    { id: 'magnet_s', shape: 'box', color: BLUE, position: [4.4, 0, 0], size: [1.5, 3.2, 1.4], ...onStand },
    { id: 'shaft', shape: 'cylinder', color: STEEL, position: [0, 0, 0], radius: 0.12, height: 6.4, ...metal, ...onStand },
    { id: 'coil', shape: 'tube', color: COPPER, position: [0, 0, 0], path: COIL, radius: 0.12, parent: 'shaft', ...metal },
    { id: 'lead_a', shape: 'tube', color: COPPER, position: [0, 0, 0], path: [[-0.3, -1.5, 0], [-0.32, -1.95, 0], [-0.36, -2.35, 0]], radius: 0.08, parent: 'shaft', ...metal },
    { id: 'lead_b', shape: 'tube', color: COPPER, position: [0, 0, 0], path: [[0.3, -1.5, 0], [0.32, -1.95, 0], [0.36, -2.35, 0]], radius: 0.08, parent: 'shaft', ...metal },
    { id: 'commutator', shape: 'cylinder', color: '#D9A441', position: [0, -2.35, 0], radius: 0.42, height: 0.7, parent: 'shaft', ...metal },
    // The split that makes it a commutator, and that shows it turning.
    { id: 'commutator_gap', shape: 'box', color: DARK, position: [0, -2.35, 0], size: [0.09, 0.74, 0.88], parent: 'shaft', material: 'matte' },
    { id: 'brush_left', shape: 'box', color: DARK, position: [-0.72, -2.35, 0], size: [0.55, 0.4, 0.4], material: 'matte', ...onStand },
    { id: 'brush_right', shape: 'box', color: DARK, position: [0.72, -2.35, 0], size: [0.55, 0.4, 0.4], material: 'matte', ...onStand },
    { id: 'battery', shape: 'component', type: 'battery', color: '#57C26B', position: [0, -4.4, 0], rotation: [0, 0, 90], size: 2.4, ...onStand },
    { id: 'wire_left', shape: 'tube', color: COPPER, position: [0, 0, 0], path: [[-1, -2.35, 0], [-2.2, -2.9, 0], [-2.2, -4.4, 0], [-1.2, -4.4, 0]], radius: 0.05, ...onStand },
    { id: 'wire_right', shape: 'tube', color: COPPER, position: [0, 0, 0], path: [[1, -2.35, 0], [2.2, -2.9, 0], [2.2, -4.4, 0], [1.2, -4.4, 0]], radius: 0.05, ...onStand },
    line('field_top', 1.05),
    line('field_middle', 0),
    line('field_bottom', -1.05),
    { id: 'current', shape: 'stream', color: '#7FF0FF', position: [0, 0, 0], path: COIL, count: 26, size: 0.16, speed: 0.22, parent: 'shaft', material: 'glow' },
    // Up the left side and down the right, across a field pointing right: back on the left, forward on the right.
    { id: 'force_a', shape: 'arrow', color: '#FF9A3C', position: [-2.2, 0, 0], rotation: [-90, 0, 0], length: 2, radius: 0.13, material: 'glow', ...onStand },
    { id: 'force_b', shape: 'arrow', color: '#FF9A3C', position: [2.2, 0, 0], rotation: [90, 0, 0], length: 2, radius: 0.13, material: 'glow', ...onStand },
  ];
  const arrowsThrob = ['force_a', 'force_b'].map(part => ({ op: 'pulse' as const, part, amount: 0.12, speed: 1.3 }));
  return {
    parts,
    hidden: ['stand', ...fieldLines, 'current', 'force_a', 'force_b'],
    idle: 'run',
    stages: {
      field: { words: ['magnet', 'magnets', 'magnetic', 'field'], steps: [held, ...fieldLines.map(shows), highlights('magnet_n'), highlights('magnet_s'), labels('magnet_n', 'North pole'), labels('magnet_s', 'South pole')] },
      current: { words: ['current', 'battery', 'electrons'], steps: [turning(ANGLE_AT.start, ANGLE_AT.currentOn), shows('current'), highlights('coil'), labels('coil', 'Current through the coil'), labels('battery', 'Battery', 'below')] },
      force: { words: ['force', 'forces', 'torque', 'push', 'pushes'], steps: [turning(ANGLE_AT.currentOn, ANGLE_AT.forced), forceFollowing('force_a', -1, ANGLE_AT.currentOn, ANGLE_AT.forced), forceFollowing('force_b', 1, ANGLE_AT.currentOn, ANGLE_AT.forced), ...fieldLines.map(shows), shows('current'), shows('force_a'), shows('force_b'), ...arrowsThrob, labels('force_a', 'Pushed back'), labels('force_b', 'Pushed forward')] },
      commutator: { words: ['commutator', 'brush', 'brushes', 'reverses', 'flips'], steps: [turning(ANGLE_AT.forced, ANGLE_AT.halfTurnLater), shows('current'), highlights('commutator'), labels('commutator', 'Flips the current each half turn'), labels('brush_right', 'Brushes', 'below')] },
      run: { words: [], steps: [moves('shaft', TURN_SECONDS, coilTurn(0, -360), true)] },
    },
  };
}

export const DC_MOTOR: Form<Assembly> = form(
  'dc_motor',
  'no fields. Stages: field, current, force, commutator',
  z.strictObject({}),
  {},
  dcMotor,
);
