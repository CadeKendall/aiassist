import { z } from 'zod';
import { dataToBoard, type Axes, type Point } from '../diagram';
import { AMBER, BLUE, FULL_CHART, GREEN, GREY, LEGEND_CHART, PALETTE, PURPLE, RED, Sheet, TEAL, WHITE, clip, money, percent, range } from './kit';
import { form, label, type Form } from './form';

const positive = z.number().finite().positive().max(1e11);
const nonNegative = z.number().finite().min(0).max(1e11);
const price = z.number().finite().positive().max(1e6);
/** Every field is optional, so ask for at least one: arguments that were all unknown (and so dropped) draw nothing. */
const some = (args: object) => Object.keys(args).length > 0;
const pct = (max: number, min = 0) => z.number().finite().min(min).max(max);
const PLOT_LIMIT = 9e11;

// ---- The math. Exported so tests can check it against known answers.

/** Part of the line y = slope * x + start inside a box, so lines can be cut at a chart's edge. */
export function clipLine(slope: number, start: number, xLow: number, xHigh: number, yLow: number, yHigh: number): [Point, Point] | undefined {
  let low = xLow;
  let high = xHigh;
  if (slope === 0) {
    if (start < yLow || start > yHigh) return undefined;
  } else {
    const a = (yLow - start) / slope;
    const b = (yHigh - start) / slope;
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
  }
  return high - low < 1e-9 ? undefined : [[low, slope * low + start], [high, slope * high + start]];
}

export const POTENTIAL = 100;

/**
 * Stylised AD-AS in index points with potential output 100 and price level 100.
 * AD: P = 200 + demand - Y. Short-run AS: P = supply + Y (supply > 0 means costs rose). Long-run AS: Y = 100.
 * The gap is real GDP minus potential: positive is inflationary, negative recessionary.
 */
export function adEquilibrium(demand: number, supply: number): { output: number; price: number; gap: number } {
  const output = (200 + demand - supply) / 2;
  return { output, price: output + supply, gap: output - POTENTIAL };
}

/** Point (arc-free) price elasticity of a straight-line demand curve Q = maxQuantity * (1 - P / maxPrice): E = P / (maxPrice - P). */
export function elasticityAt(price: number, maxPrice: number): number {
  return price >= maxPrice ? Infinity : price / (maxPrice - price);
}
export const demandQuantity = (price: number, maxPrice: number, maxQuantity: number) => maxQuantity * Math.max(0, 1 - price / maxPrice);
export const revenueAt = (price: number, maxPrice: number, maxQuantity: number) => price * demandQuantity(price, maxPrice, maxQuantity);

/** Midpoint (arc) elasticity between two price-quantity points, with percent changes taken over the average. */
export function arcElasticity(p1: number, q1: number, p2: number, q2: number): { pricePercent: number; quantityPercent: number; elasticity: number } {
  const pricePercent = ((p2 - p1) / ((p1 + p2) / 2)) * 100;
  const quantityPercent = ((q2 - q1) / ((q1 + q2) / 2)) * 100;
  return { pricePercent, quantityPercent, elasticity: pricePercent === 0 ? 0 : Math.abs(quantityPercent / pricePercent) };
}

/** Total deposits the banking system can support from one deposit: deposit / reserve ratio. */
export const moneyCreated = (deposit: number, reservePercent: number) => (reservePercent <= 0 ? Infinity : (deposit * 100) / reservePercent);

/** Each lending round: the deposit, the part kept as reserve, the part lent (which becomes the next deposit), and the running total of deposits. */
export function moneyRounds(deposit: number, reservePercent: number, rounds: number): { deposit: number; reserve: number; loan: number; total: number }[] {
  const ratio = reservePercent / 100;
  let current = deposit;
  let total = 0;
  return Array.from({ length: rounds }, () => {
    const reserve = current * ratio;
    total += current;
    const round = { deposit: current, reserve, loan: current - reserve, total };
    current -= reserve;
    return round;
  });
}

export const gdpTotal = (c: number, i: number, g: number, x: number, m: number) => c + i + g + (x - m);

export type Bracket = readonly [threshold: number, ratePercent: number];

/** Brackets sorted, with the first starting at zero and repeated thresholds dropped (the later rate wins). */
export function cleanBrackets(brackets: readonly Bracket[]): Bracket[] {
  const sorted = [...brackets].sort((a, b) => a[0] - b[0]);
  const unique = sorted.filter((bracket, index) => index === sorted.length - 1 || sorted[index + 1][0] !== bracket[0]);
  return unique.map((bracket, index) => (index === 0 ? [0, bracket[1]] : bracket));
}

/** Progressive tax: each rate applies only to the slice of income inside its bracket. */
export function taxOwed(brackets: readonly Bracket[], income: number): { total: number; slices: { from: number; to: number; rate: number; taxed: number; tax: number }[]; marginal: number; effective: number } {
  const clean = cleanBrackets(brackets);
  const slices = clean.map(([from, rate], index) => {
    const to = index + 1 < clean.length ? clean[index + 1][0] : Infinity;
    const taxed = Math.max(0, Math.min(income, to) - from);
    return { from, to, rate, taxed, tax: (taxed * rate) / 100 };
  });
  const total = slices.reduce((sum, slice) => sum + slice.tax, 0);
  const top = slices.filter(slice => income > slice.from).at(-1) ?? slices[0];
  return { total, slices, marginal: top.rate, effective: income > 0 ? (total / income) * 100 : 0 };
}

export interface PayRule {
  /** Minimum payment as a percent of the balance, used with floor, unless fixed is given. */
  percent?: number;
  floor?: number;
  /** Add the month's interest to the percent, as many cards do ("interest plus 1%"). */
  plusInterest?: boolean;
  fixed?: number;
}

/**
 * Monthly debt payoff. Interest each month is balance * APR / 12 and the payment comes after it.
 * A minimum payment is max(floor, percent of the balance); the last payment is cut to what is owed.
 * paidOff is false if the balance is not cleared within maxMonths (for example when the payment does not cover the interest).
 */
export function payoffSchedule(balance: number, aprPercent: number, rule: PayRule, maxMonths = 600): { balances: number[]; months: number; interest: number; paid: number; paidOff: boolean; firstPayment: number } {
  const monthly = aprPercent / 1200;
  const payment = (owed: number) => rule.fixed ?? Math.max(rule.floor ?? 0, (owed * (rule.percent ?? 0)) / 100 + (rule.plusInterest ? owed * monthly : 0));
  const balances = [balance];
  let owed = balance;
  let interest = 0;
  let paid = 0;
  let months = 0;
  while (owed > 0.005 && months < maxMonths) {
    const charge = owed * monthly;
    const pay = Math.min(payment(owed), owed + charge);
    interest += charge;
    paid += pay;
    owed = owed + charge - pay;
    months++;
    balances.push(owed > 0.005 ? owed : 0);
  }
  return { balances, months, interest, paid, paidOff: owed <= 0.005, firstPayment: Math.min(payment(balance), balance * (1 + monthly)) };
}

export interface Retirement {
  age: number;
  retire: number;
  end: number;
  savings: number;
  contribution: number;
  returnPercent: number;
  withdrawal: number;
  inflationPercent: number;
}

/**
 * Yearly path, ages in whole years. Money earns the return, then the year's contribution is added (saving)
 * or the year's withdrawal is taken (retired), both at year end. The first withdrawal is the stated amount and
 * it grows with inflation after that. runOut is the age the money ends, split inside the final year.
 */
export function retirementPath(plan: Retirement): { points: Point[]; peak: number; peakAge: number; runOut?: number } {
  const growth = 1 + plan.returnPercent / 100;
  let balance = plan.savings;
  const points: Point[] = [[plan.age, balance]];
  let peak = balance;
  let peakAge = plan.age;
  for (let age = plan.age; age < plan.end; age++) {
    const grown = balance * growth;
    if (age < plan.retire) {
      balance = grown + plan.contribution;
    } else {
      const taken = plan.withdrawal * (1 + plan.inflationPercent / 100) ** (age - plan.retire);
      if (taken > 0 && grown <= taken) {
        const runOut = age + grown / taken;
        points.push([runOut, 0]);
        return { points, peak, peakAge, runOut };
      }
      balance = grown - taken;
    }
    points.push([age + 1, balance]);
    if (balance > peak) {
      peak = balance;
      peakAge = age + 1;
    }
  }
  return { points, peak, peakAge };
}

/** Today's buying power of an amount after years of inflation (annual compounding). */
export const realValue = (amount: number, inflationPercent: number, years: number) => amount / (1 + inflationPercent / 100) ** years;
export const basketPrice = (basket: number, inflationPercent: number, years: number) => basket * (1 + inflationPercent / 100) ** years;
export const ruleOf70 = (percentPerYear: number) => 70 / percentPerYear;
export const doublingTime = (percentPerYear: number) => Math.log(2) / Math.log(1 + percentPerYear / 100);

/** Short-run Phillips curve: inflation = expected + slope * (natural - unemployment). */
export const phillips = (unemployment: number, natural: number, expected: number, slope: number) => expected + slope * (natural - unemployment);

/** Units of foreign currency per unit of home currency, before and after, and what a home buyer and a foreign buyer pay. */
export function exchangeEffects(before: number, after: number, importPrice: number, exportPrice: number) {
  return {
    change: (after / before - 1) * 100,
    importBefore: importPrice / before,
    importAfter: importPrice / after,
    exportBefore: exportPrice * before,
    exportAfter: exportPrice * after,
  };
}

/** Straight-line trend through equally spaced values, by least squares. */
export function trendFit(values: readonly number[]): { slope: number; start: number } {
  const n = values.length;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((sum, value) => sum + value, 0) / n;
  let top = 0;
  let bottom = 0;
  values.forEach((value, index) => {
    top += (index - meanX) * (value - meanY);
    bottom += (index - meanX) ** 2;
  });
  const slope = bottom === 0 ? 0 : top / bottom;
  return { slope, start: meanY - slope * meanX };
}

/** Indices that are higher (peak) or lower (trough) than both neighbours. */
export function turningPoints(values: readonly number[]): { index: number; kind: 'peak' | 'trough' }[] {
  const found: { index: number; kind: 'peak' | 'trough' }[] = [];
  for (let index = 1; index < values.length - 1; index++) {
    if (values[index] > values[index - 1] && values[index] >= values[index + 1] && values[index] > values[index + 1]) found.push({ index, kind: 'peak' });
    else if (values[index] < values[index - 1] && values[index] <= values[index + 1] && values[index] < values[index + 1]) found.push({ index, kind: 'trough' });
  }
  return found;
}

/** Stylised cycle: an index growing at the trend rate, swinging up and down by amplitude percent. Starts on the trend, rising. */
export function cycleValue(time: number, period: number, growthPercent: number, amplitudePercent: number): { trend: number; actual: number } {
  const trend = 100 * (1 + growthPercent / 100) ** time;
  return { trend, actual: trend * (1 + (amplitudePercent / 100) * Math.sin((2 * Math.PI * time) / period)) };
}

// ---- Drawing helpers.

const plain = (value: number, digits = 2): string => {
  const size = Math.abs(value);
  const unit = size >= 1e9 ? [1e9, 'B'] : size >= 1e6 ? [1e6, 'M'] : [1, ''];
  return `${Number((value / (unit[0] as number)).toFixed(size >= 1e6 ? 2 : digits)).toLocaleString('en-US', { maximumFractionDigits: size >= 1e6 ? 2 : digits })}${unit[1]}`;
};
const short = (value: number) => {
  const size = Math.abs(value);
  const [divide, suffix] = size >= 1e9 ? [1e9, 'B'] : size >= 1e6 ? [1e6, 'M'] : size >= 1e4 ? [1e3, 'K'] : [1, ''];
  return `$${Number((value / (divide as number)).toPrecision(3)).toLocaleString('en-US')}${suffix}`;
};
/** Money for a label, with very large and very small amounts kept short. */
const dollars = (value: number) => (Math.abs(value) >= 1e12 ? `$${value.toExponential(2).replace('e+', 'e')}` : value !== 0 && Math.abs(value) < 0.01 ? '<$0.01' : money(value));
const cap = (value: number) => Math.max(-PLOT_LIMIT, Math.min(PLOT_LIMIT, value));
const pair = (points: readonly Point[]): [number, number][] => (points.length >= 2 ? points.map(([x, y]) => [x, cap(y)] as [number, number]) : [[points[0][0], cap(points[0][1])], [points[0][0] + 1, cap(points[0][1])]]);
const LEFT_CHART = { x: 40, y: 53, width: 76, height: 70 };
const RIGHT_CHART = { x: 121, y: 53, width: 76, height: 70 };
const SUBLINE_Y = 12;

type Chart = ReturnType<Sheet['axes']>;

/** Draws a clipped straight line in data coordinates and returns its two ends on the board. */
function straight(sheet: Sheet, axes: Chart, slope: number, start: number, color: string): [Point, Point] | undefined {
  const piece = clipLine(slope, start, axes.xMin, axes.xMax, axes.yMin, axes.yMax);
  if (!piece) return undefined;
  sheet.plot(axes, piece, color);
  return [dataToBoard(axes, piece[0]), dataToBoard(axes, piece[1])];
}

const SHIFTS = ['none', 'demand_up', 'demand_down', 'supply_up', 'supply_down'] as const;
const SHIFT_TEXT = { none: 'No shift', demand_up: 'Demand rises', demand_down: 'Demand falls', supply_up: 'Supply rises', supply_down: 'Supply shock (costs up)' } as const;

// ---- The forms.

export const ECONOMICS: Form[] = [
  form(
    'ad_as',
    'shift ("none", "demand_up", "demand_down", "supply_up" cheaper to produce, "supply_down" cost shock), size (index points, 5-40). Ids: curves, equilibrium, shift, gap',
    z.strictObject({ shift: z.enum(SHIFTS), size: pct(40, 5).optional() }),
    { shift: 'demand_up', size: 20 },
    args => {
      const sheet = new Sheet('adas');
      const size = args.size ?? 20;
      const demand = args.shift === 'demand_up' ? size : args.shift === 'demand_down' ? -size : 0;
      const supply = args.shift === 'supply_down' ? size : args.shift === 'supply_up' ? -size : 0;
      const start = adEquilibrium(0, 0);
      const end = adEquilibrium(demand, supply);
      const moved = args.shift !== 'none';
      sheet.headline(moved ? `${SHIFT_TEXT[args.shift]}: price level ${start.price} to ${end.price}, real GDP ${start.output} to ${end.output}` : 'Aggregate demand and supply: equilibrium at potential output');
      const axes = sheet.axes(FULL_CHART, [40, 160], [40, 160], 'Real GDP (index)', 'Price level (index)', 'adas_axes');
      const tag = (end: [Point, Point] | undefined, text: string, side: 'left' | 'right', rise: number) => {
        if (!end) return;
        const [x, y] = end[1];
        sheet.beside(x, Math.min(Math.max(y + rise, 9), 80), text, side, 1.5);
      };
      sheet.section('curves', 'auxiliary', () => {
        const adLine = straight(sheet, axes, -1, 200, BLUE);
        const asLine = straight(sheet, axes, 1, 0, RED);
        sheet.guide(axes, [POTENTIAL, 40], [POTENTIAL, 160], AMBER);
        tag(adLine, 'AD', 'left', -3);
        tag(asLine, 'SRAS', 'left', 3);
        const [x, y] = dataToBoard(axes, [POTENTIAL, 160]);
        sheet.beside(x, y + 2.5, 'LRAS', 'right');
      }, 'curves');
      const mark = (point: { output: number; price: number }, color: string, id?: string) => {
        sheet.guide(axes, [point.output, 40], [point.output, point.price]);
        sheet.guide(axes, [40, point.price], [point.output, point.price]);
        const [x, y] = dataToBoard(axes, [point.output, point.price]);
        sheet.dot(x, y, color, 1.5, id);
      };
      sheet.section('equilibrium', 'step', () => mark(start, AMBER), 'equilibrium');
      if (moved) {
        sheet.section('shift', 'step', () => {
          const line = demand ? straight(sheet, axes, -1, 200 + demand, TEAL) : straight(sheet, axes, 1, supply, PURPLE);
          tag(line, demand ? "AD'" : "SRAS'", 'left', demand ? -3 : 3);
          mark(end, GREEN);
        }, 'shift');
        const gap = end.gap;
        if (Math.abs(gap) > 1e-9) {
          sheet.section('gap', 'step', () => {
            const [x1, y] = dataToBoard(axes, [POTENTIAL, 52]);
            const [x2] = dataToBoard(axes, [end.output, 52]);
            sheet.line([x1, y], [x2, y], gap > 0 ? RED : AMBER, { arrow: true });
            sheet.beside(Math.max(x1, x2), y, `${gap > 0 ? 'Inflationary' : 'Recessionary'} gap (${gap > 0 ? '+' : '-'}${Number(Math.abs(gap).toFixed(1))}% of potential)`, 'right', 3);
          }, 'gap');
        }
      }
      return sheet.result();
    },
  ),
  form(
    'elasticity',
    'max_price (where demand hits zero, default 100), max_quantity (default 100), price (default 70% of max), new_price (optional, for a % change). Ids: demand, revenue, unit, change',
    z.strictObject({ max_price: price.optional(), max_quantity: price.optional(), price: price.optional(), new_price: price.optional() }).refine(some),
    { max_price: 100, max_quantity: 100, price: 70, new_price: 60 },
    args => {
      const sheet = new Sheet('elastic');
      const maxPrice = args.max_price ?? 100;
      const maxQuantity = args.max_quantity ?? 100;
      const limit = 0.98 * maxPrice;
      const price = Math.min(args.price ?? 0.7 * maxPrice, limit);
      const newPrice = args.new_price === undefined ? undefined : Math.min(args.new_price, limit);
      const unitPrice = maxPrice / 2;
      const peak = revenueAt(unitPrice, maxPrice, maxQuantity);
      const e = elasticityAt(price, maxPrice);
      const kind = Math.abs(e - 1) < 0.005 ? 'unit elastic' : e > 1 ? 'elastic' : 'inelastic';
      sheet.headline(`Revenue peaks at ${money(peak)}, where price is ${money(unitPrice)} and elasticity is 1`);
      const left = sheet.axes(LEFT_CHART, [0, maxQuantity], [0, maxPrice], 'Quantity', 'Price', 'elastic_demand_axes');
      const right = sheet.axes(RIGHT_CHART, [0, maxPrice], [0, peak * 1.25], 'Price', 'Total revenue', 'elastic_revenue_axes');
      sheet.section('demand', 'step', () => {
        sheet.plot(left, [[0, maxPrice], [maxQuantity / 2, unitPrice]], BLUE);
        sheet.plot(left, [[maxQuantity / 2, unitPrice], [maxQuantity, 0]], RED);
        const [ex, ey] = dataToBoard(left, [maxQuantity * 0.6, maxPrice * 0.82]);
        sheet.text(ex, ey, 'Elastic: E > 1', 'small');
        const [ix, iy] = dataToBoard(left, [maxQuantity * 0.8, maxPrice * 0.3]);
        sheet.text(ix, iy, 'Inelastic: E < 1', 'small');
      }, 'demand');
      sheet.section('revenue', 'step', () => {
        const prices = Array.from({ length: 21 }, (_, step) => (maxPrice * step) / 20);
        sheet.plot(right, prices.map(p => [p, revenueAt(p, maxPrice, maxQuantity)]), GREEN, true);
      }, 'revenue');
      sheet.section('unit', 'step', () => {
        const [x, y] = dataToBoard(left, [maxQuantity / 2, unitPrice]);
        sheet.guide(left, [maxQuantity / 2, 0], [maxQuantity / 2, unitPrice]);
        sheet.guide(left, [0, unitPrice], [maxQuantity / 2, unitPrice]);
        sheet.dot(x, y, AMBER, 1.5);
        sheet.beside(x, y - 3, 'E = 1', 'right');
        const [px, py] = dataToBoard(right, [unitPrice, peak]);
        sheet.guide(right, [unitPrice, 0], [unitPrice, peak]);
        sheet.dot(px, py, AMBER, 1.5);
        sheet.text(px, py - 3.2, 'Revenue peaks at E = 1', 'small');
      }, 'unit');
      sheet.section('change', 'step', () => {
        const q1 = demandQuantity(price, maxPrice, maxQuantity);
        const [x, y] = dataToBoard(left, [q1, price]);
        sheet.dot(x, y, PURPLE, 1.5);
        const [rx, ry] = dataToBoard(right, [price, revenueAt(price, maxPrice, maxQuantity)]);
        sheet.dot(rx, ry, PURPLE, 1.5);
        let text = `At ${money(price)}: E = ${Number(e.toFixed(2))} (${kind})`;
        if (newPrice !== undefined && newPrice !== price) {
          const q2 = demandQuantity(newPrice, maxPrice, maxQuantity);
          const arc = arcElasticity(price, q1, newPrice, q2);
          const [nx, ny] = dataToBoard(left, [q2, newPrice]);
          sheet.dot(nx, ny, TEAL, 1.5);
          const [nrx, nry] = dataToBoard(right, [newPrice, revenueAt(newPrice, maxPrice, maxQuantity)]);
          sheet.dot(nrx, nry, TEAL, 1.5);
          const signed = (value: number) => `${value > 0 ? '+' : ''}${Number(value.toFixed(1))}%`;
          text = `Price ${signed(arc.pricePercent)}, quantity ${signed(arc.quantityPercent)}: E = ${Number(arc.elasticity.toFixed(2))}`;
        }
        sheet.text(80, SUBLINE_Y, text, 'small');
      }, 'change');
      return sheet.result();
    },
  ),
  form(
    'money_multiplier',
    'deposit, reserve_ratio (percent 1-100, default 10), rounds (2-12, default 8). Ids: rounds (bars), total (cumulative curve), limit',
    z.strictObject({ deposit: z.number().finite().positive().max(1e9).optional(), reserve_ratio: pct(100, 1).optional(), rounds: z.number().int().min(2).max(12).optional() }).refine(some),
    { deposit: 1000, reserve_ratio: 10, rounds: 8 },
    args => {
      const sheet = new Sheet('multiplier');
      const deposit = args.deposit ?? 1000;
      const ratio = args.reserve_ratio ?? 10;
      const rounds = args.rounds ?? 8;
      const steps = moneyRounds(deposit, ratio, rounds);
      const limit = moneyCreated(deposit, ratio);
      sheet.headline(`${money(deposit)} deposit, ${percent(ratio)} reserves: deposits can reach ${money(limit)} (${Number((100 / ratio).toFixed(2))}x)`);
      const left = sheet.axes(LEFT_CHART, [0, rounds + 1], [0, deposit * 1.08], 'Lending round', 'Deposit in round', 'multiplier_rounds_axes');
      const right = sheet.axes(RIGHT_CHART, [0, rounds], [0, limit * 1.15], 'Lending round', 'Total deposits', 'multiplier_total_axes');
      sheet.section('rounds', 'step', () => {
        const [x0] = dataToBoard(left, [1, 0]);
        const [x1] = dataToBoard(left, [2, 0]);
        const width = Math.max(1, (x1 - x0) * 0.62);
        steps.forEach((round, index) => {
          const [x, bottom] = dataToBoard(left, [index + 1, 0]);
          const [, middle] = dataToBoard(left, [index + 1, round.reserve]);
          const [, top] = dataToBoard(left, [index + 1, round.deposit]);
          if (bottom - middle > 0.05) sheet.box(x, (bottom + middle) / 2, width, Math.max(0.3, bottom - middle), AMBER);
          if (middle - top > 0.05) sheet.box(x, (middle + top) / 2, width, Math.max(0.3, middle - top), GREEN);
        });
        sheet.box(18, SUBLINE_Y, 3, 3, AMBER);
        sheet.text(18 + 4.5 + 9.4, SUBLINE_Y, 'Kept as reserve', 'small');
        sheet.box(54, SUBLINE_Y, 3, 3, GREEN);
        sheet.text(54 + 4.5 + 15.5, SUBLINE_Y, 'Lent out, redeposited', 'small');
      }, 'rounds');
      sheet.section('total', 'step', () => {
        sheet.plot(right, pair([[0, 0], ...steps.map((round, index) => [index + 1, round.total] as Point)].map(([x, y]) => [Math.min(x, rounds), y] as Point)), BLUE, true);
        const last = steps[steps.length - 1];
        const [x, y] = dataToBoard(right, [rounds, last.total]);
        sheet.dot(x, y, BLUE, 1.4);
      }, 'total');
      sheet.section('limit', 'step', () => {
        sheet.guide(right, [0, limit], [rounds, limit], AMBER);
        const [x, y] = dataToBoard(right, [rounds / 2, limit]);
        sheet.text(x, y - 3, `Limit ${money(limit)} = ${money(deposit)} / ${percent(ratio)}`, 'small');
        sheet.text(80 + 41, SUBLINE_Y, `After ${rounds} rounds: ${money(steps[steps.length - 1].total)}`, 'small');
      }, 'limit');
      return sheet.result();
    },
  ),
  form(
    'gdp_components',
    'c, i, g, x, m (spending, same unit; omit all for an illustrative US-like split), unit (e.g. "$ trillion"). GDP = C + I + G + (X - M). Ids: consumption, investment, government, net_exports, gdp',
    z.strictObject({ c: nonNegative.optional(), i: nonNegative.optional(), g: nonNegative.optional(), x: nonNegative.optional(), m: nonNegative.optional(), unit: label.optional() }).refine(some),
    { unit: '$ trillion' },
    args => {
      const sheet = new Sheet('gdp');
      const given = [args.c, args.i, args.g, args.x, args.m].some(value => value !== undefined);
      const [c, i, g, x, m] = given ? [args.c ?? 0, args.i ?? 0, args.g ?? 0, args.x ?? 0, args.m ?? 0] : [19, 4.8, 4.9, 3, 3.8];
      const total = gdpTotal(c, i, g, x, m);
            sheet.headline(`GDP = C + I + G + (X - M) = ${plain(total)}${args.unit ? ` (${args.unit})` : ''}${given ? '' : ' (illustrative)'}`);
      const steps = [
        { id: 'consumption', name: 'Consumption', value: c, delta: c, color: BLUE },
        { id: 'investment', name: 'Investment', value: i, delta: i, color: GREEN },
        { id: 'government', name: 'Government', value: g, delta: g, color: AMBER },
        { id: 'exports', name: 'Exports', value: x, delta: x, color: TEAL },
        { id: 'imports', name: 'Imports', value: m, delta: -m, color: RED },
      ];
      const tops: number[] = [0];
      steps.forEach(step => tops.push(tops[tops.length - 1] + step.delta));
      const low = Math.min(0, ...tops);
      const high = Math.max(0, ...tops);
      const span = high - low || 1;
      const yOf = (value: number) => 76 - ((value - low) / span) * 52;
      const columnX = (index: number) => 18 + index * 25.5;
      const share = (value: number) => (total > 0 ? ` (${Number(((value / total) * 100).toFixed(1))}%)` : '');
      sheet.line([6, yOf(0)], [154, yOf(0)], GREY);
      const column = (id: string, index: number, from: number, to: number, color: string, name: string, shown: string) => {
        const [upper, lower] = [Math.min(yOf(from), yOf(to)), Math.max(yOf(from), yOf(to))];
        sheet.box(columnX(index), (upper + lower) / 2, 17, Math.max(0.4, lower - upper), color, undefined, id ? `${id}_bar` : undefined);
        sheet.text(columnX(index), Math.max(upper - 3, 17), shown, 'small');
        sheet.text(columnX(index), 80.5, name, 'small');
        if (index < 5) sheet.line([columnX(index) + 8.5, yOf(to)], [columnX(index + 1) - 8.5, yOf(to)], GREY, { dashed: true });
      };
      steps.forEach((step, index) => {
        const draw = () => column(step.id, index, tops[index], tops[index + 1], step.color, step.name, `${step.delta < 0 && step.value > 0 ? "-" : ""}${plain(step.value)}${share(step.value)}`);
        if (index < 3) sheet.section(step.id, 'step', draw, step.name);
      });
      sheet.section('net_exports', 'step', () => {
        column('exports', 3, tops[3], tops[4], TEAL, 'Exports', `${plain(x)}${share(x)}`);
        column('imports', 4, tops[4], tops[5], RED, 'Imports', `${m > 0 ? "-" : ""}${plain(m)}${share(m)}`);
        sheet.text(columnX(3) + 12.75, 87, `Net exports ${x - m < 0 ? '-' : ''}${plain(Math.abs(x - m))}`, 'small');
      }, 'net exports');
      sheet.section('gdp', 'step', () => column('', 5, 0, total, PURPLE, 'GDP', plain(total)), 'GDP');
      sheet.text(80, SUBLINE_Y, 'Shares are percent of GDP', 'small');
      return sheet.result();
    },
  ),
  form(
    'business_cycle',
    'period (years peak to peak, default 8), growth (trend percent, default 2), amplitude (percent, default 6), actual (optional numbers per period). Ids: trend, cycle, phases',
    z.strictObject({ period: pct(30, 2).optional(), growth: pct(15, -5).optional(), amplitude: pct(30, 0.5).optional(), actual: z.array(z.number().finite().min(-1e9).max(1e9)).min(4).max(40).optional() }).refine(some),
    { period: 8, growth: 2, amplitude: 6 },
    args => {
      const sheet = new Sheet('cycle');
      const actual = args.actual;
      sheet.headline(actual ? 'Business cycle: actual output around its trend' : 'The business cycle: expansion, peak, contraction, trough');
      let axes: Chart;
      let trendPoints: Point[];
      let cyclePoints: Point[];
      let marks: { at: Point; kind: 'peak' | 'trough' }[];
      let phases: { at: Point; kind: 'expansion' | 'contraction' }[] = [];
      if (actual) {
        const fit = trendFit(actual);
        trendPoints = [[0, fit.start], [actual.length - 1, fit.start + fit.slope * (actual.length - 1)]];
        cyclePoints = actual.map((value, index) => [index, value]);
        const deviation = (index: number) => Math.abs(actual[index] - (fit.start + fit.slope * index));
        marks = turningPoints(actual)
          .sort((a, b) => deviation(b.index) - deviation(a.index))
          .slice(0, 6)
          .map(point => ({ at: [point.index, actual[point.index]] as Point, kind: point.kind }));
        axes = sheet.axes(LEGEND_CHART, [0, actual.length - 1], range([...actual, ...trendPoints.map(p => p[1])], false, 0.15), 'Period', 'Real GDP', 'cycle_axes');
      } else {
        const period = args.period ?? 8;
        const growth = args.growth ?? 2;
        const amplitude = args.amplitude ?? 6;
        const end = 2 * period;
        const times = Array.from({ length: 61 }, (_, step) => (end * step) / 60);
        trendPoints = [[0, cycleValue(0, period, growth, amplitude).trend], [end, cycleValue(end, period, growth, amplitude).trend]];
        cyclePoints = times.map(t => [t, cycleValue(t, period, growth, amplitude).actual]);
        const turns = turningPoints(cyclePoints.map(point => point[1]));
        marks = turns.map(turn => ({ at: cyclePoints[turn.index], kind: turn.kind }));
        phases = turns.slice(1).map((turn, index) => {
          const time = (cyclePoints[turns[index].index][0] + cyclePoints[turn.index][0]) / 2;
          return { at: [time, cycleValue(time, period, growth, amplitude).actual] as Point, kind: turn.kind === 'trough' ? 'contraction' : 'expansion' };
        });
        const values = cyclePoints.map(p => p[1]);
        axes = sheet.axes(LEGEND_CHART, [0, end], range([...values, ...trendPoints.map(p => p[1])], false, 0.15), 'Years', 'Real GDP (index)', 'cycle_axes');
      }
      sheet.legend([{ color: GREY, text: 'Trend' }, { color: BLUE, text: actual ? 'Actual output' : 'Real GDP' }]);
      sheet.plot(axes, trendPoints, GREY, false, 'trend', 'step');
      sheet.plot(axes, cyclePoints, BLUE, !actual, 'cycle', 'step');
      sheet.section('phases', 'step', () => {
        for (const mark of marks) {
          const [x, y] = dataToBoard(axes, mark.at);
          sheet.dot(x, y, mark.kind === 'peak' ? GREEN : RED, 1.4);
          sheet.text(x, y + (mark.kind === 'peak' ? -3.3 : 3.3), mark.kind === 'peak' ? 'Peak' : 'Trough');
        }
        for (const phase of phases) {
          const [x, y] = dataToBoard(axes, phase.at);
          sheet.beside(x, y - 3.5, phase.kind === 'expansion' ? 'Expansion' : 'Contraction', phase.kind === 'expansion' ? 'left' : 'right', 5);
        }
      }, 'phases');
      return sheet.result();
    },
  ),
  form(
    'tax_brackets',
    'income, brackets ([threshold, rate percent], 1-8, first at 0; default is an illustrative schedule, not a real country). Ids: marginal, slices, effective',
    z.strictObject({ income: positive.optional(), brackets: z.array(z.tuple([nonNegative, pct(100)])).min(1).max(8).optional() }).refine(some),
    { income: 75000 },
    args => {
      const sheet = new Sheet('tax');
      const income = args.income ?? 75000;
      const brackets = cleanBrackets(args.brackets ?? [[0, 10], [10000, 15], [40000, 25], [90000, 35]]);
      const result = taxOwed(brackets, income);
      sheet.headline(`Income ${money(income)}: tax ${money(result.total)} (effective ${percent(Number(result.effective.toFixed(1)))}, marginal ${percent(result.marginal)})`);
      const last = brackets[brackets.length - 1][0];
      const xMax = Math.max(income * 1.25, last * 1.4);
      const topRate = Math.max(...brackets.map(b => b[1]), 1);
      const axes = sheet.axes({ x: 36, y: 53, width: 66, height: 70 }, [0, xMax], [0, topRate * 1.2], 'Income', 'Tax rate (%)', 'tax_axes');
      const colorOf = (index: number) => PALETTE[index % PALETTE.length];
      sheet.section('marginal', 'step', () => {
        brackets.forEach(([from, rate], index) => {
          const to = index + 1 < brackets.length ? brackets[index + 1][0] : xMax;
          sheet.plot(axes, [[from, rate], [to, rate]], colorOf(index));
        });
      }, 'marginal rates');
      sheet.section('slices', 'step', () => {
        sheet.text(110, 17.5, args.brackets ? 'Tax paid in each bracket' : 'Tax per bracket (illustrative rates)', 'small');
        const biggest = Math.max(...result.slices.map(slice => slice.tax), 1e-9);
        result.slices.forEach((slice, index) => {
          const y = 26 + index * Math.min(11, 56 / result.slices.length);
          const name = `${short(slice.from)}${slice.to === Infinity ? '+' : `-${short(slice.to)}`} @ ${percent(slice.rate)}`;
          sheet.text(94, y, name, 'small');
          const width = Math.max(0.4, (slice.tax / biggest) * 20);
          sheet.box(118 + width / 2, y, width, 4.5, colorOf(index));
          sheet.text(118 + width + 1.5 + (money(slice.tax).length * 1.57) / 2, y, money(slice.tax), 'small');
        });
      }, 'slices');
      sheet.section('effective', 'step', () => {
        const samples = Array.from({ length: 41 }, (_, step) => {
          const from = brackets.length > 1 ? brackets[1][0] : 0;
          const at = from + ((xMax - from) * step) / 40;
          return [at, taxOwed(brackets, at).effective] as Point;
        });
        sheet.plot(axes, samples, GREY);
        sheet.guide(axes, [income, 0], [income, topRate * 1.2], GREY);
        const [mx, my] = dataToBoard(axes, [income, result.marginal]);
        sheet.dot(mx, my, colorOf(Math.max(0, result.slices.findIndex(slice => income <= slice.to))), 1.4);
        const [ex, ey] = dataToBoard(axes, [income, result.effective]);
        sheet.dot(ex, ey, GREY, 1.4);
        const side = income > xMax / 2 ? 'left' : 'right';
        sheet.beside(mx, my - 3.5, `Marginal ${percent(result.marginal)}`, side);
        const [lx, ly] = dataToBoard(axes, [income, topRate * 0.1]);
        sheet.beside(lx, ly, `Effective ${percent(Number(result.effective.toFixed(1)))}`, side);
      }, 'effective rate');
      return sheet.result();
    },
  ),
  form(
    'debt_payoff',
    'balance, apr (percent), min_percent (of balance, default 2), plus_interest (true: interest + min_percent, as many cards), min_floor (default 25), payment (fixed monthly, optional). Compares minimum vs fixed. Ids: minimum, fixed, summary',
    z.strictObject({ balance: positive, apr: pct(100), min_percent: pct(100).optional(), min_floor: nonNegative.optional(), plus_interest: z.boolean().optional(), payment: positive.optional() }),
    { balance: 5000, apr: 20, min_percent: 2, min_floor: 25, payment: 250 },
    args => {
      const sheet = new Sheet('debt');
      const fixedPayment = args.payment ?? Math.max(10, Math.ceil((args.balance * 0.05) / 5) * 5);
      const minimum = payoffSchedule(args.balance, args.apr, { percent: args.min_percent ?? (args.plus_interest ? 1 : 2), floor: args.min_floor ?? 25, plusInterest: args.plus_interest });
      const fixed = payoffSchedule(args.balance, args.apr, { fixed: fixedPayment });
      const monthlyInterest = (args.balance * args.apr) / 1200;
      const finished = [minimum, fixed].filter(run => run.paidOff).map(run => run.months);
      const xMax = Math.max(12, finished.length ? Math.max(...finished) : 120, ...(finished.length < 2 ? [Math.min(120, ...finished.map(m => m * 1.2))] : []));
      const yMax = args.balance * 1.1;
      const years = (months: number) => (months >= 24 ? `${Number((months / 12).toFixed(1))} years` : `${months} months`);
      sheet.headline(minimum.paidOff && fixed.paidOff
        ? `Paying ${money(fixedPayment)} a month saves ${money(minimum.interest - fixed.interest)} of interest versus the minimum`
        : `${money(args.balance)} at ${percent(args.apr)}: ${fixed.paidOff ? 'the minimum payment never pays it off' : `${money(fixedPayment)} a month does not cover the interest`}`);
      const axes = sheet.axes(LEGEND_CHART, [0, xMax], [0, yMax], 'Months', 'Balance owed', 'debt_axes');
      const panel = (id: string, color: string, title: string, run: ReturnType<typeof payoffSchedule>, top: number, payText: string) => {
        const shown = run.balances.slice(0, Math.floor(xMax) + 1);
        const stride = Math.max(1, Math.ceil(shown.length / 120));
        const points = shown.filter((_, index) => index % stride === 0 || index === shown.length - 1).map(balance => balance);
        const xs = shown.map((_, index) => index).filter((index) => index % stride === 0 || index === shown.length - 1);
        sheet.section(id, 'step', () => {
          sheet.plot(axes, pair(xs.map((month, index) => [month, Math.min(points[index], yMax)] as Point)), color, run.paidOff);
          sheet.text(141, top, title, 'small');
          sheet.text(141, top + 4.5, payText, 'small');
          if (run.paidOff) {
            sheet.text(141, top + 9, `Paid off: ${years(run.months)}`, 'small');
            sheet.text(141, top + 13.5, `Interest ${money(run.interest)}`, 'small');
            const [x, y] = dataToBoard(axes, [Math.min(run.months, xMax), 0]);
            sheet.dot(x, y, color, 1.3);
          } else {
            sheet.text(141, top + 9, 'Never paid off', 'small');
            const owed = run.balances[run.balances.length - 1];
            sheet.text(141, top + 13.5, owed < 1e9 ? `Owes ${money(owed)} in ${Math.round(run.months / 12)} yr` : 'Debt snowballs', 'small');
          }
        }, title);
      };
      panel('minimum', RED, 'Minimum payment', minimum, 16, `Starts at ${money(minimum.firstPayment)}`);
      panel('fixed', GREEN, 'Fixed payment', fixed, 40, `${money(fixedPayment)} a month`);
      sheet.section('summary', 'step', () => {
        const stuck = !fixed.paidOff || !minimum.paidOff;
        sheet.text(141, 68, stuck ? 'Interest outruns' : 'Interest saved', 'small');
        sheet.text(141, 72.5, stuck ? 'a small payment' : money(minimum.interest - fixed.interest), 'small');
        if (!fixed.paidOff) sheet.text(80, 28, `${money(fixedPayment)} does not beat the ${money(monthlyInterest)} monthly interest`, 'small');
        else if (!minimum.paidOff) sheet.text(80, 28, `Minimum ${money(minimum.firstPayment)} does not beat the ${money(monthlyInterest)} monthly interest`, 'small');
      }, 'summary');
      return sheet.result();
    },
  ),
  form(
    'retirement_plan',
    'age, retire, end (ages), savings, contribution (yearly), rate (return percent), withdrawal (yearly, first retired year), inflation (percent). Ids: saving, retire, spending, runout',
    z.strictObject({
      age: z.number().int().min(16).max(90).optional(),
      retire: z.number().int().min(17).max(95).optional(),
      end: z.number().int().min(18).max(110).optional(),
      savings: nonNegative.optional(),
      contribution: nonNegative.optional(),
      rate: pct(30, -10).optional(),
      withdrawal: nonNegative.optional(),
      inflation: pct(20, 0).optional(),
    }).refine(some),
    { age: 30, retire: 65, end: 95, savings: 20000, contribution: 12000, rate: 6, withdrawal: 100000, inflation: 2.5 },
    args => {
      const sheet = new Sheet('retire');
      const age = args.age ?? 30;
      const retire = Math.max(age + 1, args.retire ?? 65);
      const end = Math.max(retire + 1, args.end ?? 95);
      const plan: Retirement = { age, retire, end, savings: args.savings ?? 0, contribution: args.contribution ?? 10000, returnPercent: args.rate ?? 6, withdrawal: args.withdrawal ?? 50000, inflationPercent: args.inflation ?? 2.5 };
      const path = retirementPath(plan);
      const peak = path.points.find(([at]) => at === retire)?.[1] ?? path.peak;
      sheet.headline(`Saved ${money(peak)} by ${retire}; ${path.runOut === undefined ? `still has money at ${end}` : `money runs out at age ${Math.floor(path.runOut)}`}`);
      const top = Math.max(path.peak, 1);
      const axes = sheet.axes(FULL_CHART, [age, end], [0, cap(top * 1.15)], 'Age', 'Savings balance', 'retire_axes');
      const saving = path.points.filter(([at]) => at <= retire);
      const spending = path.points.filter(([at]) => at >= retire);
      sheet.plot(axes, pair(saving), GREEN, true, 'saving', 'step');
      sheet.section('retire', 'step', () => {
        sheet.guide(axes, [retire, 0], [retire, cap(top * 1.15)], AMBER);
        const [x, y] = dataToBoard(axes, [retire, cap(top * 1.15)]);
        sheet.beside(x, y + 2.5, `Retire at ${retire}`, retire - age > (end - age) / 2 ? 'left' : 'right');
      }, 'retirement');
      sheet.plot(axes, pair(spending), RED, true, 'spending', 'step');
      sheet.section('runout', 'step', () => {
        if (path.runOut !== undefined) {
          const [x, y] = dataToBoard(axes, [path.runOut, 0]);
          sheet.dot(x, y, RED, 1.6);
          sheet.guide(axes, [path.runOut, 0], [path.runOut, cap(top * 0.5)], RED);
          sheet.beside(x, y - 6, `Money runs out at ${Math.floor(path.runOut)}`, path.runOut - age > (end - age) / 2 ? 'left' : 'right', 12);
        } else {
          const [x, y] = dataToBoard(axes, [end, spending[spending.length - 1][1]]);
          sheet.dot(x, y, GREEN, 1.6);
          sheet.beside(x, y - 4, `Lasts to ${end}`, 'left');
        }
      }, 'runout');
      return sheet.result();
    },
  ),
  form(
    'purchasing_power',
    'amount (money today), inflation (percent a year), years (1-60), basket (price of a basket today, default 100). Ids: erosion, basket, doubling',
    z.strictObject({ amount: positive.optional(), inflation: pct(100).optional(), years: z.number().int().min(1).max(60).optional(), basket: positive.optional() }).refine(some),
    { amount: 1000, inflation: 3, years: 30, basket: 100 },
    args => {
      const sheet = new Sheet('power');
      const amount = args.amount ?? 1000;
      const inflation = args.inflation ?? 3;
      const years = args.years ?? 30;
      const basket = args.basket ?? 100;
      const endValue = realValue(amount, inflation, years);
      const endBasket = basketPrice(basket, inflation, years);
      sheet.headline(`${dollars(amount)} buys only ${dollars(endValue)} worth after ${years} years at ${percent(inflation)} inflation`);
      const left = sheet.axes(LEFT_CHART, [0, years], [0, amount * 1.1], 'Years', 'Buying power of the money', 'power_value_axes');
      const right = sheet.axes(RIGHT_CHART, [0, years], range([basket, cap(endBasket)], true, 0.1), 'Years', 'Price of the basket', 'power_basket_axes');
      const series = (fn: (t: number) => number): Point[] => Array.from({ length: years + 1 }, (_, t) => [t, cap(fn(t))] as Point);
      sheet.section('erosion', 'step', () => {
        sheet.plot(left, series(t => realValue(amount, inflation, t)), RED, true);
        const [x, y] = dataToBoard(left, [years, endValue]);
        sheet.dot(x, y, RED, 1.4);
        sheet.beside(x, endValue < amount * 0.2 ? y - 3.5 : y + 3.5, dollars(endValue), 'left');
      }, 'erosion');
      sheet.section('basket', 'step', () => {
        sheet.plot(right, series(t => basketPrice(basket, inflation, t)), BLUE, true);
        const [x, y] = dataToBoard(right, [years, cap(endBasket)]);
        sheet.dot(x, y, BLUE, 1.4);
        sheet.beside(x, y - 3.5, dollars(endBasket), 'left');
      }, 'basket');
      sheet.section('doubling', 'step', () => {
        if (inflation <= 0) {
          sheet.text(80, SUBLINE_Y, 'No inflation: prices never double', 'small');
          return;
        }
        const exact = doublingTime(inflation);
        sheet.text(80, SUBLINE_Y, `Rule of 70: ~${Number(ruleOf70(inflation).toFixed(1))} years to double (exact ${Number(exact.toFixed(1))})`, 'small');
        if (exact <= years) {
          sheet.guide(right, [exact, 0], [exact, basket * 2], AMBER);
          sheet.guide(right, [0, basket * 2], [exact, basket * 2], AMBER);
          const [rx, ry] = dataToBoard(right, [exact, basket * 2]);
          sheet.dot(rx, ry, AMBER, 1.4);
          sheet.guide(left, [exact, 0], [exact, amount / 2], AMBER);
          sheet.guide(left, [0, amount / 2], [exact, amount / 2], AMBER);
          const [lx, ly] = dataToBoard(left, [exact, amount / 2]);
          sheet.dot(lx, ly, AMBER, 1.4);
        }
      }, 'doubling');
      return sheet.result();
    },
  ),
  form(
    'phillips_curve',
    'natural (unemployment percent, default 5), expected (inflation percent, default 2), new_expected (optional shift), slope (default 0.5), points (optional [unemployment, inflation]). Ids: srpc, lrpc, shift, points',
    z.strictObject({
      natural: pct(20, 1).optional(),
      expected: pct(30, -5).optional(),
      new_expected: pct(30, -5).optional(),
      slope: pct(3, 0.05).optional(),
      points: z.array(z.tuple([pct(30), pct(40, -10)])).max(12).optional(),
    }).refine(some),
    { natural: 5, expected: 2, new_expected: 5, slope: 0.5 },
    args => {
      const sheet = new Sheet('phillips');
      const natural = args.natural ?? 5;
      const expected = args.expected ?? 2;
      const slope = args.slope ?? 0.5;
      const points = args.points ?? [];
      const xMax = Math.max(12, natural * 2, ...points.map(p => p[0] * 1.1));
      const curves = [expected, ...(args.new_expected === undefined ? [] : [args.new_expected])];
      const ys = [...curves.flatMap(e => [phillips(0, natural, e, slope), phillips(xMax, natural, e, slope)]), ...points.map(p => p[1])];
      const yRange = range(ys, true, 0.12);
      const axes = sheet.axes(FULL_CHART, [0, xMax], yRange, 'Unemployment rate (%)', 'Inflation rate (%)', 'phillips_axes');
      const shifted = args.new_expected !== undefined && args.new_expected !== expected;
      sheet.headline(shifted
        ? `Expected inflation ${percent(expected)} to ${percent(args.new_expected!)}: curve shifts ${args.new_expected! > expected ? 'up' : 'down'}, natural rate stays ${percent(natural)}`
        : `Phillips curve: at the natural rate (${percent(natural)}) inflation equals what people expect (${percent(expected)})`);
      const tag = (piece: [Point, Point] | undefined, text: string) => {
        if (!piece) return;
        sheet.beside(piece[1][0], piece[1][1] + 2.5, text, 'left');
      };
      sheet.section('srpc', 'step', () => tag(straight(sheet, axes, -slope, expected + slope * natural, BLUE), 'SRPC'), 'short-run Phillips curve');
      sheet.section('lrpc', 'step', () => {
        sheet.guide(axes, [natural, yRange[0]], [natural, yRange[1]], AMBER);
        const [x, y] = dataToBoard(axes, [natural, yRange[1]]);
        sheet.beside(x, y + 2.5, `LRPC: natural rate ${percent(natural)}`, 'right');
        const [dx, dy] = dataToBoard(axes, [natural, expected]);
        sheet.dot(dx, dy, AMBER, 1.5);
      }, 'long-run Phillips curve');
      if (shifted) {
        sheet.section('shift', 'step', () => {
          tag(straight(sheet, axes, -slope, args.new_expected! + slope * natural, TEAL), "SRPC'");
          const [x, y] = dataToBoard(axes, [natural, args.new_expected!]);
          sheet.dot(x, y, GREEN, 1.5);
          sheet.beside(x, y - 3.2, `Inflation ${percent(args.new_expected!)} at ${percent(natural)}`, 'right');
        }, 'expectations shift');
      }
      if (points.length) {
        sheet.section('points', 'step', () => {
          for (const point of points) {
            const [x, y] = dataToBoard(axes, point);
            sheet.dot(x, y, PURPLE, 1.3);
          }
        }, 'observed points');
      }
      return sheet.result();
    },
  ),
  form(
    'exchange_rate',
    'before, after (foreign units per 1 home unit), home, foreign (currency codes), import_price (in foreign, default 100), export_price (in home, default 100). Ids: rates, imports, exports, verdict',
    z.strictObject({ before: positive, after: positive, home: label.optional(), foreign: label.optional(), import_price: positive.optional(), export_price: positive.optional() }),
    { before: 0.9, after: 1, home: 'USD', foreign: 'EUR', import_price: 100, export_price: 100 },
    args => {
      const sheet = new Sheet('fx');
      const home = clip(args.home ?? 'USD', 6);
      const foreign = clip(args.foreign ?? 'EUR', 6);
      const importPrice = args.import_price ?? 100;
      const exportPrice = args.export_price ?? 100;
      const effects = exchangeEffects(args.before, args.after, importPrice, exportPrice);
      const stronger = args.after > args.before;
      const unchanged = args.after === args.before;
      const rate = (value: number) => Number(value.toPrecision(4)).toLocaleString('en-US', { maximumFractionDigits: 6 });
      const cost = (value: number) => (value >= 1000 ? plain(value, 0) : value < 0.01 ? '<0.01' : value.toFixed(2));
      const colour = unchanged ? GREY : stronger ? GREEN : RED;
      const bigPercent = (value: number) => (Math.abs(value) >= 1e5 ? value.toExponential(1).replace('e+', 'e') : String(Number(value.toFixed(1))));
      const changeText = `${effects.change > 0 ? '+' : ''}${bigPercent(effects.change)}%`;
      sheet.headline(unchanged ? `Exchange rate unchanged at 1 ${home} = ${rate(args.before)} ${foreign}` : `${home} ${stronger ? 'appreciates' : 'depreciates'} ${bigPercent(Math.abs(effects.change))}%: 1 ${home} buys ${rate(args.after)} ${foreign}, was ${rate(args.before)}`);
      const row = (id: string, y: number, height: number, beforeText: string, afterText: string, middle: string, color: string) => sheet.section(id, 'step', () => {
        sheet.box(38, y, 68, height, BLUE, beforeText);
        sheet.box(122, y, 68, height, color, afterText);
        sheet.line([73, y], [87, y], WHITE, { arrow: true });
        sheet.text(80, y - 3, middle, 'small');
      }, id);
      row('rates', 21, 11, `Before: 1 ${home} = ${rate(args.before)} ${foreign}`, `After: 1 ${home} = ${rate(args.after)} ${foreign}`, changeText, colour);
      const word = (up: boolean) => (unchanged ? 'same' : up ? 'dearer' : 'cheaper');
      row('imports', 42, 16, `Import costs ${foreign} ${plain(importPrice)}, so ${cost(effects.importBefore)} ${home}`, `Import still ${foreign} ${plain(importPrice)}, now ${cost(effects.importAfter)} ${home}`, word(!stronger), colour);
      row('exports', 63, 16, `Export priced ${home} ${plain(exportPrice)}, so ${cost(effects.exportBefore)} ${foreign} abroad`, `Export still ${home} ${plain(exportPrice)}, now ${cost(effects.exportAfter)} ${foreign}`, word(stronger), colour);
      sheet.section('verdict', 'step', () => {
        if (unchanged) {
          sheet.box(80, 82, 140, 8, GREY, 'No change in the rate, so nobody gains or loses');
          return;
        }
        sheet.box(40, 82, 70, 9, GREEN, stronger ? 'Gain: importers and travellers abroad' : 'Gain: exporters and foreign tourists');
        sheet.box(120, 82, 70, 9, RED, stronger ? 'Lose: exporters, who now cost more abroad' : 'Lose: importers and travellers abroad');
      }, 'verdict');
      return sheet.result();
    },
  ),
];
