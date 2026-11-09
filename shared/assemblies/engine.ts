import { z } from 'zod';
import type { LessonPart } from '../lesson';
import { form, type Form } from '../packs/form';
import { DARK, GREEN, RED, SEE_THROUGH, STEEL, highlights, labels, moves, roundPose, shows, type Assembly, type Pose } from './common';

const CRANK = 1;
const ROD = 3.2;
const VALVE_SEAT = 5.12;
const VALVE_LIFT = 0.45;
const VALVE_X = 0.6;
const PISTON_ABOVE_PIN = 0.15;
const FLAME_ABOVE_PISTON = 0.75;
const RAD = Math.PI / 180;

const STROKE_SECONDS = 5.5;
const RUN_SECONDS = 2.4;
const DEGREES_PER_FRAME = 7.5;

// ---- The linkage. Everything follows from the crank angle: 0 is the piston at the very top.

export const crankPin = (degrees: number): [number, number] => [CRANK * Math.sin(degrees * RAD), CRANK * Math.cos(degrees * RAD)];

/** How high the pin at the piston sits, which the rod's fixed length decides. */
export function wristPin(degrees: number): number {
  const [x, y] = crankPin(degrees);
  return y + Math.sqrt(ROD * ROD - x * x);
}

/** How far a valve has opened during its stroke, closed at both ends so it cannot meet the piston. */
export function valveOpening(degrees: number, strokeStart: number): number {
  const into = ((degrees % 720) + 720 - strokeStart) % 720;
  return into < 180 ? VALVE_LIFT * Math.sin(into * RAD) : 0;
}

const POSES: Record<string, (degrees: number) => Pose> = {
  crank: degrees => [0, 0, 0, 0, 0, -degrees],
  piston: degrees => [0, wristPin(degrees) + PISTON_ABOVE_PIN, 0, 0, 0, 0],
  rod: degrees => {
    const [x, y] = crankPin(degrees);
    const wrist = wristPin(degrees);
    return [x / 2, (y + wrist) / 2, 0, 0, 0, Math.atan2(x, wrist - y) / RAD];
  },
  intake_valve: degrees => [-VALVE_X, VALVE_SEAT - valveOpening(degrees, 0), 0, 0, 0, 0],
  exhaust_valve: degrees => [VALVE_X, VALVE_SEAT - valveOpening(degrees, 540), 0, 0, 0, 0],
};

const pose = (name: string, degrees: number) => roundPose(POSES[name](degrees));

function turn(from: number, to: number, period: number, loop = false) {
  const count = Math.round((to - from) / DEGREES_PER_FRAME);
  const angles = Array.from({ length: count + 1 }, (_, index) => from + (index * (to - from)) / count);
  return Object.keys(POSES).map(name => moves(name, period, angles.map(angle => pose(name, angle)), loop));
}

function engine(): Assembly {
  const metal = { material: 'metal' } as const;
  const glass = { material: 'glass' } as const;
  const start = (name: string) => pose(name, 0);
  const place = (name: string) => ({ position: start(name).slice(0, 3) as [number, number, number] });
  const across: [number, number, number] = [90, 0, 0];
  const parts: LessonPart[] = [
    { id: 'crankcase', shape: 'box', color: SEE_THROUGH, position: [0, 0.05, -0.1], size: [3.9, 3.8, 2.2], ...glass },
    { id: 'cylinder', shape: 'cylinder', color: SEE_THROUGH, position: [0, 3.55, 0], radius: 1.25, height: 3.1, ...glass },
    { id: 'head', shape: 'box', color: SEE_THROUGH, position: [0, 5.45, 0], size: [3, 0.7, 2.1], ...glass },
    { id: 'intake_port', shape: 'tube', color: GREEN, position: [0, 0, 0], path: [[-3.2, 6.3, 0], [-1.7, 6.1, 0], [-0.85, 5.8, 0], [-VALVE_X, 5.3, 0]], radius: 0.28, ...glass },
    { id: 'exhaust_port', shape: 'tube', color: RED, position: [0, 0, 0], path: [[3.2, 6.3, 0], [1.7, 6.1, 0], [0.85, 5.8, 0], [VALVE_X, 5.3, 0]], radius: 0.28, ...glass },
    { id: 'crank', shape: 'extrude', color: '#8D97A5', position: [0, 0, 0], outline: Array.from({ length: 40 }, (_, i) => {
      // Wider on the side opposite the pin, like a real counterweight, which also makes it read as turning.
      const angle = (i / 40) * Math.PI * 2;
      const radius = 1.32 + 0.28 * Math.cos(angle + Math.PI / 2);
      return [Math.round(Math.cos(angle) * radius * 1000) / 1000, Math.round(Math.sin(angle) * radius * 1000) / 1000] as [number, number];
    }), depth: 0.3, ...metal },
    { id: 'crank_pin', shape: 'cylinder', color: STEEL, position: [0, CRANK, 0], rotation: across, radius: 0.2, height: 1.2, parent: 'crank', ...metal },
    { id: 'shaft', shape: 'cylinder', color: STEEL, position: [0, 0, 0], rotation: across, radius: 0.3, height: 2.4, parent: 'crank', ...metal },
    { id: 'rod', shape: 'capsule', color: STEEL, ...place('rod'), rotation: start('rod').slice(3) as [number, number, number], radius: 0.17, length: ROD - 0.34, ...metal },
    { id: 'piston', shape: 'cylinder', color: '#C7CFDA', ...place('piston'), radius: 1.18, height: 1.1, ...metal },
    { id: 'piston_ring_top', shape: 'torus', color: DARK, position: [0, 0.34, 0], rotation: across, radius: 1.18, tube: 0.035, parent: 'piston', material: 'rubber' },
    { id: 'piston_ring_lower', shape: 'torus', color: DARK, position: [0, 0.12, 0], rotation: across, radius: 1.18, tube: 0.035, parent: 'piston', material: 'rubber' },
    { id: 'intake_valve', shape: 'lathe', color: GREEN, ...place('intake_valve'), profile: VALVE_PROFILE, ...metal },
    { id: 'exhaust_valve', shape: 'lathe', color: RED, ...place('exhaust_valve'), profile: VALVE_PROFILE, ...metal },
    { id: 'spark_plug', shape: 'cylinder', color: '#E4E8EE', position: [0, 5.6, 0], radius: 0.13, height: 1.1, ...metal },
    { id: 'spark', shape: 'sphere', color: '#FFF2A8', position: [0, 4.98, 0], radius: 0.17, material: 'glow' },
    { id: 'flame', shape: 'sphere', color: '#FF9A3C', ...{ position: [0, 5, 0] as [number, number, number] }, radius: 0.5, material: 'glow' },
    { id: 'intake_flow', shape: 'stream', color: '#7FD4F5', position: [0, 0, 0], path: [[-3.2, 6.3, 0], [-1.7, 6.1, 0], [-0.85, 5.8, 0], [-VALVE_X, 5.1, 0], [-0.4, 4.2, 0], [0.2, 3.6, 0]], count: 45, size: 0.075, speed: 0.45, spread: 0.12, material: 'glow' },
    { id: 'exhaust_flow', shape: 'stream', color: '#AEB6C0', position: [0, 0, 0], path: [[-0.2, 3.9, 0], [0.4, 4.5, 0], [VALVE_X, 5.1, 0], [0.85, 5.8, 0], [1.7, 6.1, 0], [3.2, 6.3, 0]], count: 45, size: 0.075, speed: 0.45, spread: 0.12, material: 'glow' },
  ];
  const flameRise = Array.from({ length: 25 }, (_, index) => {
    const angle = 360 + index * 7.5;
    return roundPose([0, Math.min(5, wristPin(angle) + PISTON_ABOVE_PIN + FLAME_ABOVE_PISTON), 0, 0, 0, 0]);
  });
  return {
    parts,
    hidden: ['spark', 'flame', 'intake_flow', 'exhaust_flow'],
    idle: 'run',
    stages: {
      intake: {
        words: ['intake', 'suck', 'sucks', 'draws'],
        steps: [...turn(0, 180, STROKE_SECONDS), shows('intake_flow'), highlights('intake_valve'), labels('intake_valve', 'Intake valve open'), labels('intake_port', 'Fuel and air flow in')],
      },
      compression: {
        words: ['compression', 'compress', 'compresses', 'squeezes', 'squeezing'],
        steps: [...turn(180, 360, STROKE_SECONDS), highlights('piston'), labels('piston', 'Piston squeezes the mixture'), labels('head', 'Both valves closed')],
      },
      power: {
        words: ['power', 'ignites', 'combustion', 'spark'],
        steps: [...turn(360, 540, STROKE_SECONDS), shows('spark'), shows('flame'), moves('flame', STROKE_SECONDS, flameRise), { op: 'pulse', part: 'spark', amount: 0.8, speed: 4 }, labels('spark_plug', 'Spark ignites the mixture'), labels('crank', 'Burning gas pushes the crank round'), highlights('crank')],
      },
      exhaust: {
        words: ['exhaust'],
        steps: [...turn(540, 720, STROKE_SECONDS), shows('exhaust_flow'), highlights('exhaust_valve'), labels('exhaust_valve', 'Exhaust valve open'), labels('exhaust_port', 'Burned gas leaves')],
      },
      run: { words: [], steps: turn(0, 720, RUN_SECONDS, true) },
    },
  };
}

const VALVE_PROFILE: [number, number][] = [[0, 0], [0.42, 0], [0.42, 0.06], [0.11, 0.22], [0.07, 0.32], [0.07, 1.5], [0, 1.5]];

export const FOUR_STROKE: Form<Assembly> = form(
  'four_stroke_engine',
  'no fields. Stages: intake, compression, power, exhaust.',
  z.strictObject({}),
  {},
  engine,
);
