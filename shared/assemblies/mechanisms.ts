import { z } from 'zod';
import { pitchRadius as pitchRadiusOf, tipRadius, type LessonPart, type LessonStep } from '../lesson';
import { form, type Form } from '../packs/form';
import { DARK, SEE_THROUGH, STEEL, highlights, labels, moves, roundPose, shows, type Assembly, type Pose, type Xyz } from './common';

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const round = (value: number) => Math.round(value * 1000) / 1000;
const quantity = (value: number) => Number(value.toPrecision(3)).toLocaleString('en-US');
const across: [number, number, number] = [90, 0, 0];

type Xy = [number, number];

/** A bar between two points, for a capsule whose length is along Y. */
function barPose(from: Xy, to: Xy, z = 0): Pose {
  return [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, z, 0, 0, Math.atan2(from[0] - to[0], to[1] - from[1]) / RAD];
}

/** Rotations carried past a full turn, so moving between two frames never spins the long way round. */
function unwrapped(frames: Pose[]): Pose[] {
  let previous = frames[0][5];
  return frames.map(frame => {
    let angle = frame[5];
    while (angle - previous > 180) angle -= 360;
    while (angle - previous < -180) angle += 360;
    previous = angle;
    return roundPose([frame[0], frame[1], frame[2], frame[3], frame[4], angle]);
  });
}

// ---- Four-bar linkage.

type Links = { crank: number; coupler: number; rocker: number; ground: number };

/** Crank from the origin, rocker from the far ground pin, always the same assembly of the two possible. */
export function fourBarJoints({ crank, coupler, rocker, ground }: Links, degrees: number): { b: Xy; c: Xy } {
  const b: Xy = [crank * Math.cos(degrees * RAD), crank * Math.sin(degrees * RAD)];
  const [dx, dy] = [ground - b[0], -b[1]];
  const span = Math.hypot(dx, dy);
  const along = (coupler * coupler - rocker * rocker + span * span) / (2 * span);
  const height = Math.sqrt(Math.max(0, coupler * coupler - along * along));
  const [ux, uy] = [dx / span, dy / span];
  return { b, c: [b[0] + ux * along - uy * height, b[1] + uy * along + ux * height] };
}

/** The crank turns fully only if it is the shortest link and the Grashof condition holds. */
export function isCrankRocker({ crank, coupler, rocker, ground }: Links): boolean {
  const sorted = [crank, coupler, rocker, ground].sort((a, b) => a - b);
  return crank === sorted[0] && sorted[0] + sorted[3] < sorted[1] + sorted[2];
}

function fourBar(args: Partial<Links>): Assembly {
  const given: Links = { crank: args.crank ?? 1, coupler: args.coupler ?? 3.5, rocker: args.rocker ?? 3, ground: args.ground ?? 3.2 };
  const scale = 4 / given.ground;
  const links: Links = { crank: given.crank * scale, coupler: given.coupler * scale, rocker: given.rocker * scale, ground: 4 };
  const d: Xy = [links.ground, 0];
  const angles = Array.from({ length: 73 }, (_, index) => index * 5);
  const joints = angles.map(angle => fourBarJoints(links, angle));
  const rockerAngles = joints.map(({ c }) => Math.atan2(c[1], c[0] - d[0]) / RAD);
  const swing = Math.max(...rockerAngles) - Math.min(...rockerAngles);
  const period = 5;
  const tracer = ({ b, c }: { b: Xy; c: Xy }): Xy => {
    const [mx, my] = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
    const [vx, vy] = [c[0] - b[0], c[1] - b[1]];
    return [mx - (vy / links.coupler) * 0.9, my + (vx / links.coupler) * 0.9];
  };
  const bar = (id: string, length: number, color: string): LessonPart => ({ id, shape: 'capsule', color, position: [0, 0, 0], radius: 0.16, length: Math.max(length - 0.32, 0.05), material: 'metal' });
  const pin = (id: string, x: number): LessonPart => ({ id, shape: 'cylinder', color: DARK, position: [x, 0, -0.15], rotation: across, radius: 0.24, height: 1.2, material: 'metal' });
  const baseY = -links.crank - 0.8;
  const post = (id: string, x: number): LessonPart => ({ id, shape: 'box', color: SEE_THROUGH, position: [x, baseY / 2, -0.65], size: [0.55, -baseY, 0.3], material: 'matte' });
  const path = joints.filter((_, index) => index % 2 === 0).slice(0, -1).map(tracer).map(([x, y]): Xyz => [round(x), round(y), 0.3]);
  return {
    parts: [
      { id: 'ground', shape: 'box', color: SEE_THROUGH, position: [links.ground / 2, baseY, -0.4], size: [links.ground + 3.2, 0.3, 1.2], material: 'matte' },
      post('post_a', 0),
      post('post_d', links.ground),
      pin('ground_a', 0),
      pin('ground_d', links.ground),
      bar('crank', links.crank, '#4C8BF5'),
      bar('coupler', links.coupler, '#57C26B'),
      bar('rocker', links.rocker, '#F2B134'),
      { id: 'coupler_path', shape: 'tube', color: '#A77BEA', position: [0, 0, 0], path, radius: 0.05, closed: true, material: 'glow' },
      { id: 'coupler_arm', shape: 'capsule', color: '#57C26B', position: [0, 0, 0], radius: 0.1, length: 0.7, material: 'metal' },
      { id: 'tracer', shape: 'sphere', color: '#A77BEA', position: [0, 0, 0.3], radius: 0.17, material: 'glow' },
    ],
    hidden: ['coupler_path'],
    idle: 'run',
    always: [
      moves('crank', period, unwrapped(joints.map(({ b }) => roundPose(barPose([0, 0], b, 0.15)))), true),
      moves('coupler', period, unwrapped(joints.map(({ b, c }) => roundPose(barPose(b, c)))), true),
      moves('rocker', period, unwrapped(joints.map(({ c }) => roundPose(barPose(d, c, -0.15)))), true),
      moves('coupler_arm', period, unwrapped(joints.map(joint => roundPose(barPose([(joint.b[0] + joint.c[0]) / 2, (joint.b[1] + joint.c[1]) / 2], tracer(joint), 0.1)))), true),
      moves('tracer', period, joints.map(joint => roundPose([...tracer(joint), 0.3, 0, 0, 0])), true),
    ],
    stages: {
      crank: { words: ['crank', 'input', 'motor'], steps: [highlights('crank'), labels('crank', 'Crank: turns all the way round', 'below')] },
      rocker: { words: ['rocker', 'output', 'swings', 'oscillates'], steps: [highlights('rocker'), labels('rocker', `Rocker: swings ${Math.round(swing)}° back and forth`)] },
      coupler: { words: ['coupler', 'curve', 'path', 'trace', 'traces'], steps: [shows('coupler_path'), highlights('coupler'), labels('tracer', 'A point on the coupler traces this curve')] },
      ground: { words: ['ground', 'grashof'], steps: [highlights('ground'), labels('ground', 'Fixed link: the frame counts as a bar', 'below')] },
      run: { words: [], steps: [] },
    },
  };
}

const length = z.number().finite().positive().max(1e6);

export const FOUR_BAR: Form<Assembly> = form(
  'four_bar_linkage',
  'optionally crank, coupler, rocker, ground (lengths; crank must be shortest and shortest + longest less than the other two). Stages: crank, rocker, coupler, ground',
  z.strictObject({ crank: length.optional(), coupler: length.optional(), rocker: length.optional(), ground: length.optional() }).refine(
    links => isCrankRocker({ crank: links.crank ?? 1, coupler: links.coupler ?? 3.5, rocker: links.rocker ?? 3, ground: links.ground ?? 3.2 }),
    'these lengths cannot turn fully',
  ),
  {},
  fourBar,
);

// ---- Planetary gearset, with the ring held still.

const MODULE = 0.2;

type Planetary = { sun: number; ring: number; planets: number };
export const planetTeeth = ({ sun, ring }: Planetary) => (ring - sun) / 2;

/** With the ring held, speeds for a sun turning at 1. The planet's is relative to the carrier. */
export function planetarySpeeds({ sun, ring }: Planetary): { carrier: number; planet: number } {
  const carrier = sun / (sun + ring);
  const planetTeethCount = (ring - sun) / 2;
  return { carrier, planet: -((1 - carrier) * sun) / planetTeethCount };
}

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Starting angles, in radians, that interlock the sun and every planet, and then the ring. */
export function planetaryMesh(set: Planetary): { sun: number; planets: number[]; ring: number; carrierAngles: number[] } {
  const planet = planetTeeth(set);
  const sunPitch = TAU / set.sun;
  const planetPitch = TAU / planet;
  const carrierAngles = Array.from({ length: set.planets }, (_, index) => (index * TAU) / set.planets);
  const planets = carrierAngles.map(angle => {
    const sunPhase = angle / sunPitch;
    return wrap(angle + Math.PI - planetPitch * (0.5 - sunPhase));
  });
  const first = (carrierAngles[0] - planets[0]) / planetPitch;
  return { sun: 0, planets, ring: wrap(carrierAngles[0] - (TAU / set.ring) * (first - 0.5)), carrierAngles };
}

function ringOutlines(teeth: number, outer: number): { outline: [number, number][]; hole: [number, number][] } {
  const pitch = TAU / teeth;
  const tip = pitchRadiusOf(teeth, MODULE) - MODULE;
  const root = pitchRadiusOf(teeth, MODULE) + 1.25 * MODULE;
  const at = (radius: number, angle: number): [number, number] => [round(Math.cos(angle) * radius), round(Math.sin(angle) * radius)];
  const hole: [number, number][] = [];
  for (let tooth = 0; tooth < teeth; tooth++) {
    const center = tooth * pitch;
    hole.push(at(root, center - pitch * 0.33), at(tip, center - pitch * 0.15), at(tip, center + pitch * 0.15), at(root, center + pitch * 0.33));
  }
  return { outline: Array.from({ length: 100 }, (_, index) => at(outer, (index / 100) * TAU)), hole };
}

const validPlanetary = ({ sun, ring, planets }: Planetary) => {
  const planet = (ring - sun) / 2;
  return Number.isInteger(planet) && planet >= 8 && Number.isInteger((sun + ring) / planets) && (sun + planet) * Math.sin(Math.PI / planets) > planet + 2;
};

function planetary(args: Partial<Planetary>): Assembly {
  const set: Planetary = { sun: args.sun ?? 18, ring: args.ring ?? 54, planets: args.planets ?? 3 };
  const planet = planetTeeth(set);
  const mesh = planetaryMesh(set);
  const { carrier, planet: planetSpeed } = planetarySpeeds(set);
  const sunSpeed = 1.1;
  const orbit = pitchRadiusOf(set.sun, MODULE) + pitchRadiusOf(planet, MODULE);
  const ringOuter = tipRadius(set.ring, MODULE) + 0.5;
  const { outline, hole } = ringOutlines(set.ring, ringOuter);
  const ratio = 1 + set.ring / set.sun;
  const degrees = (angle: number) => Math.round((angle / RAD) * 100) / 100;
  const planetIds = mesh.carrierAngles.map((_, index) => `planet_${index}`);
  const plate = Array.from({ length: 60 }, (_, index): [number, number] => {
    const angle = (index / 60) * TAU;
    const bulge = 0.75 + 0.25 * Math.cos(angle * set.planets);
    return [round(Math.cos(angle) * (orbit + 0.35) * bulge), round(Math.sin(angle) * (orbit + 0.35) * bulge)];
  });
  return {
    parts: [
      { id: 'ring', shape: 'extrude', color: '#7A8594', position: [0, 0, -0.25], rotation: [0, 0, degrees(mesh.ring)], outline, holes: [hole], depth: 0.5, material: 'metal' },
      { id: 'sun', shape: 'gear', color: '#F2B134', position: [0, 0, 0], rotation: [0, 0, degrees(mesh.sun)], teeth: set.sun, module: MODULE, thickness: 0.5, material: 'metal' },
      { id: 'carrier', shape: 'extrude', color: SEE_THROUGH, position: [0, 0, 0.45], outline: plate, depth: 0.12, material: 'glass' },
      ...mesh.carrierAngles.map((angle, index): LessonPart => ({ id: planetIds[index], shape: 'gear', color: '#4C8BF5', position: [round(Math.cos(angle) * orbit), round(Math.sin(angle) * orbit), -0.45], rotation: [0, 0, degrees(mesh.planets[index])], teeth: planet, module: MODULE, thickness: 0.5, parent: 'carrier', material: 'metal' })),
      { id: 'output', shape: 'cylinder', color: STEEL, position: [0, 0, 0.55], rotation: across, radius: 0.28, height: 1, parent: 'carrier', material: 'metal' },
    ],
    hidden: [],
    idle: 'run',
    always: [
      { op: 'spin', part: 'sun', axis: 'z', speed: sunSpeed },
      { op: 'spin', part: 'carrier', axis: 'z', speed: round(sunSpeed * carrier) },
      ...planetIds.map((part): LessonStep => ({ op: 'spin', part, axis: 'z', speed: round(sunSpeed * planetSpeed) })),
    ],
    stages: {
      sun: { words: ['sun', 'input'], steps: [highlights('sun'), labels('ring', `Sun, in the center: ${set.sun} teeth, the input`)] },
      planets: { words: ['planet', 'planets', 'pinion', 'pinions'], steps: [...planetIds.map(highlights), labels('ring', `${set.planets} planets, ${planet} teeth each`)] },
      ring: { words: ['ring', 'annulus', 'held', 'stationary'], steps: [highlights('ring'), labels('ring', `Ring: ${set.ring} teeth, held still`, 'below')] },
      carrier: { words: ['carrier', 'output'], steps: [highlights('carrier'), labels('ring', `Carrier: the output, ${quantity(ratio)} times slower`)] },
      run: { words: [], steps: [] },
    },
  };
}

const teeth = z.number().int().min(8).max(100);

export const PLANETARY_GEAR: Form<Assembly> = form(
  'planetary_gear',
  'optionally sun, ring (teeth; ring minus sun must be even), planets (2 to 6; sun plus ring must divide by it). Leave them out for a standard 4:1 set. Stages: sun, planets, ring, carrier',
  z.strictObject({ sun: teeth.optional(), ring: z.number().int().min(24).max(100).optional(), planets: z.number().int().min(2).max(6).optional() }).refine(
    set => validPlanetary({ sun: set.sun ?? 18, ring: set.ring ?? 54, planets: set.planets ?? 3 }),
    'these teeth cannot assemble',
  ),
  {},
  planetary,
);

// ---- Cam and follower.

const CAM_BASE = 1.6;
const CAM_LIFT = 1.1;
const CAM_RISE_END = 120;
const CAM_DWELL_END = 180;
const CAM_RETURN_END = 300;

/** How far the follower has been lifted, with the cam turned this far. */
export function camLift(degrees: number): number {
  const angle = ((degrees % 360) + 360) % 360;
  if (angle < CAM_RISE_END) return (CAM_LIFT * (1 - Math.cos((Math.PI * angle) / CAM_RISE_END))) / 2;
  if (angle < CAM_DWELL_END) return CAM_LIFT;
  if (angle < CAM_RETURN_END) return (CAM_LIFT * (1 + Math.cos((Math.PI * (angle - CAM_DWELL_END)) / (CAM_RETURN_END - CAM_DWELL_END)))) / 2;
  return 0;
}

const CAM_RUN_SECONDS = 4;
const CAM_STEP_SECONDS = 5;

function camTurn(from: number, to: number, period: number, loop = false): LessonStep[] {
  const count = Math.max(2, Math.round((to - from) / 5));
  const angles = Array.from({ length: count + 1 }, (_, index) => from + ((to - from) * index) / count);
  return [
    moves('cam', period, angles.map(angle => roundPose([0, 0, 0, 0, 0, -angle])), loop),
    moves('follower', period, angles.map(angle => roundPose([0, CAM_BASE + camLift(angle), 0, 0, 0, 0])), loop),
  ];
}

function cam(): Assembly {
  const outline = Array.from({ length: 120 }, (_, index): [number, number] => {
    const angle = index * 3;
    const radius = CAM_BASE + camLift(angle - 90);
    return [round(Math.cos(angle * RAD) * radius), round(Math.sin(angle * RAD) * radius)];
  });
  const guideY = CAM_BASE + CAM_LIFT + 2.3;
  return {
    parts: [
      { id: 'cam', shape: 'extrude', color: '#F2B134', position: [0, 0, 0], outline, depth: 0.7, holes: [Array.from({ length: 24 }, (_, index): [number, number] => [round(Math.cos((index / 24) * TAU) * 0.3), round(Math.sin((index / 24) * TAU) * 0.3)])], material: 'metal' },
      { id: 'shaft', shape: 'cylinder', color: STEEL, position: [0, 0, 0], rotation: across, radius: 0.28, height: 2.2, material: 'metal' },
      { id: 'follower', shape: 'lathe', color: '#4C8BF5', position: [0, CAM_BASE, 0], profile: [[0, 0], [0.3, 0.35], [0.14, 0.55], [0.14, 4.4], [0, 4.4]], material: 'metal' },
      { id: 'guide_left', shape: 'box', color: DARK, position: [-0.5, guideY, 0], size: [0.6, 0.9, 1], material: 'matte' },
      { id: 'guide_right', shape: 'box', color: DARK, position: [0.5, guideY, 0], size: [0.6, 0.9, 1], material: 'matte' },
    ],
    hidden: [],
    idle: 'run',
    stages: {
      rise: { words: ['rise', 'rises', 'lifts', 'raises', 'up'], steps: [...camTurn(0, CAM_RISE_END, CAM_STEP_SECONDS), highlights('follower'), labels('follower', 'Rise: the lobe lifts the follower')] },
      dwell: { words: ['dwell', 'dwells', 'pause', 'pauses'], steps: [...camTurn(CAM_RISE_END, CAM_DWELL_END, CAM_STEP_SECONDS), highlights('cam'), labels('cam', 'Dwell: constant radius, no movement', 'below')] },
      fall: { words: ['return', 'returns', 'falls', 'drops', 'down'], steps: [...camTurn(CAM_DWELL_END, CAM_RETURN_END, CAM_STEP_SECONDS), highlights('follower'), labels('follower', 'Return: the follower comes back down')] },
      run: { words: [], steps: camTurn(0, 360, CAM_RUN_SECONDS, true) },
    },
  };
}

export const CAM_FOLLOWER: Form<Assembly> = form('cam_follower', 'no fields. Stages: rise, dwell, fall', z.strictObject({}), {}, cam);

// ---- Hydraulic press.

const STROKE = 1.6;
const MAX_PISTON_RADIUS = 2.6;
const SMALL_RADIUS = 0.55;
const PRESS_SECONDS = 5;
const OIL_SLICES = 5;
const PISTON_HALF_HEIGHT = 0.225;
const CYLINDER_HEIGHT = 4;

/** Force in N and area in cm²: pressure in kPa, and the distance one cm of input moves the output. */
export function hydraulics(force: number, smallArea: number, largeArea: number): { pressure: number; output: number; travel: number } {
  return { pressure: (force / smallArea) * 10, output: (force * largeArea) / smallArea, travel: smallArea / largeArea };
}

function press(args: { force?: number; small_area?: number; large_area?: number }): Assembly {
  const force = args.force ?? 100;
  const small = args.small_area ?? 5;
  const large = args.large_area ?? 50;
  const { pressure, output, travel } = hydraulics(force, small, large);
  const bigRadius = Math.min(SMALL_RADIUS * Math.sqrt(large / small), MAX_PISTON_RADIUS);
  const [smallX, bigX] = [-3.2, 1.2 + bigRadius];
  const bottom = -2;
  const topAt = bottom + CYLINDER_HEIGHT;
  const smallTop = topAt - 0.3;
  const bigBottom = topAt - 2.4;
  const count = 49;
  const sway = (index: number) => (1 - Math.cos((index / (count - 1)) * TAU)) / 2;
  const liquid = '#D9A441';
  const pipeTop = bottom;
  /** A column of oil between the bottom of the cylinder and a piston, as that piston moves. */
  const oil = (name: string, x: number, radius: number, pistonFrames: Pose[]) => {
    const tallest = Math.max(...pistonFrames.map(frame => frame[1])) - PISTON_HALF_HEIGHT - pipeTop;
    const thickness = tallest / OIL_SLICES;
    const ids = Array.from({ length: OIL_SLICES }, (_, index) => `${name}_${index}`);
    const sliceAt = (index: number, pistonY: number) => pipeTop + thickness / 2 + ((pistonY - PISTON_HALF_HEIGHT - pipeTop - thickness) * index) / (OIL_SLICES - 1);
    return {
      parts: ids.map((id, index): LessonPart => ({ id, shape: 'cylinder', color: liquid, position: [x, sliceAt(index, pistonFrames[0][1]), 0], radius, height: thickness * 1.02, material: 'matte' })),
      steps: ids.map((id, index) => moves(id, PRESS_SECONDS, pistonFrames.map(frame => roundPose([x, sliceAt(index, frame[1]), 0, 0, 0, 0])), true)),
    };
  };
  const cylinder = (id: string, x: number, radius: number): LessonPart => ({ id, shape: 'cylinder', color: SEE_THROUGH, position: [x, bottom + CYLINDER_HEIGHT / 2, 0], radius, height: CYLINDER_HEIGHT, material: 'glass' });
  const smallFrames = Array.from({ length: count }, (_, index) => roundPose([smallX, smallTop - STROKE * sway(index), 0, 0, 0, 0]));
  const bigFrames = Array.from({ length: count }, (_, index) => roundPose([bigX, bigBottom + STROKE * travel * sway(index), 0, 0, 0, 0]));
  const pipeY = bottom - 0.3;
  const smallOil = oil('small_oil', smallX, SMALL_RADIUS, smallFrames);
  const largeOil = oil('large_oil', bigX, bigRadius, bigFrames);
  const flow: Xyz[] = [[smallX, bottom + 1, 0], [smallX, pipeY, 0], [(smallX + bigX) / 2, pipeY, 0], [bigX, pipeY, 0], [bigX, bottom + 1, 0]];
  return {
    parts: [
      cylinder('small_cylinder', smallX, SMALL_RADIUS + 0.1),
      cylinder('large_cylinder', bigX, bigRadius + 0.1),
      ...smallOil.parts,
      ...largeOil.parts,
      { id: 'pipe', shape: 'tube', color: liquid, position: [0, 0, 0], path: [[smallX, bottom, 0], [smallX, pipeY, 0], [(smallX + bigX) / 2, pipeY, 0], [bigX, pipeY, 0], [bigX, bottom, 0]], radius: 0.3, material: 'matte' },
      { id: 'small_piston', shape: 'cylinder', color: '#4C8BF5', position: [smallX, smallTop, 0], radius: SMALL_RADIUS, height: 0.45, material: 'metal' },
      { id: 'handle', shape: 'cylinder', color: STEEL, position: [0, 1, 0], radius: 0.12, height: 2, parent: 'small_piston', material: 'metal' },
      { id: 'large_piston', shape: 'cylinder', color: '#57C26B', position: [bigX, bigBottom, 0], radius: bigRadius, height: 0.45, material: 'metal' },
      { id: 'load', shape: 'box', color: '#E8665A', position: [0, 1.1, 0], size: [bigRadius * 1.5, 1.7, 1.5], parent: 'large_piston', material: 'matte' },
      { id: 'pressure_flow', shape: 'stream', color: '#FFE08A', position: [0, 0, 0], path: flow, count: 26, size: 0.11, speed: 0.4, material: 'glow' },
    ],
    hidden: ['pressure_flow'],
    idle: 'run',
    always: [moves('small_piston', PRESS_SECONDS, smallFrames, true), moves('large_piston', PRESS_SECONDS, bigFrames, true), ...smallOil.steps, ...largeOil.steps],
    stages: {
      input: { words: ['input', 'push', 'pushes', 'pushing', 'small piston', 'handle'], steps: [highlights('small_piston'), labels('small_piston', `${quantity(force)} N on ${quantity(small)} cm²`)] },
      pressure: { words: ['pressure', 'pascal', 'fluid', 'oil'], steps: [shows('pressure_flow'), highlights('pipe'), labels('pipe', `The same ${quantity(pressure)} kPa everywhere`, 'below')] },
      output: { words: ['output', 'multiplies', 'multiplied', 'lifts', 'large piston', 'load'], steps: [highlights('large_piston'), labels('load', `${quantity(output)} N on ${quantity(large)} cm²`)] },
      travel: { words: ['distance', 'travel', 'travels', 'farther', 'further', 'slower', 'trade'], steps: [highlights('small_piston'), highlights('large_piston'), labels('large_piston', `Moves ${quantity(travel * 100)}% as far`, 'below')] },
      run: { words: [], steps: [] },
    },
  };
}

const area = z.number().finite().positive().max(1e6);

export const HYDRAULIC_PRESS: Form<Assembly> = form(
  'hydraulic_press',
  'optionally force (N), small_area and large_area (cm²). Stages: input, pressure, output, travel',
  z.strictObject({ force: z.number().finite().positive().max(1e9).optional(), small_area: area.optional(), large_area: area.optional() }).refine(item => (item.large_area ?? 50) >= (item.small_area ?? 5), 'the large piston must be the larger one'),
  {},
  press,
);
