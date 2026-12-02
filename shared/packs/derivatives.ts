import { z } from 'zod';
import { chartFrame, dataToBoard, type Axes, type Frame, type Point } from '../diagram';
import { AMBER, BLUE, FULL_CHART, GREEN, GREY, LEGEND_CHART, PURPLE, RED, Sheet, TEAL, WHITE, clip, money, percent, range } from './kit';
import { form, label, type Form } from './form';

// Conventions: rates are percents and continuously compounded in the option, forward and parity math
// (Hull, Options, Futures, and Other Derivatives). Bond yields are periodically compounded at the coupon
// frequency. Time is in years.

const positive = z.number().finite().positive().max(1e9);
const price = z.number().finite().min(0).max(1e9);
const ratePct = z.number().finite().min(-20).max(100);
const vol = z.number().finite().min(1).max(300);
const years = z.number().finite().min(0.01).max(30);

// ---- The math. Exported so tests can check it against known answers.

const SQRT_TWO_PI = Math.sqrt(2 * Math.PI);

/** The standard normal cumulative distribution (Hart's double precision rational approximation, as in West, 2005). */
export function normCdf(x: number): number {
  const size = Math.abs(x);
  let tail = 0;
  if (size <= 37) {
    const e = Math.exp((-size * size) / 2);
    if (size < 7.07106781186547) {
      let top = 3.52624965998911e-2 * size + 0.700383064443688;
      top = top * size + 6.37396220353165;
      top = top * size + 33.912866078383;
      top = top * size + 112.079291497871;
      top = top * size + 221.213596169931;
      top = top * size + 220.206867912376;
      let bottom = 8.83883476483184e-2 * size + 1.75566716318264;
      bottom = bottom * size + 16.064177579207;
      bottom = bottom * size + 86.7807322029461;
      bottom = bottom * size + 296.564248779674;
      bottom = bottom * size + 637.333633378831;
      bottom = bottom * size + 793.826512519948;
      bottom = bottom * size + 440.413735824752;
      tail = (e * top) / bottom;
    } else {
      let b = size + 0.65;
      b = size + 4 / b;
      b = size + 3 / b;
      b = size + 2 / b;
      b = size + 1 / b;
      tail = e / b / SQRT_TWO_PI;
    }
  }
  return x > 0 ? 1 - tail : tail;
}

export const normPdf = (x: number) => Math.exp((-x * x) / 2) / SQRT_TWO_PI;

export type OptionType = 'call' | 'put';

function dTerms(spot: number, strike: number, t: number, ratePercent: number, volPercent: number, divPercent: number) {
  const r = ratePercent / 100;
  const q = divPercent / 100;
  const sigma = volPercent / 100;
  const d1 = (Math.log(spot / strike) + (r - q + (sigma * sigma) / 2) * t) / (sigma * Math.sqrt(t));
  return { r, q, sigma, d1, d2: d1 - sigma * Math.sqrt(t) };
}

/** Black-Scholes-Merton value of a European option. Continuous rate and dividend yield, in percent. */
export function blackScholes(spot: number, strike: number, t: number, ratePercent: number, volPercent: number, option: OptionType, divPercent = 0): number {
  const { r, q, d1, d2 } = dTerms(spot, strike, t, ratePercent, volPercent, divPercent);
  const growth = spot * Math.exp(-q * t);
  const discounted = strike * Math.exp(-r * t);
  return option === 'call' ? growth * normCdf(d1) - discounted * normCdf(d2) : discounted * normCdf(-d2) - growth * normCdf(-d1);
}

export interface Greeks {
  delta: number;
  gamma: number;
  /** Per year. Divide by 365 for a day. */
  theta: number;
  /** For a volatility of 1.00 (100 points). Divide by 100 for one percentage point. */
  vega: number;
  rho: number;
}

export function greeks(spot: number, strike: number, t: number, ratePercent: number, volPercent: number, option: OptionType, divPercent = 0): Greeks {
  const { r, q, sigma, d1, d2 } = dTerms(spot, strike, t, ratePercent, volPercent, divPercent);
  const growth = Math.exp(-q * t);
  const discount = Math.exp(-r * t);
  const decay = -(spot * growth * normPdf(d1) * sigma) / (2 * Math.sqrt(t));
  const call = option === 'call';
  return {
    delta: call ? growth * normCdf(d1) : -growth * normCdf(-d1),
    gamma: (growth * normPdf(d1)) / (spot * sigma * Math.sqrt(t)),
    theta: call
      ? decay - r * strike * discount * normCdf(d2) + q * spot * growth * normCdf(d1)
      : decay + r * strike * discount * normCdf(-d2) - q * spot * growth * normCdf(-d1),
    vega: spot * growth * normPdf(d1) * Math.sqrt(t),
    rho: call ? strike * t * discount * normCdf(d2) : -strike * t * discount * normCdf(-d2),
  };
}

export interface BinomialTree {
  price: number;
  u: number;
  d: number;
  /** The risk-neutral probability of an up move. */
  p: number;
  dt: number;
  /** stock[i][j]: after i steps with j up moves. */
  stock: number[][];
  value: number[][];
  /** Where an American option is worth more exercised at once. */
  early: boolean[][];
}

/** Cox-Ross-Rubinstein tree: u = e^(sigma sqrt(dt)), d = 1/u, p = (e^((r-q) dt) - d) / (u - d). */
export function binomialPrice(spot: number, strike: number, t: number, ratePercent: number, volPercent: number, steps: number, option: OptionType, american: boolean, divPercent = 0): BinomialTree {
  const dt = t / steps;
  const u = Math.exp((volPercent / 100) * Math.sqrt(dt));
  const d = 1 / u;
  const growth = Math.exp(((ratePercent - divPercent) / 100) * dt);
  const p = (growth - d) / (u - d);
  const discount = Math.exp((-ratePercent / 100) * dt);
  const payoff = (s: number) => (option === 'call' ? Math.max(s - strike, 0) : Math.max(strike - s, 0));
  const stock = Array.from({ length: steps + 1 }, (_, i) => Array.from({ length: i + 1 }, (_, j) => spot * u ** j * d ** (i - j)));
  const value = stock.map(row => row.map(() => 0));
  const early = stock.map(row => row.map(() => false));
  value[steps] = stock[steps].map(payoff);
  for (let i = steps - 1; i >= 0; i--) {
    for (let j = 0; j <= i; j++) {
      const hold = discount * (p * value[i + 1][j + 1] + (1 - p) * value[i + 1][j]);
      const exercise = payoff(stock[i][j]);
      early[i][j] = american && exercise > hold + 1e-12;
      value[i][j] = american ? Math.max(hold, exercise) : hold;
    }
  }
  return { price: value[0][0], u, d, p, dt, stock, value, early };
}

/** Put-call parity for European options: C + K e^(-rT) against P + S. */
export function parity(call: number, put: number, spot: number, strike: number, ratePercent: number, t: number): { left: number; right: number; pvStrike: number; gap: number } {
  const pvStrike = strike * Math.exp((-ratePercent / 100) * t);
  const left = call + pvStrike;
  const right = put + spot;
  return { left, right, pvStrike, gap: left - right };
}

/** F = S e^((r - q) T): r the cost of financing, q the income (dividends, convenience) in percent. */
export const forwardPrice = (spot: number, ratePercent: number, incomePercent: number, t: number) => spot * Math.exp(((ratePercent - incomePercent) / 100) * t);

/** Value today of a long forward with delivery price K: S e^(-qT) - K e^(-rT). */
export const forwardValue = (spot: number, delivery: number, ratePercent: number, incomePercent: number, t: number) =>
  spot * Math.exp((-incomePercent / 100) * t) - delivery * Math.exp((-ratePercent / 100) * t);

/** The forward on the way to expiry if the spot price stays where it is: it converges to the spot. */
export const forwardAt = (spot: number, ratePercent: number, incomePercent: number, t: number, time: number) => forwardPrice(spot, ratePercent, incomePercent, Math.max(0, t - time));

/** Credit triangle: annual default probability is about spread / (1 - recovery). Spread in basis points, recovery in percent. */
export const impliedDefaultProbability = (spreadBp: number, recoveryPercent: number) => spreadBp / 10000 / (1 - recoveryPercent / 100);

export interface Cash {
  time: number;
  amount: number;
}

/** Coupon bond cash flows, with n = years x frequency periods (rounded). */
export function bondCashFlows(face: number, couponPercent: number, t: number, frequency: number): Cash[] {
  const periods = Math.max(1, Math.round(t * frequency));
  return Array.from({ length: periods }, (_, k) => ({ time: (k + 1) / frequency, amount: (face * couponPercent) / 100 / frequency + (k + 1 === periods ? face : 0) }));
}

/** Bond price at a yield compounded `frequency` times a year. */
export function bondPriceAt(face: number, couponPercent: number, t: number, yieldPercent: number, frequency: number): number {
  const per = 1 + yieldPercent / 100 / frequency;
  return bondCashFlows(face, couponPercent, t, frequency).reduce((sum, flow) => sum + flow.amount / per ** (flow.time * frequency), 0);
}

/** Macaulay duration in years: the present-value weighted average time of the cash flows. */
export function macaulayDuration(face: number, couponPercent: number, t: number, yieldPercent: number, frequency: number): number {
  const per = 1 + yieldPercent / 100 / frequency;
  const flows = bondCashFlows(face, couponPercent, t, frequency);
  const total = flows.reduce((sum, flow) => sum + flow.amount / per ** (flow.time * frequency), 0);
  return flows.reduce((sum, flow) => sum + (flow.time * flow.amount) / per ** (flow.time * frequency), 0) / total;
}

export const modifiedDuration = (face: number, couponPercent: number, t: number, yieldPercent: number, frequency: number) =>
  macaulayDuration(face, couponPercent, t, yieldPercent, frequency) / (1 + yieldPercent / 100 / frequency);

/** Convexity in years squared: the second derivative of price with respect to yield, over the price. */
export function convexity(face: number, couponPercent: number, t: number, yieldPercent: number, frequency: number): number {
  const per = 1 + yieldPercent / 100 / frequency;
  const flows = bondCashFlows(face, couponPercent, t, frequency);
  const total = flows.reduce((sum, flow) => sum + flow.amount / per ** (flow.time * frequency), 0);
  const second = flows.reduce((sum, flow) => {
    const k = flow.time * frequency;
    return sum + (k * (k + 1) * flow.amount) / per ** (k + 2);
  }, 0);
  return second / (frequency * frequency * total);
}

/** Price after a yield change using duration only, and with the convexity term added. */
export const durationEstimate = (basePrice: number, modified: number, shiftPercent: number) => basePrice * (1 - (modified * shiftPercent) / 100);
export const convexityEstimate = (basePrice: number, modified: number, convex: number, shiftPercent: number) =>
  basePrice * (1 - (modified * shiftPercent) / 100 + (convex * (shiftPercent / 100) ** 2) / 2);

export interface StrategyLeg {
  type: 'call' | 'put' | 'stock';
  side: 'long' | 'short';
  /** The strike, or for stock the price paid. */
  strike: number;
  premium: number;
  qty: number;
}

/** Profit at expiry per share of one leg, including its premium. */
export function legProfit(leg: StrategyLeg, at: number): number {
  const sign = leg.side === 'long' ? 1 : -1;
  if (leg.type === 'stock') return sign * leg.qty * (at - leg.strike);
  const payoff = leg.type === 'call' ? Math.max(at - leg.strike, 0) : Math.max(leg.strike - at, 0);
  return sign * leg.qty * (payoff - leg.premium);
}

export const strategyProfit = (legs: readonly StrategyLeg[], at: number) => legs.reduce((sum, leg) => sum + legProfit(leg, at), 0);

const EPSILON = 1e-9;

/** Prices where the combined profit is zero, between low and high. */
export function strategyBreakevens(legs: readonly StrategyLeg[], low: number, high: number): number[] {
  const marks = [...new Set([low, high, ...legs.map(leg => leg.strike).filter(strike => strike > low && strike < high)])].sort((a, b) => a - b);
  const values = marks.map(mark => strategyProfit(legs, mark));
  const roots: number[] = [];
  marks.forEach((mark, i) => {
    if (Math.abs(values[i]) < EPSILON) {
      const flatBefore = i > 0 && Math.abs(values[i - 1]) < EPSILON;
      const flatAfter = i < marks.length - 1 && Math.abs(values[i + 1]) < EPSILON;
      if (!(flatBefore && flatAfter)) roots.push(mark);
    } else if (i > 0 && Math.abs(values[i - 1]) >= EPSILON && values[i - 1] * values[i] < 0) {
      roots.push(marks[i - 1] + ((marks[i] - marks[i - 1]) * values[i - 1]) / (values[i - 1] - values[i]));
    }
  });
  return roots;
}

/** The best and worst profit, with Infinity where it keeps growing with the price. The price cannot go below zero. */
export function strategyExtremes(legs: readonly StrategyLeg[]): { maxProfit: number; maxLoss: number } {
  const top = Math.max(...legs.map(leg => leg.strike)) * 3 + 10;
  const marks = [0, ...legs.map(leg => leg.strike), top];
  const values = marks.map(mark => strategyProfit(legs, mark));
  const tail = strategyProfit(legs, top + 1) - strategyProfit(legs, top);
  return {
    maxProfit: tail > EPSILON ? Infinity : Math.max(...values),
    maxLoss: tail < -EPSILON ? Infinity : -Math.min(...values),
  };
}

export type StrategyName = 'straddle' | 'strangle' | 'bull_call_spread' | 'bear_put_spread' | 'covered_call' | 'protective_put' | 'iron_condor' | 'butterfly';

const leg = (type: StrategyLeg['type'], side: StrategyLeg['side'], strike: number, premium: number, qty = 1): StrategyLeg => ({ type, side, strike, premium, qty });

/** Typical numbers for each named strategy, for a stock at 100. They scale with the spot. */
const PRESETS: Record<StrategyName, StrategyLeg[]> = {
  straddle: [leg('call', 'long', 100, 5), leg('put', 'long', 100, 4)],
  strangle: [leg('put', 'long', 95, 2), leg('call', 'long', 105, 2.5)],
  bull_call_spread: [leg('call', 'long', 100, 6), leg('call', 'short', 110, 2)],
  bear_put_spread: [leg('put', 'long', 100, 5.5), leg('put', 'short', 90, 1.5)],
  covered_call: [leg('stock', 'long', 100, 0), leg('call', 'short', 105, 3)],
  protective_put: [leg('stock', 'long', 100, 0), leg('put', 'long', 95, 2)],
  iron_condor: [leg('put', 'long', 85, 0.5), leg('put', 'short', 90, 1.5), leg('call', 'short', 110, 1.5), leg('call', 'long', 115, 0.5)],
  butterfly: [leg('call', 'long', 90, 11), leg('call', 'short', 100, 5, 2), leg('call', 'long', 110, 1.5)],
};

const STRATEGY_NAMES = Object.keys(PRESETS) as [StrategyName, ...StrategyName[]];
const strategyTitle = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ');

export function presetLegs(name: StrategyName, spot = 100): StrategyLeg[] {
  const scale = spot / 100;
  return PRESETS[name].map(entry => ({ ...entry, strike: entry.strike * scale, premium: entry.premium * scale }));
}

export interface MarginDay {
  price: number;
  gain: number;
  /** The balance at the end of the day, before any deposit. */
  before: number;
  deposit: number;
  after: number;
}

/**
 * Daily settlement of a futures position. The account starts at the initial margin. Each day's gain or loss is
 * added to it. If it falls below maintenance margin, the holder must deposit enough to restore the initial margin.
 */
export function marginAccount(prices: readonly number[], position: 'long' | 'short', contracts: number, size: number, initial: number, maintenance: number): { days: MarginDay[]; total: number; deposits: number } {
  const sign = position === 'long' ? 1 : -1;
  let balance = initial * contracts;
  const days: MarginDay[] = [{ price: prices[0], gain: 0, before: balance, deposit: 0, after: balance }];
  for (let i = 1; i < prices.length; i++) {
    const gain = sign * (prices[i] - prices[i - 1]) * size * contracts;
    const before = balance + gain;
    const deposit = before < maintenance * contracts ? initial * contracts - before : 0;
    balance = before + deposit;
    days.push({ price: prices[i], gain, before, deposit, after: balance });
  }
  return { days, total: days.reduce((sum, day) => sum + day.gain, 0), deposits: days.reduce((sum, day) => sum + day.deposit, 0) };
}

/** What the fixed payer receives from the floating payer in one period (negative: it pays more). Rates in percent. */
export const swapNet = (notional: number, fixedPercent: number, floatingPercent: number, perYear: number) => ((floatingPercent - fixedPercent) / 100) * (notional / perYear);

// ---- Drawing helpers.

const SMALL_CHAR = 1.57;
const sig = (value: number, digits = 3) => String(Number(value.toPrecision(digits)));
const sample = (low: number, high: number, count: number, fn: (x: number) => number): [number, number][] =>
  Array.from({ length: count }, (_, i) => {
    const x = low + ((high - low) * i) / (count - 1);
    return [x, fn(x)];
  });
const tiny = (value: number, digits = 3) => (Math.abs(value) < 0.0005 ? '0' : sig(value, digits));
/** A line of small text allowed to run the width of the board. */
const wide = (sheet: Sheet, y: number, text: string) => sheet.add({ kind: 'text', x: 80, y, color: WHITE, text: clip(text, 120), size: 'small', width: 150 });
const toBoard = (axes: Axes, points: readonly Point[]): Point[] => points.map(point => dataToBoard(axes, point));

function hitsBox(path: readonly Point[], box: { x0: number; x1: number; y0: number; y1: number }): boolean {
  for (let i = 0; i < path.length; i++) {
    const [ax, ay] = path[i];
    const [bx, by] = path[Math.min(i + 1, path.length - 1)];
    for (let step = 0; step < 8; step++) {
      const x = ax + ((bx - ax) * step) / 8;
      const y = ay + ((by - ay) * step) / 8;
      if (x >= box.x0 - 0.6 && x <= box.x1 + 0.6 && y >= box.y0 - 0.9 && y <= box.y1 + 0.9) return true;
    }
  }
  return false;
}

type Place = readonly ['left' | 'right', number];
type Box = { x0: number; x1: number; y0: number; y1: number };
const taken = new WeakMap<Sheet, Box[]>();

/** Puts a label beside a spot on the first of the tried sides that stays clear of the lines, other labels and the chart edge. */
function place(sheet: Sheet, avoid: readonly Point[], at: Point, text: string, frame: Frame, tries: readonly Place[], size: 'small' | 'medium' = 'small', required = true): void {
  const width = text.length * SMALL_CHAR * (size === 'medium' ? 1.3 : 1);
  const used = taken.get(sheet) ?? [];
  taken.set(sheet, used);
  const spots = tries.map(([side, dy]) => {
    const x0 = side === 'right' ? at[0] + 1.5 : at[0] - 1.5 - width;
    return { x0, x1: x0 + width, y0: at[1] + dy - 1.8, y1: at[1] + dy + 1.8, y: at[1] + dy };
  });
  const inside = (box: Box) => box.x0 >= Math.max(1, frame.left - 8) && box.x1 <= 159 && box.y0 >= frame.top - 3 && box.y1 <= frame.bottom + 1;
  const overlaps = (box: Box) => used.some(other => box.x0 < other.x1 + 1 && box.x1 > other.x0 - 1 && box.y0 < other.y1 + 0.5 && box.y1 > other.y0 - 0.5);
  const chosen = spots.find(box => inside(box) && !overlaps(box) && !hitsBox(avoid, box)) ?? spots.find(box => inside(box) && !overlaps(box)) ?? spots.find(inside) ?? spots[0];
  if (!required && (!inside(chosen) || overlaps(chosen))) return;
  used.push(chosen);
  sheet.text((chosen.x0 + chosen.x1) / 2, chosen.y, text, size);
}

/** The parts of a polyline that lie between two heights, as separate straight pieces. */
function clipToRange(points: readonly (readonly [number, number])[], low: number, high: number): [number, number][][] {
  const pieces: [number, number][][] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[i + 1];
    if ((ay < low && by < low) || (ay > high && by > high)) continue;
    const at = (y: number) => (by === ay ? 0 : (y - ay) / (by - ay));
    const from = by === ay ? 0 : Math.max(0, Math.min(at(low), at(high)));
    const to = by === ay ? 1 : Math.min(1, Math.max(at(low), at(high)));
    if (to > from) pieces.push([[ax + (bx - ax) * from, ay + (by - ay) * from], [ax + (bx - ax) * to, ay + (by - ay) * to]]);
  }
  return pieces;
}

const AROUND: readonly Place[] = [['right', -4], ['left', -4], ['right', 4], ['left', 4], ['right', -7], ['left', -7], ['right', 7], ['left', 7]];
const BELOW: readonly Place[] = [['right', 4], ['left', 4], ['right', -4], ['left', -4], ['right', 7], ['left', 7], ['right', -7], ['left', -7]];

// ---- The forms.

const legSchema = z.strictObject({
  type: z.enum(['call', 'put', 'stock']),
  side: z.enum(['long', 'short']).optional(),
  strike: positive.optional(),
  premium: price.optional(),
  qty: z.number().int().min(1).max(100).optional(),
});

const LEG_DIM = '#5B6573';

export const DERIVATIVES: Form[] = [
  form(
    'option_strategy',
    'strategy (straddle, strangle, bull_call_spread, bear_put_spread, covered_call, protective_put, iron_condor, butterfly) or legs (max 4: type call/put/stock, side, strike, premium, qty). Ids: chart, legs, payoff, breakeven, extremes',
    z
      .strictObject({ strategy: z.enum(STRATEGY_NAMES).optional(), legs: z.array(legSchema).min(1).max(4).optional(), spot: positive.optional() })
      .refine(args => args.strategy !== undefined || args.legs !== undefined),
    { strategy: 'iron_condor' },
    args => {
      const sheet = new Sheet('strat');
      const spot = args.spot ?? 100;
      const legs: StrategyLeg[] = args.legs
        ? args.legs.map(entry => {
            const strike = entry.strike ?? spot;
            return {
              type: entry.type,
              side: entry.side ?? 'long',
              strike,
              premium: entry.type === 'stock' ? 0 : entry.premium ?? blackScholes(spot, strike, 0.25, 3, 25, entry.type),
              qty: entry.qty ?? 1,
            };
          })
        : presetLegs(args.strategy!, spot);
      const strikes = legs.map(entry => entry.strike);
      const low0 = Math.min(...strikes);
      const high0 = Math.max(...strikes);
      const pad = Math.max(0.6 * (high0 - low0), 0.25 * high0);
      const xLow = Math.max(0, low0 - pad);
      const xHigh = high0 + pad;
      const marks = [...new Set([xLow, xHigh, ...strikes])].sort((a, b) => a - b);
      const combined = marks.map((x): [number, number] => [x, strategyProfit(legs, x)]);
      const each = legs.map(entry => marks.map((x): [number, number] => [x, legProfit(entry, x)]));
      const yRange = range(combined.map(point => point[1]), true, 0.45);
      const extremes = strategyExtremes(legs);
      const breakevens = strategyBreakevens(legs, xLow, xHigh);
      const name = args.legs ? (legs.length === 1 ? `${legs[0].side === 'long' ? 'Long' : 'Short'} ${legs[0].type}` : 'Option strategy') : strategyTitle(args.strategy!);
      const text = (value: number) => (Number.isFinite(value) ? money(value) : 'unlimited');
      sheet.headline(`${name}: max profit ${text(extremes.maxProfit)}, max loss ${text(extremes.maxLoss)}`);
      let axes!: Axes;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(FULL_CHART, [xLow, xHigh], yRange, 'Stock price at expiry', 'Profit per share');
        sheet.plot(axes, [[xLow, 0], [xHigh, 0]], GREY);
      });
      const shown = each.map(points => clipToRange(points, yRange[0], yRange[1]));
      // Only two legs are drawn separately, dashed and dim; with more the combined line is clearer alone.
      const drawn = legs.length === 2 ? shown : [];
      if (drawn.length) {
        sheet.section('legs', 'step', () => drawn.forEach(pieces => pieces.forEach(piece => sheet.line(dataToBoard(axes, piece[0]), dataToBoard(axes, piece[1]), LEG_DIM, { dashed: true }))), 'legs');
      }
      sheet.plot(axes, combined, GREEN, false, 'payoff', 'step');
      const avoid = [...toBoard(axes, combined), ...drawn.flat().flatMap(piece => toBoard(axes, sample(piece[0][0], piece[1][0], 16, x => piece[0][1] + ((piece[1][1] - piece[0][1]) * (x - piece[0][0])) / (piece[1][0] - piece[0][0] || 1))))];
      const frame = chartFrame(axes);
      if (breakevens.length) {
        sheet.section('breakeven', 'step', () => {
          for (const x of breakevens.slice(0, 4)) {
            const at = dataToBoard(axes, [x, 0]);
            sheet.dot(at[0], at[1], AMBER, 1.5);
            place(sheet, avoid, at, `Breakeven ${money(x)}`, frame, at[1] > (frame.top + frame.bottom) / 2 ? AROUND : BELOW);
          }
        }, 'breakeven');
      }
      const best = (target: number, sign: 1 | -1): number | undefined => {
        if (!Number.isFinite(target)) return undefined;
        const hits = marks.filter(x => Math.abs(sign * strategyProfit(legs, x) - target) < 1e-7);
        if (!hits.length) return undefined;
        // The first stretch of equal values, so a flat top gets one label in its middle.
        let end = 0;
        while (end + 1 < hits.length && marks.indexOf(hits[end + 1]) === marks.indexOf(hits[end]) + 1) end++;
        return (hits[0] + hits[end]) / 2;
      };
      const topX = best(extremes.maxProfit, 1);
      const bottomX = best(extremes.maxLoss, -1);
      if (topX !== undefined || bottomX !== undefined) {
        sheet.section('extremes', 'step', () => {
          if (topX !== undefined) {
            const at = dataToBoard(axes, [topX, extremes.maxProfit]);
            sheet.dot(at[0], at[1], GREEN, 1.5);
            place(sheet, avoid, at, `Max profit ${money(extremes.maxProfit)}`, frame, AROUND);
          }
          if (bottomX !== undefined) {
            const at = dataToBoard(axes, [bottomX, -extremes.maxLoss]);
            sheet.dot(at[0], at[1], RED, 1.5);
            place(sheet, avoid, at, `Max loss ${money(extremes.maxLoss)}`, frame, BELOW);
          }
        }, 'extremes');
      }
      return sheet.result();
    },
  ),
  form(
    'black_scholes',
    'option ("call"/"put"), spot, strike, years, rate (percent), vol (percent). Defaults are Hull\'s S=42, K=40, 0.5y, 10%, 20%. Ids: chart, intrinsic, value, marker',
    z.strictObject({ option: z.enum(['call', 'put']), spot: positive.optional(), strike: positive.optional(), years: years.optional(), rate: ratePct.optional(), vol: vol.optional() }),
    { option: 'call', spot: 42, strike: 40, years: 0.5, rate: 10, vol: 20 },
    args => {
      const sheet = new Sheet('bs');
      const spot = args.spot ?? 42;
      const strike = args.strike ?? 40;
      const t = args.years ?? 0.5;
      const r = args.rate ?? 10;
      const sigma = args.vol ?? 20;
      const value = blackScholes(spot, strike, t, r, sigma, args.option);
      const g = greeks(spot, strike, t, r, sigma, args.option);
      const intrinsic = (s: number) => (args.option === 'call' ? Math.max(s - strike, 0) : Math.max(strike - s, 0));
      const low = Math.max(strike * 0.01, Math.min(strike * 0.5, spot * 0.8));
      const high = Math.max(strike * 1.5, spot * 1.2);
      const curve = sample(low, high, 41, s => blackScholes(s, strike, t, r, sigma, args.option));
      const floor: [number, number][] = [[low, intrinsic(low)], [strike, 0], [high, intrinsic(high)]];
      const kind = args.option === 'call' ? 'Call' : 'Put';
      sheet.headline(`${kind} ${money(value)}: delta ${tiny(g.delta)}, gamma ${tiny(g.gamma)}, theta ${tiny(g.theta / 365)}/day, vega ${tiny(g.vega / 100)}/1%`);
      let axes!: Axes;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(LEGEND_CHART, [low, high], range([...curve.map(point => point[1]), ...floor.map(point => point[1])], true), 'Stock price', `${kind} value`);
      });
      sheet.plot(axes, floor, GREY, false, 'intrinsic', 'step');
      sheet.plot(axes, curve, BLUE, true, 'value', 'step');
      sheet.legend([{ color: BLUE, text: 'Option value' }, { color: GREY, text: 'Intrinsic value' }]);
      const frame = chartFrame(axes);
      sheet.section('marker', 'step', () => {
        const at = dataToBoard(axes, [spot, value]);
        sheet.guide(axes, [spot, axes.yMin], [spot, value], AMBER);
        sheet.dot(at[0], at[1], AMBER, 1.6);
        place(sheet, [...toBoard(axes, curve), ...toBoard(axes, floor)], at, `${money(value)} at spot ${money(spot)}`, frame, args.option === 'call' ? AROUND : [['right', -5], ['left', -5], ['right', 5]]);
      }, 'marker');
      return sheet.result();
    },
  ),
  form(
    'option_greeks',
    'option ("call"/"put"), greek ("delta","gamma","theta","vega" or "all", default all), strike, years, rate, vol (percents). Ids: delta, gamma, theta, vega (or chart, curve, atm for one)',
    z.strictObject({ option: z.enum(['call', 'put']), greek: z.enum(['delta', 'gamma', 'theta', 'vega', 'all']).optional(), strike: positive.optional(), years: years.optional(), rate: ratePct.optional(), vol: vol.optional() }),
    { option: 'call', greek: 'all', strike: 100, years: 0.5, rate: 5, vol: 25 },
    args => {
      const sheet = new Sheet('greek');
      const strike = args.strike ?? 100;
      const t = args.years ?? 0.5;
      const r = args.rate ?? 5;
      const sigma = args.vol ?? 25;
      const choice = args.greek ?? 'all';
      const names = choice === 'all' ? (['delta', 'gamma', 'theta', 'vega'] as const) : ([choice] as const);
      const units = { delta: 'Delta', gamma: 'Gamma', theta: 'Theta ($ per day)', vega: 'Vega ($ per 1% vol)' } as const;
      const measure = (name: (typeof names)[number], s: number) => {
        const g = greeks(s, strike, t, r, sigma, args.option);
        return name === 'theta' ? g.theta / 365 : name === 'vega' ? g.vega / 100 : g[name];
      };
      const kind = args.option === 'call' ? 'Call' : 'Put';
      const multiple = names.length > 1;
      sheet.headline(multiple ? `${kind} greeks against the stock price (strike ${money(strike)})` : `${kind} ${names[0]} against the stock price (strike ${money(strike)})`);
      const boxes = multiple
        ? [{ x: 41, y: 25, width: 78, height: 40 }, { x: 121, y: 25, width: 78, height: 40 }, { x: 41, y: 67, width: 78, height: 40 }, { x: 121, y: 67, width: 78, height: 40 }]
        : [FULL_CHART];
      names.forEach((name, index) => {
        const curve = sample(strike * 0.5, strike * 1.5, 41, s => measure(name, s));
        const atm = measure(name, strike);
        const drawChart = () => {
          const axes = sheet.axes(boxes[index], [strike * 0.5, strike * 1.5], range(curve.map(point => point[1]), true), 'Stock price', multiple ? units[name].split(' (')[0] : units[name], `${name}_axes`);
          sheet.plot(axes, curve, PALETTE_BY[name], true);
          const at = dataToBoard(axes, [strike, atm]);
          sheet.guide(axes, [strike, axes.yMin], [strike, axes.yMax], AMBER);
          sheet.dot(at[0], at[1], AMBER, 1.4);
          place(sheet, toBoard(axes, curve), at, multiple ? `ATM ${sig(atm, 2)}` : `At the money: ${sig(atm, 3)}`, chartFrame(axes), AROUND);
        };
        if (multiple) sheet.section(name, 'step', drawChart, name);
        else {
          sheet.section('chart', 'auxiliary', () => sheet.axes(boxes[0], [strike * 0.5, strike * 1.5], range(curve.map(point => point[1]), true), 'Stock price', units[name], `${name}_axes`));
          const axes = sheet.figures.find(figure => figure.kind === 'axes')!;
          sheet.plot(axes as Axes, curve, PALETTE_BY[name], true, 'curve', 'step');
          sheet.section('atm', 'step', () => {
            const at = dataToBoard(axes as Axes, [strike, atm]);
            sheet.guide(axes as Axes, [strike, (axes as Axes).yMin], [strike, (axes as Axes).yMax], AMBER);
            sheet.dot(at[0], at[1], AMBER, 1.5);
            place(sheet, toBoard(axes as Axes, curve), at, `At the money: ${sig(atm, 3)}`, chartFrame(axes as Axes), AROUND);
          }, 'at the money');
        }
      });
      return sheet.result();
    },
  ),
  form(
    'binomial_tree',
    'option ("call"/"put"), steps (1-4), american (true/false), spot, strike, years, rate, vol (percents). Defaults: 50, 52, 2y, 5%, 30%. Ids: stock, probability, values, exercise',
    z
      .strictObject({
        option: z.enum(['call', 'put']),
        steps: z.number().int().min(1).max(4).optional(),
        american: z.boolean().optional(),
        spot: positive.optional(),
        strike: positive.optional(),
        years: years.optional(),
        rate: z.number().finite().min(0).max(50).optional(),
        vol: z.number().finite().min(5).max(300).optional(),
      })
      .refine(args => {
        const { p } = binomialPrice(args.spot ?? 50, args.strike ?? 52, args.years ?? 2, args.rate ?? 5, args.vol ?? 30, args.steps ?? 2, args.option, false);
        return p > 0 && p < 1;
      }),
    { option: 'put', steps: 2, american: true, spot: 50, strike: 52, years: 2, rate: 5, vol: 30 },
    args => {
      const sheet = new Sheet('tree');
      const steps = args.steps ?? 2;
      const spot = args.spot ?? 50;
      const strike = args.strike ?? 52;
      const t = args.years ?? 2;
      const american = args.american ?? false;
      const tree = binomialPrice(spot, strike, t, args.rate ?? 5, args.vol ?? 30, steps, args.option, american);
      const europe = american ? binomialPrice(spot, strike, t, args.rate ?? 5, args.vol ?? 30, steps, args.option, false).price : tree.price;
      const kind = args.option === 'call' ? 'call' : 'put';
      sheet.headline(american ? `American ${kind} ${money(tree.price)} (European ${money(europe)}), ${steps}-step tree` : `European ${kind} ${money(tree.price)}, ${steps}-step tree`);
      const spacing = Math.min(40, 120 / steps);
      const x0 = 80 - (spacing * steps) / 2;
      const rowGap = Math.min(15, 56 / steps);
      const width = 21;
      const height = 10.5;
      const at = (i: number, j: number): [number, number] => [x0 + i * spacing, 41 + (i / 2 - j) * rowGap];
      const decimals = (value: number) => (Math.abs(value) >= 1e5 ? money(value) : value.toFixed(2));
      sheet.section('stock', 'step', () => {
        for (let i = 0; i < steps; i++) {
          for (let j = 0; j <= i; j++) {
            for (const dj of [0, 1]) {
              const [x, y] = at(i, j);
              const [nx, ny] = at(i + 1, j + dj);
              sheet.line([x + width / 2, y], [nx - width / 2, ny], GREY);
            }
          }
        }
        tree.stock.forEach((row, i) => row.forEach((s, j) => {
          const [x, y] = at(i, j);
          sheet.box(x, y, width, height, BLUE);
          sheet.text(x, y - 2.3, clip(decimals(s), 12));
        }));
      }, 'stock prices');
      sheet.section('probability', 'step', () => {
        wide(sheet, 80, `Up x${sig(tree.u, 4)}, down x${sig(tree.d, 4)}, risk-neutral probability of up ${sig(tree.p, 4)}`);
        wide(sheet, 85.5, `Step ${sig(tree.dt, 3)} yr. Top of each box: stock price. Bottom: option value.`);
      }, 'probability');
      sheet.section('values', 'step', () => {
        tree.value.forEach((row, i) => row.forEach((v, j) => {
          const [x, y] = at(i, j);
          sheet.text(x, y + 2.3, clip(decimals(v), 12), 'small');
        }));
      }, 'option values');
      const earlyNodes = tree.early.flatMap((row, i) => row.flatMap((flag, j) => (flag ? [[i, j] as const] : [])));
      if (american && earlyNodes.length) {
        sheet.section('exercise', 'step', () => {
          for (const [i, j] of earlyNodes) {
            const [x, y] = at(i, j);
            sheet.box(x, y, width + 2, height + 2, AMBER);
          }
          sheet.text(24, 11, 'Amber: exercise early', 'small');
        }, 'early exercise');
      }
      return sheet.result();
    },
  ),
  form(
    'put_call_parity',
    'call, put (prices), spot, strike, and optionally rate (percent, default 5), years (default 1). Ids: call_side, put_side, check',
    z.strictObject({ call: price, put: price, spot: positive, strike: positive, rate: ratePct.optional(), years: years.optional() }),
    { call: 10.45, put: 5.57, spot: 100, strike: 100, rate: 5, years: 1 },
    args => {
      const sheet = new Sheet('parity');
      const result = parity(args.call, args.put, args.spot, args.strike, args.rate ?? 5, args.years ?? 1);
      const holds = Math.abs(result.gap) < 0.005;
      const biggest = Math.max(result.left, result.right);
      const scale = 52 / biggest;
      const baseline = 70;
      sheet.headline(holds ? `Call + PV(strike) = put + stock = ${money(result.left)}: parity holds` : `Parity broken by ${money(Math.abs(result.gap))}: an arbitrage`);
      sheet.line([6, baseline], [154, baseline], GREY);
      const column = (x: number, bottomText: string, bottomValue: number, bottomColor: string, topText: string, topValue: number, topColor: string, id: string, title: string, total: number) =>
        sheet.section(id, 'step', () => {
          const lower = Math.max(0.8, bottomValue * scale);
          const upper = Math.max(0.8, topValue * scale);
          sheet.box(x, baseline - lower / 2, 22, lower, bottomColor);
          sheet.box(x, baseline - lower - upper / 2, 22, upper, topColor);
          const lowerY = baseline - lower / 2;
          sheet.beside(x + 11, lowerY, `${bottomText} ${money(bottomValue)}`);
          sheet.beside(x + 11, Math.min(baseline - lower - upper / 2, lowerY - 4.5), `${topText} ${money(topValue)}`);
          sheet.text(x, baseline - lower - upper - 4, money(total), 'medium');
          sheet.text(x, baseline + 5, title);
        }, title);
      column(36, 'PV of strike', result.pvStrike, TEAL, 'Call', args.call, BLUE, 'call_side', 'Call + bond', result.left);
      column(104, 'Stock', args.spot, PURPLE, 'Put', args.put, GREEN, 'put_side', 'Put + stock', result.right);
      sheet.section('check', 'step', () => {
        if (holds) {
          sheet.text(70, 40, '=', 'large');
          wide(sheet, 84, 'Both are worth the larger of S and K at expiry, so they cost the same today.');
        } else if (result.gap > 0) {
          sheet.text(70, 40, '>', 'large');
          wide(sheet, 82, `Sell the call and borrow ${money(result.pvStrike)}; buy the put and the stock.`);
          wide(sheet, 87, `Profit today ${money(result.gap)}, nothing owed at expiry.`);
        } else {
          sheet.text(70, 40, '<', 'large');
          wide(sheet, 82, `Buy the call and lend ${money(result.pvStrike)}; sell the put and short the stock.`);
          wide(sheet, 87, `Profit today ${money(-result.gap)}, nothing owed at expiry.`);
        }
      }, holds ? 'parity holds' : 'arbitrage');
      return sheet.result();
    },
  ),
  form(
    'futures_margin',
    'prices (daily settlement prices, first is the entry price, 2-12), position ("long"/"short"), contracts, size (units each), initial, maintenance (margin per contract). Ids: charts, prices, balance, calls',
    z
      .strictObject({
        prices: z.array(positive).min(2).max(12),
        position: z.enum(['long', 'short']).optional(),
        contracts: z.number().int().min(1).max(10000).optional(),
        size: positive.optional(),
        initial: positive.optional(),
        maintenance: positive.optional(),
      })
      .refine(args => args.initial === undefined || args.maintenance === undefined || args.maintenance <= args.initial),
    { prices: [1250, 1241, 1238.3, 1236.2, 1229.9, 1230.8, 1225.4, 1228.1], position: 'long', contracts: 2, size: 100, initial: 6000, maintenance: 4500 },
    args => {
      const sheet = new Sheet('margin');
      const position = args.position ?? 'long';
      const contracts = args.contracts ?? 1;
      const size = args.size ?? 100;
      const initial = args.initial ?? Math.min(args.maintenance ?? Infinity, args.prices[0] * size * 0.05);
      const maintenance = args.maintenance ?? initial * 0.75;
      const account = marginAccount(args.prices, position, contracts, size, Math.max(initial, maintenance), maintenance);
      const startMargin = Math.max(initial, maintenance);
      const days = account.days;
      const n = days.length - 1;
      const calls = days.filter(day => day.deposit > 0);
      sheet.headline(`${position === 'long' ? 'Long' : 'Short'} ${contracts} contract${contracts === 1 ? '' : 's'}: ${account.total < 0 ? 'lost' : 'gained'} ${money(Math.abs(account.total))}, ${calls.length ? `${calls.length} margin call${calls.length === 1 ? '' : 's'}` : 'no margin call'}`);
      const upperBox = { x: 80, y: 23, width: 150, height: 34 };
      const lowerBox = { x: 80, y: 68, width: 150, height: 40 };
      const prices = args.prices;
      const [pLow, pHigh] = [Math.min(...prices), Math.max(...prices)];
      const span = pHigh - pLow || pHigh * 0.01;
      let upper!: Axes;
      let lower!: Axes;
      const balances = days.flatMap(day => [day.before, day.after]);
      const bRange = range([...balances, maintenance * contracts], false, 0.2);
      sheet.section('charts', 'auxiliary', () => {
        upper = sheet.axes(upperBox, [0, n], [pLow - span * 0.15, pHigh + span * 0.3], 'Day', 'Price ($)', 'price_axes');
        lower = sheet.axes(lowerBox, [0, n], bRange, 'Day', 'Margin account ($)', 'margin_axes');
      });
      const compact = (value: number) => {
        const size2 = Math.abs(value);
        const text = size2 >= 1e6 ? `${sig(size2 / 1e6, 2)}M` : size2 >= 1e3 ? `${sig(size2 / 1e3, 2)}K` : size2 >= 100 ? String(Math.round(size2)) : sig(size2, 2);
        return `${value < 0 ? '-' : '+'}${text}`;
      };
      const points: [number, number][] = [[0, days[0].after]];
      days.slice(1).forEach((day, i) => {
        points.push([i + 1, day.before]);
        if (day.deposit > 0) points.push([i + 1, day.after]);
      });
      sheet.section('prices', 'step', () => {
        sheet.plot(upper, prices.map((p, i) => [i, p]), BLUE);
        days.forEach((day, i) => {
          const [x, y] = dataToBoard(upper, [i, day.price]);
          sheet.dot(x, y, i === 0 ? WHITE : day.gain >= 0 ? GREEN : RED, 1.2);
          if (i > 0) sheet.text(x, 45, compact(day.gain), 'small');
        });
        sheet.text(7, 45, 'Daily P&L', 'small');
      }, 'prices');
      sheet.section('balance', 'step', () => {
        sheet.guide(lower, [0, maintenance * contracts], [n, maintenance * contracts], AMBER);
        sheet.guide(lower, [0, startMargin * contracts], [n, startMargin * contracts], GREY);
        sheet.plot(lower, points, TEAL);
        const frame = chartFrame(lower);
        const edge = toBoard(lower, points);
        const maintAt = dataToBoard(lower, [n, maintenance * contracts]);
        const startAt = dataToBoard(lower, [n, startMargin * contracts]);
        place(sheet, edge, [maintAt[0] + 1.5, maintAt[1]], `Maintenance ${money(maintenance * contracts)}`, frame, [['left', 3.2], ['left', -3.2]]);
        place(sheet, edge, [startAt[0] + 1.5, startAt[1]], `Initial ${money(startMargin * contracts)}`, frame, [['left', -3.2], ['left', 3.2]]);
      }, 'balance');
      if (calls.length) {
        sheet.section('calls', 'step', () => {
          days.forEach((day, i) => {
            if (day.deposit <= 0) return;
            const [x, y] = dataToBoard(lower, [i, day.before]);
            sheet.dot(x, y, RED, 1.6);
            place(sheet, toBoard(lower, points), [x, y], `${calls.length > 2 ? 'Call' : 'Margin call: deposit'} ${money(day.deposit)}`, chartFrame(lower), [['right', 0], ['left', 0], ['right', 4], ['left', 4], ['right', -4], ['left', -4], ['right', 8], ['left', 8], ['right', -8], ['left', -8]], 'small', false);
          });
        }, 'margin calls');
      }
      return sheet.result();
    },
  ),
  form(
    'interest_rate_swap',
    'fixed (percent, paid by a), notional, years (1-4), per_year (1 or 2), floating (percent per period, optional), a, b (names). Ids: parties, fixed, floating, net',
    z.strictObject({
      fixed: z.number().finite().min(0).max(50),
      notional: positive.optional(),
      years: z.number().int().min(1).max(4).optional(),
      per_year: z.union([z.literal(1), z.literal(2)]).optional(),
      floating: z.array(z.number().finite().min(-5).max(60)).min(1).max(8).optional(),
      a: label.optional(),
      b: label.optional(),
    }),
    { fixed: 5, notional: 100000000, years: 3, per_year: 2, floating: [4.2, 4.8, 5.3, 5.5, 5.6, 5.9], a: 'Intel', b: 'Microsoft' },
    args => {
      const sheet = new Sheet('swap');
      const perYear = args.per_year ?? 1;
      const periods = Math.min(8, (args.years ?? 3) * perYear);
      const notional = args.notional ?? 1000000;
      const rates = Array.from({ length: periods }, (_, i) => args.floating?.[i] ?? args.floating?.[args.floating.length - 1] ?? Math.max(0, args.fixed - 1 + 0.5 * i));
      const a = args.a ?? 'Company A';
      const b = args.b ?? 'Company B';
      sheet.headline(`${clip(a, 14)} pays fixed ${percent(args.fixed)}, ${clip(b, 14)} pays floating, on ${money(notional)}`);
      sheet.section('parties', 'auxiliary', () => {
        sheet.box(38, 15, 44, 7, BLUE, `${a} (fixed)`);
        sheet.box(122, 15, 44, 7, PURPLE, `${b} (floating)`);
        sheet.text(8, 15, 'Period');
      });
      const rowY = (i: number) => 25 + i * Math.min(8, 52 / periods + 0.5);
      const fixedAmount = (notional * args.fixed) / 100 / perYear;
      sheet.section('fixed', 'step', () => {
        rates.forEach((_, i) => sheet.text(38, rowY(i), `${percent(args.fixed)}: ${money(fixedAmount)}`));
      }, 'fixed leg');
      sheet.section('floating', 'step', () => {
        rates.forEach((rate, i) => sheet.text(122, rowY(i), `${percent(rate)}: ${money((notional * rate) / 100 / perYear)}`));
      }, 'floating leg');
      sheet.section('net', 'step', () => {
        rates.forEach((rate, i) => {
          const net = swapNet(notional, args.fixed, rate, perYear);
          const y = rowY(i);
          sheet.text(8, y, String(i + 1));
          if (Math.abs(net) < 0.005) {
            sheet.text(80, y, 'no payment');
          } else if (net > 0) {
            sheet.line([100, y + 1], [62, y + 1], GREEN, { arrow: true });
            sheet.text(81, y - 2, money(net));
          } else {
            sheet.line([62, y + 1], [100, y + 1], RED, { arrow: true });
            sheet.text(81, y - 2, money(-net));
          }
        });
        sheet.text(80, 15, 'Net payment', 'small');
        wide(sheet, 87, `Arrows point to whoever receives the net payment (green: ${clip(a, 12)} receives).`);
      }, 'net payments');
      return sheet.result();
    },
  ),
  form(
    'duration_convexity',
    'coupon (percent), face (default 1000), years (default 10), yield (percent, default coupon), freq (1, 2, 4 or 12, default 2). Ids: chart, price, duration, gap',
    z.strictObject({ coupon: z.number().finite().min(0).max(50), face: positive.optional(), years: z.number().int().min(1).max(30).optional(), yield: z.number().finite().min(0.1).max(40).optional(), freq: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(12)]).optional() }),
    { coupon: 5, face: 1000, years: 10, yield: 5, freq: 2 },
    args => {
      const sheet = new Sheet('dur');
      const face = args.face ?? 1000;
      const t = args.years ?? 10;
      const y0 = args.yield ?? args.coupon;
      const freq = args.freq ?? 2;
      const p0 = bondPriceAt(face, args.coupon, t, y0, freq);
      const mac = macaulayDuration(face, args.coupon, t, y0, freq);
      const mod = modifiedDuration(face, args.coupon, t, y0, freq);
      const conv = convexity(face, args.coupon, t, y0, freq);
      sheet.headline(`Duration ${sig(mac, 3)} yr (modified ${sig(mod, 3)}), convexity ${sig(conv, 3)}`);
      const xLow = Math.max(0.05, y0 - 3);
      const xHigh = y0 + 3;
      const curve = sample(xLow, xHigh, 41, y => bondPriceAt(face, args.coupon, t, y, freq));
      const tangent = (y: number) => p0 + ((-mod * p0) / 100) * (y - y0);
      const [yMin, yMax] = range(curve.map(point => point[1]), false, 0.15);
      // The tangent runs below the curve on the right, so it is cut where it leaves the chart.
      const slope = (-mod * p0) / 100;
      const tangentEnd = slope < 0 ? Math.min(xHigh, y0 + (yMin - p0) / slope) : xHigh;
      const tangentStart = slope < 0 ? xLow : Math.max(xLow, y0 + (yMin - p0) / slope);
      let axes!: Axes;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(LEGEND_CHART, [xLow, xHigh], [yMin, yMax], 'Yield (%)', 'Bond price ($)');
      });
      sheet.plot(axes, curve, BLUE, true, 'price', 'step');
      const frame = chartFrame(axes);
      const here = dataToBoard(axes, [y0, p0]);
      sheet.section('duration', 'step', () => {
        sheet.plot(axes, [[tangentStart, tangent(tangentStart)], [tangentEnd, tangent(tangentEnd)]], AMBER);
        sheet.dot(here[0], here[1], WHITE, 1.5);
        place(sheet, toBoard(axes, curve), here, `${money(p0)} at ${percent(y0)}`, frame, [['right', -5], ['left', -5], ['right', 6], ['left', 6]]);
      }, 'duration line');
      sheet.legend([{ color: BLUE, text: 'Actual price' }, { color: AMBER, text: 'Duration estimate' }]);
      const shock = y0 - xLow >= 2.5 ? -2.5 : 2.5;
      const yShock = y0 + shock;
      const actual = bondPriceAt(face, args.coupon, t, yShock, freq);
      const linear = tangent(yShock);
      if (actual - linear > 0.005 && linear >= yMin) {
        sheet.section('gap', 'step', () => {
          const top = dataToBoard(axes, [yShock, actual]);
          const bottom = dataToBoard(axes, [yShock, linear]);
          sheet.line(bottom, top, RED, { arrow: true });
          sheet.dot(top[0], top[1], BLUE, 1.2);
          sheet.dot(bottom[0], bottom[1], AMBER, 1.2);
          place(sheet, toBoard(axes, curve), [top[0], (top[1] + bottom[1]) / 2], `Convexity gap ${money(actual - linear)}`, frame, shock < 0 ? [['right', 0], ['left', 0]] : [['left', 0], ['right', 0]]);
        }, 'convexity gap');
      }
      return sheet.result();
    },
  ),
  form(
    'credit_spread',
    'spread (basis points at the longest maturity), recovery (percent, default 40), rating (name), or points ([years, treasury %, corporate %], 2-8). Ids: chart, treasury, corporate, spread, default',
    z
      .strictObject({
        spread: z.number().finite().min(1).max(5000).optional(),
        recovery: z.number().finite().min(0).max(95).optional(),
        rating: label.optional(),
        points: z.array(z.tuple([z.number().finite().positive().max(100), z.number().finite().min(-20).max(100), z.number().finite().min(-20).max(100)])).min(2).max(8).optional(),
      })
      .refine(args => args.spread !== undefined || args.points !== undefined),
    { spread: 150, recovery: 40, rating: 'BBB' },
    args => {
      const sheet = new Sheet('credit');
      const base: [number, number][] = [[1, 4], [2, 4.1], [3, 4.2], [5, 4.3], [7, 4.4], [10, 4.5], [20, 4.8], [30, 4.7]];
      const longest = base[base.length - 1][0];
      // Without points, the spread widens with maturity, from 40% of the given figure at the start to all of it at the end.
      const points = args.points
        ? [...args.points].sort((a, b) => a[0] - b[0])
        : base.map(([years2, yield2]): [number, number, number] => [years2, yield2, yield2 + ((args.spread ?? 100) / 100) * (0.4 + (0.6 * years2) / longest)]);
      const last = points[points.length - 1];
      const spreadBp = (last[2] - last[1]) * 100;
      const recovery = args.recovery ?? 40;
      const hazard = impliedDefaultProbability(Math.max(0, spreadBp), recovery) * 100;
      sheet.headline(`${args.rating ? `${clip(args.rating, 20)} spread` : 'Spread'} ${sig(spreadBp, 3)} bp: default risk ${hazard >= 100 ? 'is extreme' : `about ${sig(hazard, 2)}% a year`}`);
      const yields = points.flatMap(point => [point[1], point[2]]);
      let axes!: Axes;
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes({ x: 62, y: 43, width: 118, height: 74 }, [0, last[0] * 1.04], range(yields, false, 0.25), 'Years to maturity', 'Yield (%)');
      });
      const treasury = points.map(point => [point[0], point[1]] as [number, number]);
      const corporate = points.map(point => [point[0], point[2]] as [number, number]);
      sheet.plot(axes, treasury, BLUE, false, 'treasury', 'step');
      sheet.plot(axes, corporate, RED, false, 'corporate', 'step');
      sheet.legend([{ color: BLUE, text: 'Treasury' }, { color: RED, text: 'Corporate' }]);
      const frame = chartFrame(axes);
      sheet.section('spread', 'step', () => {
        const upper = toBoard(axes, corporate);
        const lower = toBoard(axes, treasury).reverse();
        sheet.add({ kind: 'polygon', color: '#7A5C22', points: [...upper, ...lower].map(([x, y]) => [x, y] as [number, number]) });
        sheet.plot(axes, treasury, BLUE);
        sheet.plot(axes, corporate, RED);
        const end = dataToBoard(axes, [last[0], (last[1] + last[2]) / 2]);
        place(sheet, [...upper, ...lower], [end[0] - 2, end[1]], `Spread ${sig(spreadBp, 3)} bp`, frame, [['left', -7], ['left', 7], ['left', -10]]);
      }, 'spread');
      sheet.section('default', 'step', () => {
        wide(sheet, 84, `Default risk = spread / (1 - recovery) = ${sig(spreadBp, 3)} bp / ${sig(100 - recovery, 3)}%`);
        wide(sheet, 88.3, hazard >= 100 ? 'Default is close to certain (the approximation breaks down)' : `About ${sig(hazard, 2)}% a year`);
      }, 'default risk');
      return sheet.result();
    },
  ),
  form(
    'forward_price',
    'spot, rate (percent), years, and optionally income (yield percent, default 0) and delivery (price agreed, default fair forward). F = S e^((r-q)T). Ids: spot, forward, payoff',
    z
      .strictObject({ spot: positive, rate: ratePct.optional(), years: years.optional(), income: z.number().finite().min(-20).max(100).optional(), delivery: positive.optional() })
      .refine(args => forwardPrice(args.spot, args.rate ?? 5, args.income ?? 0, args.years ?? 1) <= 1e11 && (args.delivery ?? 0) <= 1e11 && Math.abs(((args.rate ?? 5) - (args.income ?? 0)) * (args.years ?? 1)) <= 1000),
    { spot: 40, rate: 5, years: 0.25, income: 0 },
    args => {
      const sheet = new Sheet('fwd');
      const r = args.rate ?? 5;
      const q = args.income ?? 0;
      const t = args.years ?? 1;
      const forward = forwardPrice(args.spot, r, q, t);
      const delivery = args.delivery ?? forward;
      sheet.headline(`Forward price ${money(forward)} = ${money(args.spot)} x e^((${sig(r, 3)}% - ${sig(q, 3)}%) x ${sig(t, 3)} yr)`);
      const left = { x: 40, y: 47, width: 76, height: 82 };
      const right = { x: 120, y: 47, width: 76, height: 82 };
      const path = sample(0, t, 21, time => forwardAt(args.spot, r, q, t, time));
      const flat: [number, number][] = [[0, args.spot], [t, args.spot]];
      const lo = Math.min(args.spot, forward);
      const hi = Math.max(args.spot, forward);
      const gap = hi - lo || hi * 0.02;
      const lowK = delivery * 0.7;
      const highK = delivery * 1.3;
      const payoffLine: [number, number][] = [[lowK, lowK - delivery], [highK, highK - delivery]];
      let a!: Axes;
      let b!: Axes;
      sheet.section('charts', 'auxiliary', () => {
        a = sheet.axes(left, [0, t], [lo - gap * 1.5, hi + gap * 1.5], 'Years from today', 'Price ($)', 'time_axes');
        b = sheet.axes(right, [lowK, highK], range([payoffLine[0][1], payoffLine[1][1]], true), 'Spot price at expiry', 'Long forward profit', 'payoff_axes');
        sheet.plot(b, [[lowK, 0], [highK, 0]], WHITE);
      });
      sheet.section('spot', 'step', () => {
        sheet.plot(a, flat, GREY);
        const at = dataToBoard(a, [0, args.spot]);
        sheet.text(at[0] + 22, at[1] + (forward >= args.spot ? 3.5 : -3.5), `Spot ${money(args.spot)}`, 'small');
      }, 'spot');
      sheet.section('forward', 'step', () => {
        sheet.plot(a, path, BLUE);
        const at = dataToBoard(a, [0, forward]);
        sheet.dot(at[0], at[1], BLUE, 1.4);
        sheet.text(at[0] + 22, at[1] + (forward >= args.spot ? -3.5 : 3.5), `Forward ${money(forward)}`, 'small');
        const end = dataToBoard(a, [t, args.spot]);
        sheet.dot(end[0], end[1], AMBER, 1.4);
        place(sheet, [...toBoard(a, path), ...toBoard(a, flat)], end, 'Meets spot at expiry', chartFrame(a), forward >= args.spot ? [['left', 8], ['left', -8]] : [['left', -8], ['left', 8]]);
      }, 'forward');
      sheet.section('payoff', 'step', () => {
        sheet.plot(b, payoffLine, GREEN);
        sheet.guide(b, [delivery, b.yMin], [delivery, b.yMax], AMBER);
        const at = dataToBoard(b, [delivery, 0]);
        sheet.dot(at[0], at[1], AMBER, 1.4);
        const frame = chartFrame(b);
        sheet.text(at[0] + 2 + 10, frame.top + 3, `Delivery price ${money(delivery)}`, 'small');
        if (args.delivery !== undefined) sheet.text((frame.left + frame.right) / 2, frame.bottom - 3, `Worth ${money(forwardValue(args.spot, delivery, r, q, t))} today`, 'small');
      }, 'payoff');
      return sheet.result();
    },
  ),
];

const PALETTE_BY = { delta: BLUE, gamma: GREEN, theta: RED, vega: PURPLE } as const;
