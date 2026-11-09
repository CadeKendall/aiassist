import { z } from 'zod';
import { chartFrame, dataToBoard } from '../diagram';
import { AMBER, BLUE, FULL_CHART, GREEN, GREY, LEGEND_CHART, PALETTE, PURPLE, RED, Sheet, TEAL, WHITE, clip, money, percent, range } from './kit';
import { form, label, type Form } from './form';

const amount = z.number().finite().min(-1e11).max(1e11);
const positive = z.number().finite().positive().max(1e11);
const rate = z.number().finite().min(0).max(100);
const item = z.strictObject({ text: label, amount });

// ---- The math. Exported so tests can check it against known answers.

type Option = { option: 'call' | 'put'; position: 'long' | 'short'; strike: number; premium: number };

export function optionProfit({ option, position, strike, premium }: Option, price: number): number {
  const payoff = option === 'call' ? Math.max(price - strike, 0) : Math.max(strike - price, 0);
  return (position === 'long' ? 1 : -1) * (payoff - premium);
}

export const optionBreakeven = ({ option, strike, premium }: Option) => (option === 'call' ? strike + premium : strike - premium);

export const presentValue = (flow: number, ratePercent: number, year: number) => flow / (1 + ratePercent / 100) ** year;
export const netPresentValue = (flows: readonly number[], ratePercent: number) => flows.reduce((sum, flow, year) => sum + presentValue(flow, ratePercent, year), 0);

/** The rate where net present value is zero, found by halving, or undefined if there is none. */
export function internalRate(flows: readonly number[]): number | undefined {
  let low = -99;
  let high = 1000;
  if (netPresentValue(flows, low) * netPresentValue(flows, high) > 0) return undefined;
  for (let i = 0; i < 200; i++) {
    const middle = (low + high) / 2;
    if (netPresentValue(flows, low) * netPresentValue(flows, middle) <= 0) high = middle;
    else low = middle;
  }
  return (low + high) / 2;
}

export function compounded(principal: number, ratePercent: number, years: number, contribution = 0): number {
  let value = principal;
  for (let year = 0; year < years; year++) value = value * (1 + ratePercent / 100) + contribution;
  return value;
}

export function monthlyPayment(principal: number, annualPercent: number, years: number): number {
  const monthly = annualPercent / 1200;
  const months = years * 12;
  return monthly === 0 ? principal / months : (principal * monthly) / (1 - (1 + monthly) ** -months);
}

/** What each year's payments went to. */
export function amortize(principal: number, annualPercent: number, years: number): { interest: number; principal: number }[] {
  const payment = monthlyPayment(principal, annualPercent, years);
  const monthly = annualPercent / 1200;
  let owed = principal;
  return Array.from({ length: years }, () => {
    const year = { interest: 0, principal: 0 };
    for (let month = 0; month < 12; month++) {
      const interest = owed * monthly;
      year.interest += interest;
      year.principal += payment - interest;
      owed -= payment - interest;
    }
    return year;
  });
}

export function portfolioVolatility(weight: number, a: number, b: number, correlation: number): number {
  const other = 1 - weight;
  return Math.sqrt(weight * weight * a * a + other * other * b * b + 2 * weight * other * correlation * a * b);
}

/** The share of A that gives the lowest risk, kept between 0 and 1 because shorting is not shown. */
export function minimumVarianceWeight(a: number, b: number, correlation: number): number {
  const denominator = a * a + b * b - 2 * correlation * a * b;
  return denominator === 0 ? 0.5 : Math.max(0, Math.min(1, (b * b - correlation * a * b) / denominator));
}

export function bondPrice(face: number, couponPercent: number, years: number, yieldPercent: number): number {
  const coupon = (face * couponPercent) / 100;
  let price = presentValue(face, yieldPercent, years);
  for (let year = 1; year <= years; year++) price += presentValue(coupon, yieldPercent, year);
  return price;
}

export const breakEvenUnits = (fixed: number, price: number, variable: number) => fixed / (price - variable);

const SHIFTS = { demand_up: [2, 0], demand_down: [-2, 0], supply_up: [0, -2], supply_down: [0, 2] } as const;

export function equilibrium(demandShift: number, supplyShift: number): { quantity: number; price: number } {
  const quantity = (10 + demandShift - supplyShift) / 2;
  return { quantity, price: quantity + supplyShift };
}

// ---- The forms.

const row = (sheet: Sheet, name: string, value: string, nameX: number, valueX: number, y: number) => {
  sheet.text(nameX, y, name);
  sheet.text(valueX, y, value);
};

const signedList = (items: readonly { text: string; amount: number }[]) => items.reduce((sum, entry) => sum + entry.amount, 0);

export const FINANCE: Form[] = [
  form(
    'option_payoff',
    'option ("call" or "put"), position ("long" or "short"), strike, premium. Ids: chart, payoff, breakeven, strike',
    z.strictObject({ option: z.enum(['call', 'put']), position: z.enum(['long', 'short']), strike: positive, premium: positive }),
    { option: 'call', position: 'long', strike: 100, premium: 5 },
    args => {
      const sheet = new Sheet('option');
      const span = Math.max(args.strike * 0.5, args.premium * 3);
      const xs = [Math.max(0, args.strike - span), args.strike, args.strike + span];
      const profits = xs.map(x => optionProfit(args, x));
      const breakeven = optionBreakeven(args);
      sheet.headline(`${args.position === 'long' ? 'Long' : 'Short'} ${args.option}: strike ${money(args.strike)}, premium ${money(args.premium)}`);
      let axes!: ReturnType<Sheet['axes']>;
      const xRange: [number, number] = [xs[0], xs[2]];
      const yRange = range(profits, true);
      sheet.section('chart', 'auxiliary', () => {
        axes = sheet.axes(FULL_CHART, xRange, yRange, 'Price at expiry', 'Profit');
        sheet.plot(axes, [[xs[0], 0], [xs[2], 0]], GREY);
      });
      sheet.plot(axes, xs.map((x, i) => [x, profits[i]]), args.position === 'long' ? GREEN : RED, false, 'payoff', 'step');
      const breakevenSide = breakeven >= args.strike ? 'right' : 'left';
      sheet.section('strike', 'step', () => {
        sheet.guide(axes, [args.strike, yRange[0]], [args.strike, yRange[1]]);
        const [x, y] = dataToBoard(axes, [args.strike, yRange[0]]);
        sheet.beside(x, y - 3, `Strike ${money(args.strike)}`, breakevenSide === 'right' ? 'left' : 'right');
      }, 'strike');
      sheet.section('breakeven', 'step', () => {
        sheet.guide(axes, [breakeven, yRange[0]], [breakeven, yRange[1]], AMBER);
        const [x, y] = dataToBoard(axes, [breakeven, yRange[1]]);
        sheet.beside(x, y + 3, `Breakeven ${money(breakeven)}`, breakevenSide);
      }, 'breakeven');
      return sheet.result();
    },
  ),
  form(
    'cash_flows',
    'flows (one per year, starting now; money out is negative), rate (percent). Ids: flows, present_values, npv',
    z.strictObject({ flows: z.array(amount).min(2).max(12), rate }),
    { flows: [-1000, 300, 400, 500], rate: 8 },
    args => {
      const sheet = new Sheet('cash');
      const labels = args.flows.map((_, year) => (year === 0 ? 'Now' : `Yr ${year}`));
      const irr = internalRate(args.flows);
      sheet.add({ id: 'flows', kind: 'bars', x: 80, y: 27, width: 150, height: 37, color: BLUE, labels, values: args.flows, yLabel: 'Cash flow' });
      sheet.add({ id: 'present_values', kind: 'bars', x: 80, y: 67, width: 150, height: 37, color: GREEN, labels, values: args.flows.map((flow, year) => presentValue(flow, args.rate, year)), yLabel: 'Present value' }, 'step');
      sheet.headline(`NPV at ${percent(args.rate)}: ${money(netPresentValue(args.flows, args.rate))}${irr === undefined ? '' : `   IRR: ${percent(irr)}`}`, 'npv', 'step');
      return sheet.result();
    },
  ),
  form(
    'compound_growth',
    'principal, rates (1 to 4 percents to compare), years, and optionally contribution (added yearly). Ids: chart, growth0, growth1 and so on',
    z.strictObject({ principal: positive, rates: z.array(rate).min(1).max(4), years: z.number().int().min(1).max(60), contribution: amount.optional() }),
    { principal: 1000, rates: [4, 8], years: 30 },
    args => {
      const sheet = new Sheet('growth');
      const values = args.rates.map(r => compounded(args.principal, r, args.years, args.contribution));
      sheet.headline(`${money(args.principal)} over ${args.years} years`);
      const axes = sheet.axes(LEGEND_CHART, [0, args.years], range(values, true), 'Years', 'Value', 'chart');
      args.rates.forEach((r, index) => {
        const points = Array.from({ length: args.years + 1 }, (_, year) => [year, compounded(args.principal, r, year, args.contribution)] as [number, number]);
        sheet.plot(axes, points, PALETTE[index], true, `growth${index}`, 'step');
      });
      sheet.legend(args.rates.map((r, index) => ({ color: PALETTE[index], text: `${percent(r)}: ${money(values[index])}` })));
      return sheet.result();
    },
  ),
  form(
    'amortization',
    'principal, rate (annual percent), years. Ids: chart, interest, principal, crossover',
    z.strictObject({ principal: positive, rate, years: z.number().int().min(1).max(40) }),
    { principal: 300000, rate: 6, years: 30 },
    args => {
      const sheet = new Sheet('loan');
      const years = amortize(args.principal, args.rate, args.years);
      const payment = monthlyPayment(args.principal, args.rate, args.years);
      const total = years.reduce((sum, year) => sum + year.interest, 0);
      sheet.headline(`Payment ${money(payment)} a month. Total interest ${money(total)}`);
      const highest = years.flatMap(year => [year.interest, year.principal]);
      const yRange = range(highest, true);
      const axes = sheet.axes(LEGEND_CHART, [1, Math.max(2, args.years)], yRange, 'Year', 'Paid that year', 'chart');
      const line = (key: 'interest' | 'principal') => years.map((year, index) => [index + 1, year[key]] as [number, number]);
      const solo = (points: [number, number][]) => (points.length > 1 ? points : [points[0], [2, points[0][1]] as [number, number]]);
      sheet.plot(axes, solo(line('interest')), RED, true, 'interest', 'step');
      sheet.plot(axes, solo(line('principal')), GREEN, true, 'principal', 'step');
      sheet.legend([{ color: RED, text: 'Interest' }, { color: GREEN, text: 'Principal' }]);
      const crossing = years.findIndex(year => year.principal > year.interest);
      if (crossing > 0) {
        sheet.section('crossover', 'step', () => {
          sheet.guide(axes, [crossing + 1, yRange[0]], [crossing + 1, yRange[1]], AMBER);
          const [x, y] = dataToBoard(axes, [crossing + 1, yRange[1]]);
          sheet.beside(x, y + 3, `Principal overtakes interest in year ${crossing + 1}`, crossing + 1 > args.years / 2 ? 'left' : 'right');
        }, 'crossover');
      }
      return sheet.result();
    },
  ),
  form(
    'supply_demand',
    'shift ("none", "demand_up", "demand_down", "supply_up" or "supply_down"; supply_up means more is supplied), and optionally good. Ids: demand, supply, equilibrium (the starting point only), shift (the moved curve together with the new point)',
    z.strictObject({ shift: z.enum(['none', 'demand_up', 'demand_down', 'supply_up', 'supply_down']), good: label.optional() }),
    { shift: 'demand_up', good: 'Coffee' },
    args => {
      const sheet = new Sheet('market');
      sheet.headline(args.good ? `The market for ${args.good}` : 'Supply and demand');
      const axes = sheet.axes(FULL_CHART, [0, 12], [0, 12], 'Quantity', 'Price', 'market_axes');
      const demand = (shift: number): [number, number][] => [[0, 10 + shift], [10 + shift, 0]];
      const supply = (shift: number): [number, number][] => [[Math.max(0, -shift), Math.max(0, shift)], [Math.min(12, 12 - shift), Math.min(12, 12 + shift)]];
      const curveLabel = (x: number, y: number, name: string) => {
        const [bx, by] = dataToBoard(axes, [x, y]);
        sheet.text(bx + 4, by, name, 'medium');
      };
      const mark = (quantity: number, price: number, color: string, id?: string) => {
        sheet.guide(axes, [quantity, 0], [quantity, price]);
        sheet.guide(axes, [0, price], [quantity, price]);
        const [x, y] = dataToBoard(axes, [quantity, price]);
        sheet.dot(x, y, color, 1.5, id);
      };
      sheet.section('demand', 'auxiliary', () => {
        sheet.plot(axes, demand(0), BLUE);
        curveLabel(9.2, 0.8, 'D');
      }, 'demand');
      sheet.section('supply', 'auxiliary', () => {
        sheet.plot(axes, supply(0), RED);
        curveLabel(11.3, 11.3, 'S');
      }, 'supply');
      const base = equilibrium(0, 0);
      sheet.section('equilibrium', 'step', () => mark(base.quantity, base.price, AMBER), 'equilibrium');
      if (args.shift !== 'none') {
        const [demandShift, supplyShift] = SHIFTS[args.shift];
        const moved = equilibrium(demandShift, supplyShift);
        sheet.section('shift', 'step', () => {
          if (demandShift) {
            sheet.plot(axes, demand(demandShift), TEAL);
            curveLabel(9.2 + demandShift, 0.8, "D'");
          } else {
            sheet.plot(axes, supply(supplyShift), PURPLE);
            curveLabel(Math.min(11.3, 11.3 - supplyShift), Math.min(11.3, 11.3 + supplyShift), "S'");
          }
          mark(moved.quantity, moved.price, GREEN);
          const says = (name: string, change: number) => `${name} ${change > 0 ? 'rises' : change < 0 ? 'falls' : 'holds'}`;
          const [noteX, noteY] = dataToBoard(axes, [6, 11.4]);
          sheet.text(noteX, noteY, `${says('Price', moved.price - base.price)}, ${says('quantity', moved.quantity - base.quantity).toLowerCase()}`, 'medium');
        }, 'shift');
      }
      return sheet.result();
    },
  ),
  form(
    'yield_curve',
    'points ([years to maturity, yield percent], 2 to 12 of them). Ids: chart, curve',
    z.strictObject({ points: z.array(z.tuple([z.number().finite().positive().max(100), z.number().finite().min(-20).max(100)])).min(2).max(12) }),
    { points: [[0.25, 4.2], [2, 4.4], [5, 4.6], [10, 4.9], [30, 5.2]] },
    args => {
      const sheet = new Sheet('yield');
      const points = [...args.points].sort((a, b) => a[0] - b[0]);
      const spread = points[points.length - 1][1] - points[0][1];
      sheet.headline(`${Math.abs(spread) < 0.25 ? 'Flat' : spread > 0 ? 'Normal' : 'Inverted'} yield curve (long minus short: ${spread.toFixed(2)} points)`);
      const axes = sheet.axes(FULL_CHART, [0, points[points.length - 1][0] * 1.04], range(points.map(point => point[1]), false, 0.3), 'Years to maturity', 'Yield (%)', 'chart');
      sheet.plot(axes, points, BLUE, true, 'curve');
      for (const point of points) {
        const [x, y] = dataToBoard(axes, point);
        sheet.dot(x, y, AMBER, 1.1);
      }
      return sheet.result();
    },
  ),
  form(
    't_accounts',
    'accounts (1 to 3, each with name, debits and credits, which are lists of {text, amount}). Ids: account0 and so on',
    z.strictObject({ accounts: z.array(z.strictObject({ name: label, debits: z.array(item).max(7), credits: z.array(item).max(7) })).min(1).max(3) }),
    { accounts: [{ name: 'Cash', debits: [{ text: 'Sale', amount: 500 }], credits: [{ text: 'Rent', amount: 200 }] }] },
    args => {
      const sheet = new Sheet('tacct');
      const width = 150 / args.accounts.length;
      args.accounts.forEach((account, index) => {
        const center = 5 + width * (index + 0.5);
        const half = width / 2 - 4;
        const quarter = half / 2;
        sheet.section(`account${index}`, 'step', () => {
          sheet.text(center, 11, clip(account.name, Math.floor(width / 2.2)), args.accounts.length > 1 ? 'medium' : 'large');
          sheet.line([center - half, 18], [center + half, 18], WHITE);
          sheet.line([center, 18], [center, 72], WHITE);
          sheet.text(center - quarter, 22, 'Debit');
          sheet.text(center + quarter, 22, 'Credit');
          const room = Math.floor(half / 1.7);
          const entries = (list: typeof account.debits, x: number) => list.forEach((entry, row) => {
            const value = money(entry.amount);
            sheet.text(x, 29 + row * 6, `${clip(entry.text, Math.max(4, room - value.length - 1))} ${value}`);
          });
          entries(account.debits, center - quarter);
          entries(account.credits, center + quarter);
          const balance = signedList(account.debits) - signedList(account.credits);
          sheet.text(center, 79, `Balance ${money(Math.abs(balance))} ${balance >= 0 ? 'debit' : 'credit'}`, 'medium');
        }, account.name);
      });
      return sheet.result();
    },
  ),
  form(
    'balance_sheet',
    'assets, liabilities, equity (lists of {text, amount}). Ids: assets, liabilities, equity, check',
    z.strictObject({ assets: z.array(item).min(1).max(8), liabilities: z.array(item).max(5), equity: z.array(item).min(1).max(3) }),
    { assets: [{ text: 'Cash', amount: 300 }, { text: 'Equipment', amount: 700 }], liabilities: [{ text: 'Loan', amount: 400 }], equity: [{ text: 'Owner equity', amount: 600 }] },
    args => {
      const sheet = new Sheet('balance');
      const assets = signedList(args.assets);
      const claims = signedList(args.liabilities) + signedList(args.equity);
      const gap = assets - claims;
      const entries = (title: string, list: typeof args.assets, nameX: number, valueX: number, top: number): number => {
        sheet.text((nameX + valueX) / 2, top, title, 'medium');
        list.forEach((entry, index) => row(sheet, clip(entry.text, 30), money(entry.amount), nameX, valueX, top + 7 + index * 6));
        return top + 7 + list.length * 6;
      };
      sheet.section('assets', 'step', () => {
        const end = entries('Assets', args.assets, 26, 62, 14);
        sheet.line([10, end], [76, end], WHITE);
        row(sheet, 'Total', money(assets), 26, 62, end + 4);
      }, 'assets');
      let bottom = 14;
      sheet.section('liabilities', 'step', () => {
        bottom = entries('Liabilities', args.liabilities, 104, 140, 14);
      }, 'liabilities');
      sheet.section('equity', 'step', () => {
        const end = entries('Equity', args.equity, 104, 140, bottom + 4);
        sheet.line([88, end], [154, end], WHITE);
        row(sheet, 'Total', money(claims), 104, 140, end + 4);
      }, 'equity');
      sheet.headline(Math.abs(gap) < 0.005 ? `Balanced: assets = liabilities + equity = ${money(assets)}` : `Does not balance: off by ${money(Math.abs(gap))}`, 'check', 'step');
      return sheet.result();
    },
  ),
  form(
    'waterfall',
    'start ({text, amount}), changes (list of {text, amount}, negative for costs), and optionally end (a name for the result). Ids: bar0, bar1 and so on, in order',
    z.strictObject({ start: item, changes: z.array(item).min(1).max(9), end: label.optional() }),
    { start: { text: 'Revenue', amount: 1000 }, changes: [{ text: 'Costs', amount: -600 }, { text: 'Tax', amount: -100 }], end: 'Net income' },
    args => {
      const sheet = new Sheet('fall');
      const levels = [args.start.amount];
      for (const change of args.changes) levels.push(levels[levels.length - 1] + change.amount);
      const result = levels[levels.length - 1];
      const [low, high] = range(levels, true, 0.05);
      const top = 14;
      const bottom = 74;
      const yOf = (value: number) => bottom - ((value - low) / (high - low || 1)) * (bottom - top);
      const count = args.changes.length + 2;
      const slot = 150 / count;
      sheet.headline(`${args.start.text} to ${args.end ?? 'result'}: ${money(result)}`);
      sheet.line([5, yOf(0)], [155, yOf(0)], GREY);
      const bar = (index: number, from: number, to: number, color: string, name: string, value: number) => {
        const x = 5 + slot * (index + 0.5);
        const upper = Math.min(yOf(from), yOf(to));
        const height = Math.max(0.8, Math.abs(yOf(from) - yOf(to)));
        sheet.section(`bar${index}`, 'step', () => {
          sheet.box(x, upper + height / 2, slot * 0.7, height, color);
          sheet.text(x, upper - 2.6, money(value));
          sheet.text(x, 80, clip(name, Math.floor(slot / 1.5)));
        }, name);
      };
      bar(0, 0, args.start.amount, BLUE, args.start.text, args.start.amount);
      args.changes.forEach((change, index) => bar(index + 1, levels[index], levels[index + 1], change.amount >= 0 ? GREEN : RED, change.text, change.amount));
      bar(count - 1, 0, result, AMBER, args.end ?? 'Result', result);
      return sheet.result();
    },
  ),
  form(
    'efficient_frontier',
    'a and b ({text, return, risk}, both percents), correlation (-1 to 1). Ids: chart, frontier, asset_a, asset_b, minimum',
    z.strictObject({
      a: z.strictObject({ text: label, return: rate, risk: z.number().finite().positive().max(200) }),
      b: z.strictObject({ text: label, return: rate, risk: z.number().finite().positive().max(200) }),
      correlation: z.number().finite().min(-1).max(1),
    }),
    { a: { text: 'Stocks', return: 10, risk: 18 }, b: { text: 'Bonds', return: 4, risk: 6 }, correlation: 0.2 },
    args => {
      const sheet = new Sheet('frontier');
      const point = (weight: number): [number, number] => [portfolioVolatility(weight, args.a.risk, args.b.risk, args.correlation), weight * args.a.return + (1 - weight) * args.b.return];
      const curve = Array.from({ length: 41 }, (_, index) => point(index / 40));
      const best = minimumVarianceWeight(args.a.risk, args.b.risk, args.correlation);
      sheet.headline(`Lowest risk: ${Math.round(best * 100)}% ${args.a.text}, ${Math.round((1 - best) * 100)}% ${args.b.text}`);
      const axes = sheet.axes(FULL_CHART, [0, Math.max(args.a.risk, args.b.risk) * 1.25], range(curve.map(entry => entry[1]), false, 0.35), 'Risk (%)', 'Return (%)', 'chart');
      sheet.plot(axes, curve, BLUE, true, 'frontier');
      const mark = (at: [number, number], id: string, name: string, color: string, side: 'left' | 'right' = 'right') => sheet.section(id, id === 'minimum' ? 'step' : 'auxiliary', () => {
        const [x, y] = dataToBoard(axes, at);
        sheet.dot(x, y, color, 1.6);
        const roomOnLeft = x - name.length * 1.6 - 3 > chartFrame(axes).left;
        if (side === 'right' || roomOnLeft) sheet.beside(x, y - 2.5, name, side, 2);
        else sheet.beside(x, y + 3.5, name, 'right', 2);
      }, name);
      mark(point(1), 'asset_a', args.a.text, GREEN);
      mark(point(0), 'asset_b', args.b.text, RED);
      mark(point(best), 'minimum', 'Lowest risk', AMBER, 'left');
      return sheet.result();
    },
  ),
  form(
    'bond_price',
    'face, coupon (percent), years, and optionally yield (percent, to mark a point). Ids: chart, curve, par, marker',
    z.strictObject({ face: positive, coupon: rate, years: z.number().int().min(1).max(50), yield: rate.optional() }),
    { face: 1000, coupon: 5, years: 10, yield: 7 },
    args => {
      const sheet = new Sheet('bond');
      const end = Math.max(args.coupon * 2.2, (args.yield ?? 0) * 1.4, 4);
      const curve = Array.from({ length: 41 }, (_, index) => {
        const y = (index / 40) * end;
        return [y, bondPrice(args.face, args.coupon, args.years, y)] as [number, number];
      });
      const axes = sheet.axes(FULL_CHART, [0, end], range(curve.map(entry => entry[1]), false, 0.15), 'Yield (%)', 'Price', 'chart');
      sheet.plot(axes, curve, BLUE, true, 'curve');
      sheet.section('par', 'step', () => {
        sheet.guide(axes, [0, args.face], [args.coupon, args.face]);
        const [x, y] = dataToBoard(axes, [args.coupon, args.face]);
        sheet.dot(x, y, GREEN, 1.5);
        sheet.text(x + 16, y - 3, `Par ${money(args.face)} at ${percent(args.coupon)}`);
      }, 'par');
      if (args.yield !== undefined) {
        const price = bondPrice(args.face, args.coupon, args.years, args.yield);
        const kind = price > args.face + 0.005 ? 'a premium' : price < args.face - 0.005 ? 'a discount' : 'par';
        sheet.headline(`${args.years}-year bond, ${percent(args.coupon)} coupon`);
        sheet.section('marker', 'step', () => {
          const [x, y] = dataToBoard(axes, [args.yield!, price]);
          sheet.dot(x, y, AMBER, 1.6);
          sheet.beside(x, y - 3, `${money(price)} at ${percent(args.yield!)}: ${kind === 'par' ? 'par' : kind}`);
        }, 'marker');
      } else {
        sheet.headline(`${args.years}-year bond, ${percent(args.coupon)} coupon`);
      }
      return sheet.result();
    },
  ),
  form(
    'break_even',
    'fixed (costs), price (per unit), variable (cost per unit). Ids: chart, revenue, cost, point',
    z.strictObject({ fixed: positive, price: positive, variable: z.number().finite().min(0).max(1e11) }).refine(args => args.price > args.variable),
    { fixed: 10000, price: 50, variable: 30 },
    args => {
      const sheet = new Sheet('even');
      const units = breakEvenUnits(args.fixed, args.price, args.variable);
      const end = units * 2;
      const value = units * args.price;
      sheet.headline(`Fixed costs ${money(args.fixed)}, ${money(args.price - args.variable)} earned per unit`);
      const axes = sheet.axes(FULL_CHART, [0, end], [0, end * args.price * 1.08], 'Units sold', 'Dollars', 'chart');
      sheet.plot(axes, [[0, 0], [end, end * args.price]], GREEN, false, 'revenue');
      sheet.plot(axes, [[0, args.fixed], [end, args.fixed + end * args.variable]], RED, false, 'cost', 'step');
      const named = (x: number, y: number, text: string) => {
        const [bx, by] = dataToBoard(axes, [x, y]);
        sheet.text(bx, by, text, 'medium');
      };
      named(end * 0.22, end * args.price * 0.72, 'Loss on the left');
      named(end * 0.8, end * args.price * 0.3, 'Profit on the right');
      sheet.section('point', 'step', () => {
        sheet.guide(axes, [units, 0], [units, value], AMBER);
        const [x, y] = dataToBoard(axes, [units, value]);
        sheet.dot(x, y, AMBER, 1.6);
        sheet.beside(x, y - 3, `Breaks even at ${Math.ceil(units).toLocaleString('en-US')} units, ${money(value)}`, 'left', 2);
      }, 'point');
      return sheet.result();
    },
  ),
];
