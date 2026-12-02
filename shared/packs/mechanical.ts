import { z } from 'zod';
import { chartFrame, dataToBoard, type Point } from '../diagram';
import { AMBER, BLUE, FULL_CHART, GREEN, GREY, LEGEND_CHART, PALETTE, PURPLE, RED, Sheet, TEAL, range } from './kit';
import { form, label, type Form } from './form';

const positive = z.number().finite().positive().max(1e9);
const amount = z.number().finite().min(-1e9).max(1e9);
const NOTE_BACKGROUND = '#0e1218';
const RAD = Math.PI / 180;

const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const superscript = (value: number) => `${value < 0 ? '⁻' : ''}${String(Math.abs(value)).replace(/\d/g, digit => SUPERSCRIPTS[Number(digit)])}`;

/** Three significant figures, which is what these inputs justify. */
export function quantity(value: number, unit = ''): string {
  const size = Math.abs(value);
  const suffix = unit ? ` ${unit}` : '';
  if (size !== 0 && (size >= 1e6 || size < 0.001)) {
    const power = Math.floor(Math.log10(size));
    return `${Number((value / 10 ** power).toPrecision(3))}×10${superscript(power)}${suffix}`;
  }
  return `${Number(value.toPrecision(3)).toLocaleString('en-US', { maximumFractionDigits: 6 })}${suffix}`;
}

// ---- The math. Exported so tests can check it against known answers.

export type Force = { magnitude: number; angle: number };

export function resultant(forces: readonly Force[]): { x: number; y: number; magnitude: number; angle: number } {
  const x0 = forces.reduce((sum, force) => sum + force.magnitude * Math.cos(force.angle * RAD), 0);
  const y0 = forces.reduce((sum, force) => sum + force.magnitude * Math.sin(force.angle * RAD), 0);
  // cos 90° is not exactly 0, so balanced forces leave crumbs like 1e-14 that would print as a force.
  const crumb = 1e-9 * Math.max(0, ...forces.map(force => Math.abs(force.magnitude)));
  const clean = (value: number) => (Math.abs(value) <= crumb ? 0 : value);
  const x = clean(x0);
  const y = clean(y0);
  return { x, y, magnitude: Math.hypot(x, y), angle: Math.atan2(y, x) / RAD };
}

export type BeamLoad = { force: number; at: number };
export type Beam = { support: 'simple' | 'cantilever'; length: number; loads: readonly BeamLoad[]; distributed: number };

/** Forces are positive downward. A cantilever is fixed at x = 0, and a simple beam rests on both ends. */
export function beamReactions({ support, length, loads, distributed }: Beam): { left: number; right: number; wallMoment: number } {
  const total = loads.reduce((sum, load) => sum + load.force, 0) + distributed * length;
  const turning = loads.reduce((sum, load) => sum + load.force * load.at, 0) + (distributed * length * length) / 2;
  if (support === 'cantilever') return { left: total, right: 0, wallMoment: turning };
  const right = turning / length;
  return { left: total - right, right, wallMoment: 0 };
}

export function beamShear(beam: Beam, x: number): number {
  const passed = beam.loads.reduce((sum, load) => (load.at <= x ? sum + load.force : sum), 0);
  return beamReactions(beam).left - passed - beam.distributed * x;
}

export function beamMoment(beam: Beam, x: number): number {
  const { left, wallMoment } = beamReactions(beam);
  const loads = beam.loads.reduce((sum, load) => (load.at < x ? sum + load.force * (x - load.at) : sum), 0);
  return left * x - wallMoment - loads - (beam.distributed * x * x) / 2;
}

export function mohr(sx: number, sy: number, txy: number): { center: number; radius: number; major: number; minor: number; angle: number } {
  const center = (sx + sy) / 2;
  const radius = Math.hypot((sx - sy) / 2, txy);
  return { center, radius, major: center + radius, minor: center - radius, angle: Math.atan2(2 * txy, sx - sy) / RAD / 2 };
}

const OTTO_PRESSURE_RISE = 3;
const BRAYTON_EXPANSION = 2.5;
type Cycle = 'otto' | 'diesel' | 'brayton';
type State = { v: number; p: number };

/** The four corners of an ideal cycle, starting at 1 unit of volume and pressure. */
export function cycleStates(cycle: Cycle, ratio: number, cutoff: number, gamma: number): [State, State, State, State] {
  const first = { v: 1, p: 1 };
  if (cycle === 'brayton') {
    const second = { v: ratio ** (-1 / gamma), p: ratio };
    const third = { v: second.v * BRAYTON_EXPANSION, p: ratio };
    return [first, second, third, { v: third.v * ratio ** (1 / gamma), p: 1 }];
  }
  const second = { v: 1 / ratio, p: ratio ** gamma };
  if (cycle === 'otto') {
    const third = { v: second.v, p: second.p * OTTO_PRESSURE_RISE };
    return [first, second, third, { v: 1, p: third.p * third.v ** gamma }];
  }
  const third = { v: second.v * cutoff, p: second.p };
  return [first, second, third, { v: 1, p: third.p * third.v ** gamma }];
}

export function cycleEfficiency(cycle: Cycle, ratio: number, cutoff: number, gamma: number): number {
  if (cycle === 'otto') return 1 - ratio ** (1 - gamma);
  if (cycle === 'brayton') return 1 - ratio ** ((1 - gamma) / gamma);
  return 1 - (ratio ** (1 - gamma) * (cutoff ** gamma - 1)) / (gamma * (cutoff - 1));
}

const KELVIN = 273.15;
export const carnotEfficiency = (hotC: number, coldC: number) => 1 - (coldC + KELVIN) / (hotC + KELVIN);
export const carnotHeatPumpCop = (hotC: number, coldC: number) => (hotC + KELVIN) / (hotC - coldC);

export function vibration(mass: number, stiffness: number, damping: number): { natural: number; ratio: number; regime: 'under' | 'critical' | 'over' } {
  const natural = Math.sqrt(stiffness / mass);
  const ratio = damping / (2 * Math.sqrt(stiffness * mass));
  return { natural, ratio, regime: Math.abs(ratio - 1) < 1e-9 ? 'critical' : ratio < 1 ? 'under' : 'over' };
}

/** Released from rest at a displacement of 1. */
export function freeResponse(natural: number, ratio: number, t: number): number {
  if (Math.abs(ratio - 1) < 1e-9) return (1 + natural * t) * Math.exp(-natural * t);
  if (ratio < 1) {
    const damped = natural * Math.sqrt(1 - ratio * ratio);
    return Math.exp(-ratio * natural * t) * (Math.cos(damped * t) + ((ratio * natural) / damped) * Math.sin(damped * t));
  }
  const root = Math.sqrt(ratio * ratio - 1);
  const [slow, fast] = [-natural * (ratio - root), -natural * (ratio + root)];
  return (fast * Math.exp(slow * t) - slow * Math.exp(fast * t)) / (fast - slow);
}

export const amplification = (frequencyRatio: number, ratio: number) => 1 / Math.hypot(1 - frequencyRatio * frequencyRatio, 2 * ratio * frequencyRatio);

/** Diameters in any one unit, speed in m/s, pressure in kPa, density in kg/m³. */
export function venturi(d1: number, d2: number, v1: number, p1: number, density: number): { v2: number; p2: number } {
  const v2 = v1 * (d1 / d2) ** 2;
  return { v2, p2: p1 + (density * (v1 * v1 - v2 * v2)) / 2000 };
}

type Section = { shape: 'rectangle' | 'circle' | 'tube' | 'i_beam'; width?: number; height?: number; diameter?: number; wall?: number; flange?: number; web?: number };

export function sectionProperties(section: Section): { area: number; inertia: number; depth: number } {
  const { width: b = 0, height: h = 0, diameter: d = 0, wall: t = 0, flange: f = 0, web: w = 0 } = section;
  if (section.shape === 'rectangle') return { area: b * h, inertia: (b * h ** 3) / 12, depth: h };
  if (section.shape === 'circle') return { area: (Math.PI * d * d) / 4, inertia: (Math.PI * d ** 4) / 64, depth: d };
  if (section.shape === 'tube') {
    const inner = d - 2 * t;
    return { area: (Math.PI * (d * d - inner * inner)) / 4, inertia: (Math.PI * (d ** 4 - inner ** 4)) / 64, depth: d };
  }
  const clear = h - 2 * f;
  return { area: b * h - (b - w) * clear, inertia: (b * h ** 3 - (b - w) * clear ** 3) / 12, depth: h };
}

const STEEL_ENDURANCE_CAP = 700;
const LOW_CYCLES = 1e3;
const ENDURANCE_CYCLES = 1e6;

/** The usual steel estimate: 0.9 of ultimate at a thousand cycles, half of ultimate at a million. */
export function fatigueLife(ultimate: number): { low: number; limit: number; cyclesAt(stress: number): number } {
  const low = 0.9 * ultimate;
  const limit = Math.min(0.5 * ultimate, STEEL_ENDURANCE_CAP);
  const slope = Math.log10(limit / low) / Math.log10(ENDURANCE_CYCLES / LOW_CYCLES);
  return { low, limit, cyclesAt: stress => (stress <= limit ? Infinity : LOW_CYCLES * (stress / low) ** (1 / slope)) };
}

export function wallConduction(layers: readonly { thickness: number; conductivity: number }[], hot: number, cold: number): { flux: number; temperatures: number[] } {
  const resistances = layers.map(layer => layer.thickness / layer.conductivity);
  const flux = (hot - cold) / resistances.reduce((sum, value) => sum + value, 0);
  const temperatures = [hot];
  for (const resistance of resistances) temperatures.push(temperatures[temperatures.length - 1] - flux * resistance);
  return { flux, temperatures };
}

export function fitOf(hole: readonly [number, number], shaft: readonly [number, number]): { tightest: number; loosest: number; kind: 'Clearance' | 'Interference' | 'Transition' } {
  const tightest = hole[0] - shaft[1];
  const loosest = hole[1] - shaft[0];
  return { tightest, loosest, kind: tightest >= 0 ? 'Clearance' : loosest <= 0 ? 'Interference' : 'Transition' };
}

const END_FACTORS = { pinned_pinned: 1, fixed_free: 2, fixed_pinned: 0.7, fixed_fixed: 0.5 } as const;
type Ends = keyof typeof END_FACTORS;

/** Modulus in GPa, second moment in mm⁴, length in m, answer in kN. */
export const eulerLoad = (modulus: number, inertia: number, length: number, ends: Ends) => (Math.PI ** 2 * modulus * inertia * 1e-3 * 1e-3) / (END_FACTORS[ends] * length) ** 2;

const FIXED_PINNED_ROOT = 4.4934;

/** Sideways bow of a buckled column along its height, from 0 at the bottom to 1 at the top. */
export function bucklingShape(ends: Ends, s: number): number {
  if (ends === 'pinned_pinned') return Math.sin(Math.PI * s);
  if (ends === 'fixed_free') return 1 - Math.cos((Math.PI * s) / 2);
  if (ends === 'fixed_fixed') return (1 - Math.cos(2 * Math.PI * s)) / 2;
  const beta = FIXED_PINNED_ROOT;
  const b = -(Math.sin(beta) - beta) / (Math.cos(beta) - 1);
  const raw = (x: number) => Math.sin(beta * x) - beta * x + b * (Math.cos(beta * x) - 1);
  return raw(s) / MAX_FIXED_PINNED(raw);
}

const MAX_FIXED_PINNED = (raw: (x: number) => number) => {
  let largest = 0;
  for (let i = 0; i <= 100; i++) if (Math.abs(raw(i / 100)) > Math.abs(largest)) largest = raw(i / 100);
  return largest;
};

// ---- The forms.

const MATERIALS = {
  mild_steel: { name: 'Mild steel', modulus: 200, yield: 250, ultimate: 460, fracture: 25 },
  aluminum: { name: 'Aluminum 6061-T6', modulus: 69, yield: 276, ultimate: 310, fracture: 12 },
  cast_iron: { name: 'Gray cast iron', modulus: 100, yield: 0, ultimate: 200, fracture: 0.5 },
} as const;

const linspace = (from: number, to: number, steps: number) => Array.from({ length: steps + 1 }, (_, i) => from + ((to - from) * i) / steps);

export const MECHANICAL: Form[] = [
  form(
    'free_body',
    'forces (1 to 8, each text, magnitude, angle in degrees with 0 right and 90 up), optionally object, unit. Ids: body, f0, f1 and so on, net',
    z.strictObject({ forces: z.array(z.strictObject({ text: label, magnitude: positive, angle: amount })).min(1).max(8), object: label.optional(), unit: z.string().min(1).max(8).optional() }),
    { object: 'Crate', forces: [{ text: 'Weight', magnitude: 200, angle: -90 }, { text: 'Normal', magnitude: 170, angle: 90 }, { text: 'Pull', magnitude: 120, angle: 30 }] },
    args => {
      const sheet = new Sheet('fbd');
      const unit = args.unit ?? 'N';
      const [cx, cy] = [58, 47];
      const longest = Math.max(...args.forces.map(force => force.magnitude));
      const scale = 20 / longest;
      const net = resultant(args.forces);
      const balanced = net.magnitude < longest * 1e-6;
      sheet.headline(balanced ? 'The forces balance: no net force' : `Net force: ${quantity(net.magnitude, unit)} at ${Math.round(net.angle)}°`);
      sheet.box(cx, cy, 20, 14, GREY, args.object ?? 'Body', 'body', 'node');
      const away = (angle: number, distance: number): Point => [cx + Math.cos(angle * RAD) * distance, cy - Math.sin(angle * RAD) * distance];
      args.forces.forEach((force, index) => {
        sheet.section(`f${index}`, 'step', () => {
          const end = away(force.angle, 12 + force.magnitude * scale);
          sheet.line(away(force.angle, 12), end, PALETTE[index % PALETTE.length], { arrow: true });
          const [x, y] = away(force.angle, 18 + force.magnitude * scale);
          sheet.text(x, Math.max(10, Math.min(86, y)), `${force.text} ${quantity(force.magnitude, unit)}`);
        }, force.text);
      });
      sheet.section('net', 'step', () => {
        sheet.text(128, 34, `ΣFx = ${quantity(net.x, unit)}`);
        sheet.text(128, 42, `ΣFy = ${quantity(net.y, unit)}`);
        if (!balanced) {
          sheet.line(away(net.angle, 12), away(net.angle, 12 + net.magnitude * scale), AMBER, { arrow: true, dashed: true });
          sheet.text(128, 50, `Net ${quantity(net.magnitude, unit)}`);
        } else sheet.text(128, 50, 'In equilibrium');
      }, 'net force');
      return sheet.result();
    },
  ),
  form(
    'beam',
    'support ("simple" or "cantilever", fixed at the left), length (m), loads (up to 6, each force in kN downward, at in m from the left), optionally distributed (kN/m). Ids: beam, reactions, shear, moment, peak',
    z.strictObject({ support: z.enum(['simple', 'cantilever']), length: positive, loads: z.array(z.strictObject({ force: amount, at: z.number().finite().min(0) })).max(6), distributed: z.number().finite().min(-1e6).max(1e6).optional() })
      .refine(beam => beam.loads.every(load => load.at <= beam.length), 'a load is past the end of the beam')
      .refine(beam => beam.loads.length > 0 || beam.distributed, 'nothing loads the beam'),
    { support: 'simple', length: 10, loads: [{ force: 20, at: 3 }, { force: 10, at: 7 }], distributed: 2 },
    args => {
      const sheet = new Sheet('beam');
      const beam: Beam = { support: args.support, length: args.length, loads: args.loads, distributed: args.distributed ?? 0 };
      const just = args.length * 1e-6;
      const xs = [...linspace(0, args.length, 120), ...args.loads.flatMap(load => [load.at, Math.max(load.at - just, 0), Math.min(load.at + just, args.length)])].sort((a, b) => a - b);
      const shear = xs.map(x => beamShear(beam, x));
      const moment = xs.map(x => beamMoment(beam, x));
      const peakIndex = moment.reduce((best, value, index) => (Math.abs(value) > Math.abs(moment[best]) ? index : best), 0);
      const shearChart = { x: 80, y: 45, width: 150, height: 29 };
      const momentChart = { x: 80, y: 74, width: 150, height: 29 };
      const { left, right } = chartFrame(shearChart);
      const beamX = (x: number) => left + (x / args.length) * (right - left);
      const reactions = beamReactions(beam);
      let shearAxes!: ReturnType<Sheet['axes']>;
      let momentAxes!: ReturnType<Sheet['axes']>;
      sheet.headline(`Largest bending moment ${quantity(Math.abs(moment[peakIndex]), 'kN·m')} at x = ${quantity(xs[peakIndex], 'm')}`);
      sheet.section('beam', 'auxiliary', () => {
        shearAxes = sheet.axes(shearChart, [0, args.length], range(shear), 'Position (m)', 'Shear (kN)', 'beam_shear_axes');
        momentAxes = sheet.axes(momentChart, [0, args.length], range(moment), 'Position (m)', 'Moment (kN·m)', 'beam_moment_axes');
        sheet.box((beamX(0) + beamX(args.length)) / 2, 19, right - left, 2.4, GREY);
        args.loads.forEach(load => {
          sheet.line([beamX(load.at), 10.5], [beamX(load.at), 17.5], RED, { arrow: true });
          sheet.text(beamX(load.at), 9, `${quantity(load.force)} kN`);
        });
        if (beam.distributed) {
          for (let i = 0; i <= 12; i++) sheet.line([beamX((i / 12) * args.length), 13], [beamX((i / 12) * args.length), 17.5], TEAL, { arrow: true });
        }
      });
      sheet.section('reactions', 'step', () => {
        if (args.support === 'simple') {
          sheet.add({ kind: 'polygon', points: [[beamX(0), 20.5], [beamX(0) - 2.5, 24.5], [beamX(0) + 2.5, 24.5]], color: AMBER });
          sheet.add({ kind: 'polygon', points: [[beamX(args.length), 20.5], [beamX(args.length) - 2.5, 24.5], [beamX(args.length) + 2.5, 24.5]], color: AMBER });
          sheet.beside(beamX(0), 26, `${quantity(reactions.left)} kN up`, 'right', 0);
          sheet.beside(beamX(args.length), 26, `${quantity(reactions.right)} kN up`, 'left', 0);
        } else {
          sheet.box(beamX(0) - 1.5, 19, 3, 12, AMBER);
          sheet.beside(beamX(0), 26, `${quantity(reactions.left)} kN and ${quantity(reactions.wallMoment)} kN·m at the wall`, 'right', 0);
        }
      }, 'reactions');
      sheet.plot(shearAxes, xs.map((x, i) => [x, shear[i]]), BLUE, false, 'shear', 'step');
      sheet.plot(momentAxes, xs.map((x, i) => [x, moment[i]]), GREEN, false, 'moment', 'step');
      sheet.section('peak', 'step', () => {
        const spot = dataToBoard(momentAxes, [xs[peakIndex], moment[peakIndex]]);
        sheet.dot(spot[0], spot[1], AMBER);
      }, 'peak moment');
      return sheet.result();
    },
  ),
  form(
    'stress_strain',
    'material ("mild_steel", "aluminum" or "cast_iron"), or instead name, modulus (GPa), yield and ultimate (MPa), fracture (percent strain). Ids: chart, curve, elastic, yield, ultimate, fracture',
    z.union([
      z.strictObject({ material: z.enum(['mild_steel', 'aluminum', 'cast_iron']) }),
      z.strictObject({ name: label, modulus: positive, yield: positive, ultimate: positive, fracture: positive }).refine(item => item.ultimate >= item.yield, 'ultimate is below yield'),
    ]),
    { material: 'mild_steel' },
    args => {
      const sheet = new Sheet('tensile');
      const material = 'material' in args ? MATERIALS[args.material] : args;
      const ductile = material.yield > 0;
      const yieldStrain = (material.yield / (material.modulus * 1e3)) * 100;
      // Necking starts well before fracture, and a little past the elastic range.
      const neck = Math.max(yieldStrain * 1.5, material.fracture * 0.65);
      const fractureStress = ductile ? material.ultimate * 0.82 : material.ultimate;
      const hardening = linspace(0, 1, 40).map((t): [number, number] => [yieldStrain + (neck - yieldStrain) * t, material.yield + (material.ultimate - material.yield) * (1 - (1 - t) ** 2)]);
      const necking = linspace(0, 1, 24).slice(1).map((t): [number, number] => [neck + (material.fracture - neck) * t, material.ultimate - (material.ultimate - fractureStress) * t * t]);
      const brittle = linspace(0, 1, 40).map((t): [number, number] => [material.fracture * t, material.ultimate * (1 - (1 - t) ** 1.4)]);
      const points = ductile ? [[0, 0] as [number, number], ...hardening, ...necking] : brittle;
      sheet.headline(`${material.name}: ${ductile ? `yields at ${quantity(material.yield, 'MPa')}, ` : ''}ultimate strength ${quantity(material.ultimate, 'MPa')}`);
      let axes!: ReturnType<Sheet['axes']>;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(FULL_CHART, [0, material.fracture * 1.08], [0, material.ultimate * 1.18], 'Strain (%)', 'Stress (MPa)');
      });
      sheet.plot(axes, points, BLUE, false, 'curve', 'step');
      const mark = (id: string, strain: number, stress: number, text: string, color: string, side: 'left' | 'right' = 'right', below = false) => sheet.section(id, 'step', () => {
        const [x, y] = dataToBoard(axes, [strain, stress]);
        sheet.dot(x, y, color);
        sheet.beside(x, y + (below ? 4.5 : -3.5), text, side, 3);
      }, text);
      if (ductile) {
        sheet.section('elastic', 'step', () => {
          const [x, y] = dataToBoard(axes, [yieldStrain, material.yield / 2]);
          sheet.beside(x, y, `Elastic: E = ${quantity(material.modulus, 'GPa')}`, 'right', 3);
        }, 'elastic');
        mark('yield', yieldStrain, material.yield, `Yield ${quantity(material.yield, 'MPa')}`, AMBER, 'right', true);
        mark('ultimate', neck, material.ultimate, `Ultimate ${quantity(material.ultimate, 'MPa')}`, GREEN);
      }
      mark('fracture', material.fracture, fractureStress, `Fracture at ${quantity(material.fracture)}% strain`, RED, 'left');
      return sheet.result();
    },
  ),
  form(
    'mohrs_circle',
    'sx, sy, txy (MPa; tension positive). Ids: chart, circle, state, principal, shear',
    z.strictObject({ sx: amount, sy: amount, txy: amount }),
    { sx: 80, sy: -40, txy: 30 },
    args => {
      const sheet = new Sheet('mohr');
      const circle = mohr(args.sx, args.sy, args.txy);
      const frame = chartFrame(LEGEND_CHART);
      // The same scale both ways, or the circle would be an ellipse.
      const halfHeight = Math.max(circle.radius * 1.3, Math.abs(circle.center) * 0.2, 1);
      const halfWidth = (halfHeight * (frame.right - frame.left)) / (frame.bottom - frame.top);
      sheet.headline(`Principal stresses ${quantity(circle.major, 'MPa')} and ${quantity(circle.minor, 'MPa')}, turned ${quantity(circle.angle)}°`);
      let axes!: ReturnType<Sheet['axes']>;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(LEGEND_CHART, [circle.center - halfWidth, circle.center + halfWidth], [-halfHeight, halfHeight], 'Normal stress (MPa)', 'Shear stress (MPa)');
        sheet.guide(axes, [circle.center - halfWidth, 0], [circle.center + halfWidth, 0]);
      });
      sheet.plot(axes, linspace(0, 360, 120).map(angle => [circle.center + circle.radius * Math.cos(angle * RAD), circle.radius * Math.sin(angle * RAD)]), BLUE, false, 'circle', 'step');
      sheet.section('state', 'step', () => {
        const first = dataToBoard(axes, [args.sx, args.txy]);
        const second = dataToBoard(axes, [args.sy, -args.txy]);
        sheet.line(first, second, GREY);
        sheet.dot(first[0], first[1], TEAL);
        sheet.dot(second[0], second[1], TEAL);
        sheet.text(134, 16, `σx = ${quantity(args.sx, 'MPa')}`);
        sheet.text(134, 23, `σy = ${quantity(args.sy, 'MPa')}`);
        sheet.text(134, 30, `τxy = ${quantity(args.txy, 'MPa')}`);
      }, 'stress state');
      sheet.section('principal', 'step', () => {
        for (const stress of [circle.major, circle.minor]) {
          const [x, y] = dataToBoard(axes, [stress, 0]);
          sheet.dot(x, y, GREEN);
        }
        sheet.text(134, 44, `σ1 = ${quantity(circle.major, 'MPa')}`);
        sheet.text(134, 51, `σ2 = ${quantity(circle.minor, 'MPa')}`);
      }, 'principal stresses');
      sheet.section('shear', 'step', () => {
        const [x, y] = dataToBoard(axes, [circle.center, circle.radius]);
        sheet.dot(x, y, RED);
        sheet.text(134, 65, `Max shear ${quantity(circle.radius, 'MPa')}`);
      }, 'maximum shear');
      return sheet.result();
    },
  ),
  form(
    'pv_cycle',
    'cycle ("otto", "diesel" or "brayton"), ratio (compression ratio, or pressure ratio for brayton), optionally cutoff (diesel), gamma. Ids: chart, compression, heat_in, expansion, heat_out, efficiency',
    z.strictObject({ cycle: z.enum(['otto', 'diesel', 'brayton']), ratio: z.number().finite().min(1.5).max(40), cutoff: z.number().finite().min(1.05).max(10).optional(), gamma: z.number().finite().min(1.05).max(1.67).optional() }),
    { cycle: 'otto', ratio: 8 },
    args => {
      const sheet = new Sheet('cycle');
      const gamma = args.gamma ?? 1.4;
      const cutoff = Math.min(args.cutoff ?? 2, args.ratio * 0.6);
      const [a, b, c, d] = cycleStates(args.cycle, args.ratio, cutoff, gamma);
      const efficiency = cycleEfficiency(args.cycle, args.ratio, cutoff, gamma);
      const adiabat = (from: State, to: State) => linspace(0, 1, 40).map((t): [number, number] => {
        const v = from.v + (to.v - from.v) * t;
        return [v, from.p * (from.v / v) ** gamma];
      });
      const straight = (from: State, to: State): [number, number][] => [[from.v, from.p], [to.v, to.p]];
      const name = args.cycle[0].toUpperCase() + args.cycle.slice(1);
      sheet.headline(`Ideal ${name} cycle: efficiency ${quantity(efficiency * 100)}%`, 'efficiency', 'step');
      let axes!: ReturnType<Sheet['axes']>;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(LEGEND_CHART, [0, Math.max(a.v, d.v) * 1.08], [0, Math.max(b.p, c.p) * 1.1], 'Volume (start = 1)', 'Pressure (start = 1)');
        sheet.legend([
          { color: BLUE, text: 'Compression' },
          { color: RED, text: 'Heat added' },
          { color: GREEN, text: 'Expansion' },
          { color: GREY, text: 'Heat rejected' },
        ]);
      });
      sheet.plot(axes, adiabat(a, b), BLUE, false, 'compression', 'step');
      sheet.plot(axes, straight(b, c), RED, false, 'heat_in', 'step');
      sheet.plot(axes, adiabat(c, d), GREEN, false, 'expansion', 'step');
      sheet.plot(axes, straight(d, a), GREY, false, 'heat_out', 'step');
      return sheet.result();
    },
  ),
  form(
    'heat_engine',
    'hot, cold (°C), energy (kJ of heat taken in; or heat delivered, for a heat pump), optionally mode ("engine" or "heat_pump"), efficiency (percent; engine only). Ids: hot, cold, machine, work, limit',
    z.strictObject({ hot: z.number().finite().max(1e5), cold: z.number().finite().min(-273), energy: positive, mode: z.enum(['engine', 'heat_pump']).optional(), efficiency: z.number().finite().positive().max(100).optional() }).refine(item => item.hot > item.cold, 'hot must be hotter than cold'),
    { hot: 500, cold: 25, energy: 100, efficiency: 35 },
    args => {
      const sheet = new Sheet('heat');
      const pump = args.mode === 'heat_pump';
      const carnot = carnotEfficiency(args.hot, args.cold);
      const actual = args.efficiency === undefined ? carnot : args.efficiency / 100;
      const impossible = !pump && actual > carnot;
      sheet.box(80, 17, 56, 10, RED, `Hot: ${quantity(args.hot, '°C')}`, 'hot', 'node');
      sheet.add({ id: 'machine', kind: 'ellipse', x: 80, y: 46, rx: 15, ry: 9, color: GREY, text: pump ? 'Heat pump' : 'Engine' }, 'node');
      sheet.box(80, 76, 56, 10, BLUE, `Cold: ${quantity(args.cold, '°C')}`, 'cold', 'node');
      sheet.box(134, 46, 30, 12, AMBER, 'Work', 'work', 'node');
      if (pump) {
        const cop = carnotHeatPumpCop(args.hot, args.cold);
        const work = args.energy / cop;
        sheet.link('cold', 'machine', `${quantity(args.energy - work, 'kJ')} from outside`);
        sheet.link('work', 'machine', `${quantity(work, 'kJ')} in`);
        sheet.link('machine', 'hot', `${quantity(args.energy, 'kJ')} delivered`);
        sheet.headline(`At best, ${quantity(cop)} units of heat for each unit of work`, 'limit', 'step');
      } else {
        const work = args.energy * actual;
        sheet.link('hot', 'machine', `${quantity(args.energy, 'kJ')} in`);
        sheet.link('machine', 'work', `${quantity(work, 'kJ')}`);
        sheet.link('machine', 'cold', `${quantity(args.energy - work, 'kJ')} rejected`);
        sheet.headline(impossible ? `Impossible: the Carnot limit here is ${quantity(carnot * 100)}%` : `Efficiency ${quantity(actual * 100)}%, Carnot limit ${quantity(carnot * 100)}%`, 'limit', 'step');
      }
      return sheet.result();
    },
  ),
  form(
    'vibration',
    'mass (kg), stiffness (N/m), damping (N·s/m). Ids: chart, response, envelope, summary',
    z.strictObject({ mass: positive, stiffness: positive, damping: z.number().finite().min(0).max(1e9) }),
    { mass: 1, stiffness: 100, damping: 2 },
    args => {
      const sheet = new Sheet('vib');
      const { natural, ratio, regime } = vibration(args.mass, args.stiffness, args.damping);
      const period = (2 * Math.PI) / natural;
      const decay = regime === 'over' ? natural * (ratio - Math.sqrt(ratio * ratio - 1)) : ratio * natural;
      const end = Math.min(decay > 0 ? 5 / decay : Infinity, regime === 'under' ? 10 * period : Infinity);
      const span = Number.isFinite(end) ? end : 10 * period;
      const times = linspace(0, span, 190);
      const names = { under: 'underdamped', critical: 'critically damped', over: 'overdamped' };
      sheet.headline(`${quantity(natural / (2 * Math.PI), 'Hz')} natural frequency, damping ratio ${quantity(ratio)}: ${names[regime]}`, 'summary', 'step');
      let axes!: ReturnType<Sheet['axes']>;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(FULL_CHART, [0, span], regime === 'under' ? [-1.15, 1.15] : [0, 1.15], 'Time (s)', 'Displacement (share of initial)');
        if (regime === 'under') sheet.guide(axes, [0, 0], [span, 0]);
      });
      sheet.plot(axes, times.map(t => [t, freeResponse(natural, ratio, t)]), BLUE, false, 'response', 'step');
      if (regime === 'under' && ratio > 0) {
        sheet.section('envelope', 'step', () => {
          for (const sign of [1, -1]) sheet.add({ kind: 'plot', axes: axes.id, points: times.filter((_, i) => i % 2 === 0).map(t => [t, sign * Math.exp(-ratio * natural * t)]), color: AMBER, smooth: true });
        }, 'decay envelope');
      }
      return sheet.result();
    },
  ),
  form(
    'resonance',
    'damping_ratios (1 to 5 numbers, each 0.01 to 2). Ids: chart, c0, c1 and so on, resonance',
    z.strictObject({ damping_ratios: z.array(z.number().finite().min(0.01).max(2)).min(1).max(5) }),
    { damping_ratios: [0.05, 0.2, 0.7] },
    args => {
      const sheet = new Sheet('res');
      const ceiling = Math.min(25, Math.max(...args.damping_ratios.map(ratio => amplification(1, ratio))) * 1.15);
      const ratios = linspace(0, 3, 180);
      sheet.headline('Vibration is largest when forcing matches the natural frequency');
      let axes!: ReturnType<Sheet['axes']>;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(LEGEND_CHART, [0, 3], [0, Math.max(ceiling, 1.5)], 'Forcing / natural frequency', 'Amplification');
        sheet.legend(args.damping_ratios.map((ratio, index) => ({ color: PALETTE[index], text: `Damping ${quantity(ratio)}` })));
      });
      args.damping_ratios.forEach((ratio, index) => sheet.plot(axes, ratios.map(r => [r, Math.min(amplification(r, ratio), Math.max(ceiling, 1.5))]), PALETTE[index], true, `c${index}`, 'step'));
      sheet.section('resonance', 'step', () => sheet.guide(axes, [1, 0], [1, Math.max(ceiling, 1.5)], AMBER), 'resonance');
      return sheet.result();
    },
  ),
  form(
    'bernoulli',
    'd1, d2 (pipe diameters, any one unit), v1 (m/s), p1 (kPa), optionally density (kg/m³). Ids: pipe, inlet, throat, summary',
    z.strictObject({ d1: positive, d2: positive, v1: positive, p1: amount, density: positive.optional() }),
    { d1: 100, d2: 50, v1: 2, p1: 300 },
    args => {
      const sheet = new Sheet('flow');
      const { v2, p2 } = venturi(args.d1, args.d2, args.v1, args.p1, args.density ?? 1000);
      const largest = Math.max(args.d1, args.d2);
      const halfA = (args.d1 / largest) * 15;
      const halfB = (args.d2 / largest) * 15;
      const y = 47;
      sheet.headline(p2 < -101.3 ? 'This flow would pull the throat below vacuum, so it would cavitate' : `Faster where it narrows: pressure drops ${quantity(args.p1 - p2, 'kPa')}`, 'summary', 'step');
      sheet.add({ id: 'pipe', kind: 'polygon', color: '#2F5FB8', points: [[20, y - halfA], [55, y - halfA], [72, y - halfB], [88, y - halfB], [105, y - halfA], [140, y - halfA], [140, y + halfA], [105, y + halfA], [88, y + halfB], [72, y + halfB], [55, y + halfA], [20, y + halfA]] });
      const section = (id: string, x: number, half: number, v: number, p: number) => sheet.section(id, 'step', () => {
        sheet.line([x - 7, y], [x + 7, y], '#FFFFFF', { arrow: true });
        sheet.line([x, y - half], [x, y + half], AMBER, { dashed: true });
        sheet.text(x, y + half + 5, `${quantity(v, 'm/s')}`);
        sheet.text(x, y + half + 11, `${quantity(p, 'kPa')}`);
      }, id);
      section('inlet', 36, halfA, args.v1, args.p1);
      section('throat', 80, halfB, v2, p2);
      return sheet.result();
    },
  ),
  form(
    'section_properties',
    'shape ("rectangle" with width, height; "circle" with diameter; "tube" with diameter, wall; "i_beam" with width, height, flange, web), all in mm. Ids: section, axis, summary',
    z.strictObject({ shape: z.enum(['rectangle', 'circle', 'tube', 'i_beam']), width: positive.optional(), height: positive.optional(), diameter: positive.optional(), wall: positive.optional(), flange: positive.optional(), web: positive.optional() }).refine(item => {
      if (item.shape === 'rectangle') return item.width && item.height;
      if (item.shape === 'circle') return item.diameter;
      if (item.shape === 'tube') return item.diameter && item.wall && item.wall * 2 < item.diameter;
      return item.width && item.height && item.flange && item.web && item.flange * 2 < item.height && item.web <= item.width;
    }, 'the dimensions do not describe this shape'),
    { shape: 'i_beam', width: 100, height: 200, flange: 12, web: 8 },
    args => {
      const sheet = new Sheet('section');
      const { area, inertia, depth } = sectionProperties(args);
      const [cx, cy] = [55, 50];
      const across = args.shape === 'circle' || args.shape === 'tube' ? args.diameter! : args.width!;
      const scale = Math.min(66 / depth, 76 / across);
      const halfW = (across * scale) / 2;
      const halfH = (depth * scale) / 2;
      sheet.headline(`Bending stiffness comes from I = ${quantity(inertia, 'mm⁴')}`);
      sheet.section('section', 'step', () => {
        if (args.shape === 'rectangle') sheet.box(cx, cy, halfW * 2, halfH * 2, BLUE);
        if (args.shape === 'circle' || args.shape === 'tube') sheet.add({ kind: 'ellipse', x: cx, y: cy, rx: halfW, ry: halfH, color: BLUE });
        if (args.shape === 'tube') {
          const inner = halfW - args.wall! * scale;
          sheet.add({ kind: 'ellipse', x: cx, y: cy, rx: inner, ry: inner, color: NOTE_BACKGROUND });
        }
        if (args.shape === 'i_beam') {
          const f = args.flange! * scale;
          const w = (args.web! * scale) / 2;
          sheet.add({ kind: 'polygon', color: BLUE, points: [[cx - halfW, cy - halfH], [cx + halfW, cy - halfH], [cx + halfW, cy - halfH + f], [cx + w, cy - halfH + f], [cx + w, cy + halfH - f], [cx + halfW, cy + halfH - f], [cx + halfW, cy + halfH], [cx - halfW, cy + halfH], [cx - halfW, cy + halfH - f], [cx - w, cy + halfH - f], [cx - w, cy - halfH + f], [cx - halfW, cy - halfH + f]] });
        }
      }, 'cross-section');
      sheet.section('axis', 'step', () => {
        sheet.line([cx - halfW - 6, cy], [cx + halfW + 6, cy], AMBER, { dashed: true });
        sheet.beside(cx + halfW + 6, cy - 3.5, 'Neutral axis', 'left', 0);
      }, 'neutral axis');
      sheet.section('summary', 'step', () => {
        sheet.text(130, 36, `Area ${quantity(area, 'mm²')}`);
        sheet.text(130, 44, `I = ${quantity(inertia, 'mm⁴')}`);
        sheet.text(130, 52, `S = ${quantity(inertia / (depth / 2), 'mm³')}`);
      }, 'properties');
      return sheet.result();
    },
  ),
  form(
    'fatigue',
    'ultimate (MPa, steel), optionally stress (MPa, the alternating stress in question). Ids: chart, curve, limit, point',
    z.strictObject({ ultimate: positive, stress: positive.optional() }),
    { ultimate: 600, stress: 400 },
    args => {
      const sheet = new Sheet('sn');
      const life = fatigueLife(args.ultimate);
      const logs = linspace(3, 6, 40);
      const curve = logs.map((log): [number, number] => [log, life.low * (life.limit / life.low) ** ((log - 3) / 3)]);
      const cycles = args.stress === undefined ? undefined : life.cyclesAt(args.stress);
      const verdict = args.stress === undefined || cycles === undefined ? `Below ${quantity(life.limit, 'MPa')} steel should last indefinitely`
        : !Number.isFinite(cycles) ? `${quantity(args.stress, 'MPa')} is below the endurance limit: no fatigue failure expected`
        : args.stress > life.low ? `${quantity(args.stress, 'MPa')} is high enough to fail in under 1,000 cycles`
        : `${quantity(args.stress, 'MPa')} lasts about ${quantity(cycles)} cycles`;
      sheet.headline(verdict);
      let axes!: ReturnType<Sheet['axes']>;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(FULL_CHART, [3, 8], [0, life.low * 1.15], 'Cycles to failure (log10)', 'Alternating stress (MPa)');
      });
      sheet.plot(axes, curve, BLUE, false, 'curve', 'step');
      sheet.section('limit', 'step', () => {
        sheet.plot(axes, [[6, life.limit], [8, life.limit]], GREEN);
        const [x, y] = dataToBoard(axes, [7, life.limit]);
        sheet.text(x, y - 3.5, `Endurance limit ${quantity(life.limit, 'MPa')}`);
      }, 'endurance limit');
      if (args.stress !== undefined && cycles !== undefined && args.stress <= life.low) {
        const log = Number.isFinite(cycles) ? Math.log10(cycles) : 7.5;
        sheet.section('point', 'step', () => {
          const [x, y] = dataToBoard(axes, [log, args.stress!]);
          sheet.dot(x, y, AMBER);
        }, 'this stress');
      }
      return sheet.result();
    },
  ),
  form(
    'heat_conduction',
    'hot, cold (°C), layers (1 to 6, each text, thickness in m, conductivity in W/m·K, hot side first). Ids: chart, l0, l1 and so on, profile, flux',
    z.strictObject({ hot: amount, cold: amount, layers: z.array(z.strictObject({ text: label, thickness: positive, conductivity: positive })).min(1).max(6) }).refine(item => item.hot > item.cold, 'hot must be hotter than cold'),
    { hot: 20, cold: -5, layers: [{ text: 'Plaster', thickness: 0.02, conductivity: 0.5 }, { text: 'Insulation', thickness: 0.1, conductivity: 0.04 }, { text: 'Brick', thickness: 0.1, conductivity: 0.7 }] },
    args => {
      const sheet = new Sheet('wall');
      const { flux, temperatures } = wallConduction(args.layers, args.hot, args.cold);
      const edges = args.layers.reduce<number[]>((sum, layer) => [...sum, sum[sum.length - 1] + layer.thickness], [0]);
      const total = edges[edges.length - 1];
      const chart = { x: 80, y: 54, width: 150, height: 64 };
      sheet.headline(`Heat flow ${quantity(flux, 'W/m²')} through the wall`, 'flux', 'step');
      let axes!: ReturnType<Sheet['axes']>;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(chart, [0, total], [args.cold - (args.hot - args.cold) * 0.1, args.hot + (args.hot - args.cold) * 0.1], 'Distance through the wall (m)', 'Temperature (°C)');
      });
      args.layers.forEach((layer, index) => {
        const [from] = dataToBoard(axes, [edges[index], 0]);
        const [to] = dataToBoard(axes, [edges[index + 1], 0]);
        sheet.box((from + to) / 2, 15, Math.max(to - from - 0.6, 1), 8, PALETTE[index % PALETTE.length], layer.text, `l${index}`, 'node');
      });
      sheet.plot(axes, edges.map((edge, index) => [edge, temperatures[index]]), RED, false, 'profile', 'step');
      return sheet.result();
    },
  ),
  form(
    'tolerance_fit',
    'nominal (mm), hole and shaft (each [lowest, highest] deviation in micrometers). Ids: hole, shaft, nominal, fit',
    z.strictObject({ nominal: positive, hole: z.tuple([amount, amount]), shaft: z.tuple([amount, amount]) }).refine(item => item.hole[1] > item.hole[0] && item.shaft[1] > item.shaft[0], 'lowest must be below highest'),
    { nominal: 25, hole: [0, 21], shaft: [-20, -7] },
    args => {
      const sheet = new Sheet('fit');
      const { tightest, loosest, kind } = fitOf(args.hole, args.shaft);
      const all = [...args.hole, ...args.shaft, 0];
      const [low, high] = range(all, false, 0.2);
      const yOf = (value: number) => 78 - ((value - low) / (high - low)) * 58;
      const zone = (id: string, x: number, band: readonly [number, number], color: string, name: string) => sheet.section(id, 'step', () => {
        sheet.box(x, (yOf(band[0]) + yOf(band[1])) / 2, 26, yOf(band[0]) - yOf(band[1]), color);
        sheet.text(x, yOf(band[1]) - 3, `${name} +${quantity(band[1])}`.replace('+-', '-'));
        sheet.text(x, yOf(band[0]) + 3.5, quantity(band[0]));
      }, name);
      sheet.headline(`${kind} fit: ${quantity(tightest, 'µm')} to ${quantity(loosest, 'µm')} of clearance`, 'fit', 'step');
      sheet.section('nominal', 'auxiliary', () => {
        sheet.line([20, yOf(0)], [125, yOf(0)], GREY, { dashed: true });
        sheet.beside(125, yOf(0), `Nominal ${quantity(args.nominal, 'mm')}`, 'right', 2);
      }, 'nominal size');
      zone('hole', 55, args.hole, BLUE, 'Hole');
      zone('shaft', 95, args.shaft, GREEN, 'Shaft');
      return sheet.result();
    },
  ),
  form(
    'column_buckling',
    'modulus (GPa), inertia (mm⁴), length (m), ends ("pinned_pinned", "fixed_free", "fixed_pinned" or "fixed_fixed"). Ids: column, chart, curve, point',
    z.strictObject({ modulus: positive, inertia: positive, length: positive, ends: z.enum(['pinned_pinned', 'fixed_free', 'fixed_pinned', 'fixed_fixed']) }),
    { modulus: 200, inertia: 1e6, length: 2, ends: 'pinned_pinned' },
    args => {
      const sheet = new Sheet('column');
      const load = eulerLoad(args.modulus, args.inertia, args.length, args.ends);
      const chart = { x: 106, y: 49, width: 98, height: 74 };
      const lengths = linspace(args.length * 0.5, args.length * 2, 60);
      const fixedBottom = args.ends !== 'pinned_pinned';
      const fixedTop = args.ends === 'fixed_fixed';
      const pinnedTop = args.ends === 'pinned_pinned' || args.ends === 'fixed_pinned';
      const [cx, top, bottom] = [30, 20, 78];
      sheet.headline(`Euler critical load ${quantity(load, 'kN')}, with effective length factor ${END_FACTORS[args.ends]}`);
      sheet.section('column', 'step', () => {
        sheet.line([cx, top], [cx, bottom], GREY, { dashed: true });
        sheet.add({ kind: 'line', points: linspace(0, 1, 60).map((s): [number, number] => [cx + 11 * bucklingShape(args.ends, s), bottom - (bottom - top) * s]), color: BLUE, smooth: true });
        if (fixedBottom) sheet.box(cx, bottom + 1.5, 20, 3, AMBER);
        else sheet.add({ kind: 'polygon', color: AMBER, points: [[cx, bottom], [cx - 3.5, bottom + 4.5], [cx + 3.5, bottom + 4.5]] });
        if (fixedTop) sheet.box(cx, top - 1.5, 20, 3, AMBER);
        if (pinnedTop) sheet.add({ kind: 'polygon', color: AMBER, points: [[cx, top], [cx - 3.5, top - 4.5], [cx + 3.5, top - 4.5]] });
      }, 'buckled shape');
      let axes!: ReturnType<Sheet['axes']>;
      const loads = lengths.map(length => eulerLoad(args.modulus, args.inertia, length, args.ends));
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(chart, [lengths[0], lengths[lengths.length - 1]], [0, Math.max(...loads) * 1.1], 'Length (m)', 'Critical load (kN)');
      });
      sheet.plot(axes, lengths.map((length, index) => [length, loads[index]]), PURPLE, true, 'curve', 'step');
      sheet.section('point', 'step', () => {
        const [x, y] = dataToBoard(axes, [args.length, load]);
        sheet.dot(x, y, AMBER);
        sheet.beside(x, y - 3.5, quantity(load, 'kN'));
      }, 'this column');
      return sheet.result();
    },
  ),
];
