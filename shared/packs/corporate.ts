import { z } from 'zod';
import { dataToBoard } from '../diagram';
import { AMBER, BLUE, GREEN, GREY, PALETTE, PURPLE, RED, Sheet, TEAL, WHITE, clip, money, percent, range } from './kit';
import { form, label, type Form } from './form';

const amount = z.number().finite().min(-1e11).max(1e11);
const positive = z.number().finite().positive().max(1e11);
const nonNegative = z.number().finite().min(0).max(1e11);
const rate = z.number().finite().min(0).max(100);
const item = z.strictObject({ text: label, amount });

// ---- The math. Exported so tests can check it against known answers.
// Conventions: annual periods, cash flows at year end, rates given as percents.

export interface Dcf {
  pvFlows: number[];
  pvExplicit: number;
  terminal: number;
  pvTerminal: number;
  enterprise: number;
  equity?: number;
  perShare?: number;
}

/** Discounted cash flow: year-end flows at the WACC, plus a terminal value at the last year (Gordon growth or exit multiple of the last flow). */
export function dcf(flows: readonly number[], waccPercent: number, terminal: { growth: number } | { multiple: number }, netDebt?: number, shares?: number): Dcf {
  const w = waccPercent / 100;
  const last = flows[flows.length - 1];
  const tv = 'multiple' in terminal ? last * terminal.multiple : (last * (1 + terminal.growth / 100)) / (w - terminal.growth / 100);
  const pvFlows = flows.map((flow, index) => flow / (1 + w) ** (index + 1));
  const pvExplicit = pvFlows.reduce((sum, value) => sum + value, 0);
  const pvTerminal = tv / (1 + w) ** flows.length;
  const enterprise = pvExplicit + pvTerminal;
  const equity = netDebt === undefined && shares === undefined ? undefined : enterprise - (netDebt ?? 0);
  return { pvFlows, pvExplicit, terminal: tv, pvTerminal, enterprise, ...(equity === undefined ? {} : { equity }), ...(equity !== undefined && shares ? { perShare: equity / shares } : {}) };
}

export interface Wacc {
  equityWeight: number;
  debtWeight: number;
  afterTaxDebt: number;
  equityPart: number;
  debtPart: number;
  wacc: number;
}

/** WACC = E/V x Ke + D/V x Kd x (1 - t). Weights come from market values. */
export function waccOf(equity: number, debt: number, costEquity: number, costDebt: number, taxPercent: number): Wacc {
  const value = equity + debt;
  const equityWeight = equity / value;
  const debtWeight = debt / value;
  const afterTaxDebt = costDebt * (1 - taxPercent / 100);
  const equityPart = equityWeight * costEquity;
  const debtPart = debtWeight * afterTaxDebt;
  return { equityWeight, debtWeight, afterTaxDebt, equityPart, debtPart, wacc: equityPart + debtPart };
}

export interface Statement {
  revenue: number;
  cogs: number;
  gross: number;
  opex: number;
  ebitda: number;
  da: number;
  ebit: number;
  interest: number;
  pretax: number;
  tax: number;
  net: number;
}

/** Income statement subtotals. Tax is the rate times pre-tax profit, and zero when there is a loss (no carry-back). */
export function incomeStatement(revenue: number, cogs: number, opex: number, da: number, interest: number, taxPercent: number): Statement {
  const gross = revenue - cogs;
  const ebitda = gross - opex;
  const ebit = ebitda - da;
  const pretax = ebit - interest;
  const tax = Math.max(0, pretax) * (taxPercent / 100);
  return { revenue, cogs, gross, opex, ebitda, da, ebit, interest, pretax, tax, net: pretax - tax };
}

/** Cash flow statement, indirect method: CFO = net income + adjustments; ending cash = beginning + CFO + CFI + CFF. */
export function cashFlow(netIncome: number, adjustments: readonly number[], investing: number, financing: number, beginCash: number): { operating: number; change: number; ending: number } {
  const operating = netIncome + adjustments.reduce((sum, value) => sum + value, 0);
  const change = operating + investing + financing;
  return { operating, change, ending: beginCash + change };
}

export interface Statements {
  current_assets?: number;
  current_liabilities?: number;
  inventory?: number;
  receivables?: number;
  total_debt?: number;
  equity?: number;
  total_assets?: number;
  revenue?: number;
  cogs?: number;
  net_income?: number;
  ebit?: number;
  interest?: number;
}

export type Group = 'Liquidity' | 'Leverage' | 'Profitability' | 'Efficiency';
export interface Ratio {
  key: string;
  group: Group;
  name: string;
  value: number;
  text: string;
  hint: string;
  status: 'good' | 'ok' | 'poor';
}

const times = (value: number) => `${Number(value.toFixed(2))}x`;
const pct = (value: number) => `${Number(value.toFixed(1))}%`;
const grade = (value: number, good: number, ok: number, lowerIsBetter = false): Ratio['status'] => {
  const sign = lowerIsBetter ? -1 : 1;
  return sign * value >= sign * good ? 'good' : sign * value >= sign * ok ? 'ok' : 'poor';
};

/** The standard textbook ratios, each computed only when its inputs are given (and the denominator is positive). */
export function financialRatios(s: Statements): Ratio[] {
  const out: Ratio[] = [];
  const add = (key: string, group: Group, name: string, value: number | undefined, text: (value: number) => string, hint: string, status: (value: number) => Ratio['status']) => {
    if (value !== undefined && Number.isFinite(value)) out.push({ key, group, name, value, text: text(value), hint, status: status(value) });
  };
  const ratio = (top: number | undefined, bottom: number | undefined, scale = 1) => (top === undefined || bottom === undefined || bottom <= 0 ? undefined : (top / bottom) * scale);
  const quickTop = s.current_assets === undefined || s.inventory === undefined ? undefined : s.current_assets - s.inventory;
  const grossProfit = s.revenue === undefined || s.cogs === undefined ? undefined : s.revenue - s.cogs;
  add('current_ratio', 'Liquidity', 'Current ratio', ratio(s.current_assets, s.current_liabilities), times, 'Healthy: 1.5 to 3', v => (v >= 1.5 && v <= 3 ? 'good' : v >= 1 ? 'ok' : 'poor'));
  add('quick_ratio', 'Liquidity', 'Quick ratio', ratio(quickTop, s.current_liabilities), times, 'Healthy: above 1', v => grade(v, 1, 0.7));
  add('debt_to_equity', 'Leverage', 'Debt to equity', ratio(s.total_debt, s.equity), times, 'Healthy: under 1', v => grade(v, 1, 2, true));
  add('debt_ratio', 'Leverage', 'Debt to assets', ratio(s.total_debt, s.total_assets), times, 'Healthy: under 0.5', v => grade(v, 0.5, 0.7, true));
  add('interest_cover', 'Leverage', 'Interest cover', ratio(s.ebit, s.interest), times, 'Healthy: above 3', v => grade(v, 3, 1.5));
  add('gross_margin', 'Profitability', 'Gross margin', ratio(grossProfit, s.revenue, 100), pct, 'Healthy: above 40%', v => grade(v, 40, 20));
  add('net_margin', 'Profitability', 'Net margin', ratio(s.net_income, s.revenue, 100), pct, 'Healthy: above 10%', v => grade(v, 10, 5));
  add('roa', 'Profitability', 'Return on assets', ratio(s.net_income, s.total_assets, 100), pct, 'Healthy: above 5%', v => grade(v, 5, 2));
  add('roe', 'Profitability', 'Return on equity', ratio(s.net_income, s.equity, 100), pct, 'Healthy: above 15%', v => grade(v, 15, 8));
  add('asset_turnover', 'Efficiency', 'Asset turnover', ratio(s.revenue, s.total_assets), times, 'Healthy: above 1', v => grade(v, 1, 0.5));
  add('inventory_turnover', 'Efficiency', 'Inventory turnover', ratio(s.cogs, s.inventory), times, 'Healthy: above 6', v => grade(v, 6, 3));
  add('receivables_turnover', 'Efficiency', 'Receivables turnover', ratio(s.revenue, s.receivables), times, 'Healthy: above 8', v => grade(v, 8, 5));
  return out;
}

/** DuPont: ROE = net margin x asset turnover x equity multiplier (all as plain ratios; ROE as a fraction). */
export function dupont(netIncome: number, revenue: number, assets: number, equity: number): { margin: number; turnover: number; multiplier: number; roe: number } {
  const margin = netIncome / revenue;
  const turnover = revenue / assets;
  const multiplier = assets / equity;
  return { margin, turnover, multiplier, roe: margin * turnover * multiplier };
}

export interface CapitalInputs {
  /** Unlevered cost of capital, percent. */
  unlevered: number;
  /** Base pre-tax cost of debt, percent. */
  debt: number;
  tax: number;
  /** Distress cost parameter, percent. */
  distress: number;
}

/**
 * Simplified trade-off model, with L = debt / value:
 *   WACC(L) = Ku (1 - t L) + c L^2     (Modigliani-Miller with taxes, plus an expected distress cost c L^2)
 *   Kd(L)   = kd + 2 c L^2             (lenders charge more as leverage rises)
 *   Ke(L)   = (WACC - L Kd (1 - t)) / (1 - L)   (whatever is left for the shareholders)
 */
export function capitalCosts(leverage: number, p: CapitalInputs): { wacc: number; debt: number; afterTaxDebt: number; equity: number } {
  const wacc = p.unlevered * (1 - (p.tax / 100) * leverage) + p.distress * leverage * leverage;
  const debt = p.debt + 2 * p.distress * leverage * leverage;
  const afterTaxDebt = debt * (1 - p.tax / 100);
  const equity = leverage >= 1 ? Number.POSITIVE_INFINITY : (wacc - leverage * afterTaxDebt) / (1 - leverage);
  return { wacc, debt, afterTaxDebt, equity };
}

/** The debt / value that gives the lowest WACC, searched in steps of 0.1% up to 80% (the edge of the chart). */
export function optimalLeverage(p: CapitalInputs): number {
  let best = 0;
  for (let i = 1; i <= 800; i++) if (capitalCosts(i / 1000, p).wacc < capitalCosts(best, p).wacc - 1e-12) best = i / 1000;
  return best;
}

export interface Round {
  text: string;
  investment: number;
  pre_money: number;
  /** New options created in this round, as a percent of the post-money company (they dilute everyone before the round). */
  pool?: number;
}

export interface Stage {
  name: string;
  /** Ownership by class, in percent, summing to 100. */
  holders: number[];
  raised?: number;
  pre?: number;
  post?: number;
}

/** Ownership after each round. Classes: founders, option pool (only if used), then each round's investors. */
export function dilution(rounds: readonly Round[], initialPool = 0): { classes: string[]; stages: Stage[] } {
  const hasPool = initialPool > 0 || rounds.some(round => (round.pool ?? 0) > 0);
  const classes = ['Founders', ...(hasPool ? ['Option pool'] : []), ...rounds.map(round => round.text)];
  const stages: Stage[] = [];
  let holders = [100 - initialPool, ...(hasPool ? [initialPool] : []), ...rounds.map(() => 0)];
  stages.push({ name: 'Founding', holders });
  rounds.forEach((round, index) => {
    const post = round.pre_money + round.investment;
    const bought = (round.investment / post) * 100;
    const added = round.pool ?? 0;
    const factor = 1 - bought / 100 - added / 100;
    holders = holders.map(share => share * factor);
    if (hasPool) holders[1] += added;
    holders[classes.length - rounds.length + index] = bought;
    stages.push({ name: round.text, holders, raised: round.investment, pre: round.pre_money, post });
  });
  return { classes, stages };
}

/** Cash conversion cycle in days: DIO + DSO - DPO. */
export const cashCycle = (dio: number, dso: number, dpo: number) => dio + dso - dpo;

export type Method = 'straight_line' | 'double_declining' | 'sum_of_years';

/** Book value at the end of each year 0..life. Double-declining never goes below salvage (and does not switch to straight-line). */
export function bookValues(method: Method, cost: number, salvage: number, life: number): number[] {
  const values = [cost];
  const base = cost - salvage;
  for (let year = 1; year <= life; year++) {
    const before = values[year - 1];
    let expense: number;
    if (method === 'straight_line') expense = base / life;
    else if (method === 'double_declining') expense = Math.max(0, Math.min(before * (2 / life), before - salvage));
    else expense = (base * (life - year + 1)) / ((life * (life + 1)) / 2);
    values.push(before - expense);
  }
  return values;
}

// ---- Drawing helpers.

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const textWidth = (text: string) => text.length * 1.57;

/** Two coloured labels under a bar, one at each end. */
function tags(sheet: Sheet, y: number, left: { text: string; color: string }, right: { text: string; color: string }): void {
  const a = clip(left.text, 44);
  const b = clip(right.text, 44);
  sheet.box(11, y, 2, 2, left.color);
  sheet.text(14 + textWidth(a) / 2, y, a);
  sheet.box(149, y, 2, 2, right.color);
  sheet.text(146 - textWidth(b) / 2, y, b);
}

/** A bar across the board split in two, in proportion to the (positive parts of the) values. */
function split(sheet: Sheet, y: number, height: number, a: { value: number; color: string }, b: { value: number; color: string }): void {
  const pa = Math.max(0, a.value);
  const pb = Math.max(0, b.value);
  const total = pa + pb;
  const wa = Math.max(0.6, total > 0 ? (140 * pa) / total : 70);
  const wb = Math.max(0.6, total > 0 ? (140 * pb) / total : 70);
  sheet.box(10 + wa / 2, y, wa, height, a.color);
  sheet.box(150 - wb / 2, y, wb, height, b.color);
}

/** A line of text centred on the board that wraps only when it is really long. */
function note(sheet: Sheet, y: number, text: string, size: 'small' | 'medium' = 'small'): void {
  sheet.add({ kind: 'text', x: 80, y, color: WHITE, text: clip(text, 120), size, width: 150 });
}

/** A label above the middle of a span, kept on the board. */
function above(sheet: Sheet, from: number, to: number, y: number, text: string): void {
  const shown = clip(text, 60);
  sheet.text(clamp((from + to) / 2, 5 + textWidth(shown) / 2, 155 - textWidth(shown) / 2), y, shown);
}

interface Bar {
  name: string;
  start: number;
  end: number;
  color: string;
  text: string;
  note?: string;
}

const CASCADE_BOTTOM = 68;

/** One bar of a cascading waterfall, with its value, an optional note above it, its name below and a dotted link from the bar before. */
function cascadeBar(sheet: Sheet, yOf: (value: number) => number, slot: number, index: number, bar: Bar, before?: Bar): void {
  const x = 5 + slot * (index + 0.5);
  const upper = Math.min(yOf(bar.start), yOf(bar.end));
  const height = Math.max(0.8, Math.abs(yOf(bar.start) - yOf(bar.end)));
  if (before) sheet.line([x - slot * 0.65, yOf(before.end)], [x - slot * 0.35, yOf(before.end)], GREY, { dashed: true });
  sheet.box(x, upper + height / 2, slot * 0.7, height, bar.color);
  sheet.text(x, upper - 2.6, bar.text);
  if (bar.note) sheet.text(x, upper - 5.8, bar.note);
  const perLine = Math.max(4, Math.floor(slot / 1.6));
  const words = bar.name.split(' ');
  const lines = bar.name.length <= perLine || words.length < 2 ? [bar.name] : [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')];
  lines.forEach((line, row) => sheet.text(x, CASCADE_BOTTOM + 4.5 + row * 3.4, clip(line, perLine)));
}

const scaleFor = (levels: number[], top: number) => {
  const [low, high] = range(levels, true, 0.04);
  return (value: number) => CASCADE_BOTTOM - ((value - low) / (high - low || 1)) * (CASCADE_BOTTOM - top);
};

const signColor = (value: number) => (value >= 0 ? GREEN : RED);

// ---- The forms.

const SAMPLE_STATEMENTS: Statements = {
  current_assets: 500, current_liabilities: 300, inventory: 150, receivables: 100, total_debt: 400, equity: 600,
  total_assets: 1200, revenue: 2400, cogs: 1500, net_income: 180, ebit: 300, interest: 40,
};

const GROUPS: Group[] = ['Liquidity', 'Leverage', 'Profitability', 'Efficiency'];
const STATUS_COLOR = { good: GREEN, ok: AMBER, poor: RED };

const RATIO_FIELDS = {
  current_assets: nonNegative.optional(),
  current_liabilities: nonNegative.optional(),
  inventory: nonNegative.optional(),
  receivables: nonNegative.optional(),
  total_debt: nonNegative.optional(),
  equity: amount.optional(),
  total_assets: nonNegative.optional(),
  revenue: nonNegative.optional(),
  cogs: nonNegative.optional(),
  net_income: amount.optional(),
  ebit: amount.optional(),
  interest: nonNegative.optional(),
};


export const CORPORATE: Form[] = [
  form(
    'dcf_valuation',
    'flows (1-10 yearly free cash flows), wacc (percent), growth (percent, terminal) or exit_multiple, net_debt, shares. Ids: flows, terminal, ev, equity',
    z.strictObject({
      flows: z.array(amount).min(1).max(10),
      wacc: z.number().finite().min(0.1).max(60).optional(),
      growth: z.number().finite().min(-20).max(30).optional(),
      exit_multiple: z.number().finite().min(0).max(200).optional(),
      net_debt: amount.optional(),
      shares: positive.optional(),
    }).refine(args => args.exit_multiple !== undefined || (args.growth ?? 2.5) < (args.wacc ?? 10)),
    { flows: [100, 110, 121, 133, 146], wacc: 10, growth: 2.5, net_debt: 300, shares: 50 },
    args => {
      const sheet = new Sheet('dcf');
      const flows = args.flows;
      const waccPercent = args.wacc ?? 10;
      const growth = args.growth ?? 2.5;
      const result = dcf(flows, waccPercent, args.exit_multiple === undefined ? { growth } : { multiple: args.exit_multiple }, args.net_debt, args.shares);
      const years = flows.length;
      sheet.add({ id: 'flows', kind: 'bars', x: 80, y: 27, width: 150, height: 34, color: BLUE, labels: flows.map((_, index) => `Yr ${index + 1}`), values: flows, yLabel: 'Free cash flow' }, 'step');
      sheet.section('terminal', 'step', () => {
        const how = args.exit_multiple === undefined ? `growth ${percent(growth)}` : `${args.exit_multiple}x exit multiple`;
        note(sheet, 51, `Terminal value at year ${years}: ${money(result.terminal)} (${how})`);
        note(sheet, 56.5, `Discounted at ${percent(waccPercent)} WACC: ${money(result.pvTerminal)}`);
      }, 'terminal');
      sheet.section('ev', 'step', () => {
        const share = (value: number) => (result.enterprise ? ` (${Math.round((value / result.enterprise) * 100)}%)` : '');
        sheet.headline(`Enterprise value ${money(result.enterprise)}`);
        split(sheet, 66, 7, { value: result.pvExplicit, color: BLUE }, { value: result.pvTerminal, color: AMBER });
        tags(sheet, 74.5, { text: `${years === 1 ? 'Year 1' : `Years 1-${years}`}: ${money(result.pvExplicit)}${share(result.pvExplicit)}`, color: BLUE }, { text: `Terminal: ${money(result.pvTerminal)}${share(result.pvTerminal)}`, color: AMBER });
      }, 'ev');
      if (result.equity !== undefined) {
        sheet.section('equity', 'step', () => {
          const detail = [args.net_debt === undefined ? '' : `EV less net debt ${money(args.net_debt)}`, result.perShare === undefined ? '' : `${money(result.perShare)} a share`].filter(Boolean).join(', ');
          note(sheet, 81.5, `Equity value ${money(result.equity!)}`, 'medium');
          if (detail) note(sheet, 86, detail);
        }, 'equity');
      }
      return sheet.result();
    },
  ),
  form(
    'wacc',
    'equity, debt (market values), cost_equity, cost_debt (percents, pre-tax), tax_rate (percent). Ids: weights, costs, wacc',
    z.strictObject({ equity: positive, debt: nonNegative, cost_equity: rate, cost_debt: rate, tax_rate: rate.optional() }),
    { equity: 600, debt: 400, cost_equity: 12, cost_debt: 6, tax_rate: 30 },
    args => {
      const sheet = new Sheet('wacc');
      const tax = args.tax_rate ?? 25;
      const w = waccOf(args.equity, args.debt, args.cost_equity, args.cost_debt, tax);
      sheet.section('weights', 'step', () => {
        sheet.text(80, 13, 'Capital structure', 'medium');
        split(sheet, 22, 8, { value: args.equity, color: BLUE }, { value: args.debt, color: AMBER });
        tags(sheet, 29.5, { text: `Equity ${money(args.equity)} (${percent(Math.round(w.equityWeight * 1000) / 10)})`, color: BLUE }, { text: `Debt ${money(args.debt)} (${percent(Math.round(w.debtWeight * 1000) / 10)})`, color: AMBER });
      }, 'weights');
      sheet.section('costs', 'step', () => {
        sheet.text(80, 40, `Cost of equity ${percent(args.cost_equity)}`, 'medium');
        sheet.text(80, 46.5, `Debt: ${percent(args.cost_debt)} x (1 - ${percent(tax)} tax) = ${percent(Math.round(w.afterTaxDebt * 100) / 100)} after tax`, 'medium');
      }, 'costs');
      sheet.section('wacc', 'step', () => {
        sheet.headline(`WACC = ${percent(Math.round(w.wacc * 100) / 100)}`);
        sheet.text(80, 55, 'Each part is its weight times its cost', 'small');
        split(sheet, 64, 8, { value: w.equityPart, color: BLUE }, { value: w.debtPart, color: AMBER });
        tags(sheet, 71.5, { text: `Equity: ${percent(Math.round(w.equityWeight * 1000) / 10)} x ${percent(args.cost_equity)} = ${percent(Math.round(w.equityPart * 100) / 100)}`, color: BLUE }, { text: `Debt: ${percent(Math.round(w.debtWeight * 1000) / 10)} x ${percent(Math.round(w.afterTaxDebt * 100) / 100)} = ${percent(Math.round(w.debtPart * 100) / 100)}`, color: AMBER });
        sheet.text(80, 81, 'WACC = E/V x Ke + D/V x Kd x (1 - tax)');
      }, 'wacc');
      return sheet.result();
    },
  ),
  form(
    'income_statement',
    'revenue, cogs, opex (excluding D&A), da, interest (amounts), tax_rate (percent, default 25). Ids: gross, operating, bottom',
    z.strictObject({ revenue: positive, cogs: nonNegative, opex: nonNegative, da: nonNegative.optional(), interest: nonNegative.optional(), tax_rate: rate.optional() }),
    { revenue: 1000, cogs: 600, opex: 200, da: 50, interest: 30, tax_rate: 25 },
    args => {
      const sheet = new Sheet('income');
      const s = incomeStatement(args.revenue, args.cogs, args.opex, args.da ?? 0, args.interest ?? 0, args.tax_rate ?? 25);
      const margin = (value: number) => percent(Math.round((value / s.revenue) * 1000) / 10);
      const down = (name: string, from: number, value: number): Bar => ({ name, start: from, end: from - value, color: RED, text: money(-value) });
      const total = (name: string, value: number, color = TEAL, note = true): Bar => ({ name, start: 0, end: value, color, text: money(value), ...(note ? { note: margin(value) } : {}) });
      const stages: { id: string; bars: Bar[] }[] = [
        { id: 'gross', bars: [total('Revenue', s.revenue, BLUE, false), down('COGS', s.revenue, s.cogs), total('Gross profit', s.gross)] },
        { id: 'operating', bars: [down('Opex', s.gross, s.opex), total('EBITDA', s.ebitda), ...(s.da > 0 ? [down('D&A', s.ebitda, s.da), total('EBIT', s.ebit)] : [])] },
        { id: 'bottom', bars: [...(s.interest > 0 ? [down('Interest', s.ebit, s.interest)] : []), down('Taxes', s.pretax, s.tax), total('Net income', s.net, AMBER)] },
      ];
      const all = stages.flatMap(stage => stage.bars);
      const slot = 150 / all.length;
      const yOf = scaleFor(all.flatMap(bar => [bar.start, bar.end]), 19);
      sheet.headline(`Net income ${money(s.net)} on revenue ${money(s.revenue)}`);
      sheet.line([5, yOf(0)], [155, yOf(0)], GREY);
      sheet.text(80, 85.5, 'Percentages are margins: share of revenue');
      let index = 0;
      for (const stage of stages) {
        sheet.section(stage.id, 'step', () => {
          for (const bar of stage.bars) {
            cascadeBar(sheet, yOf, slot, index, bar, index > 0 ? all[index - 1] : undefined);
            index++;
          }
        }, stage.id);
      }
      return sheet.result();
    },
  ),
  form(
    'cash_flow_statement',
    'net_income, adjustments (up to 3 {text, amount}, e.g. D&A), investing, financing (net amounts), begin_cash. Ids: begin, operating, investing, financing, ending',
    z.strictObject({ net_income: amount, adjustments: z.array(item).max(3).optional(), investing: amount, financing: amount, begin_cash: nonNegative.optional() }),
    { net_income: 90, adjustments: [{ text: 'D&A', amount: 50 }, { text: 'Working capital', amount: -20 }], investing: -80, financing: 10, begin_cash: 100 },
    args => {
      const sheet = new Sheet('cashflow');
      const adjustments = args.adjustments ?? [];
      const begin = args.begin_cash ?? 0;
      const flow = cashFlow(args.net_income, adjustments.map(entry => entry.amount), args.investing, args.financing, begin);
      let level = begin;
      const delta = (name: string, value: number): Bar => {
        const bar: Bar = { name, start: level, end: level + value, color: signColor(value), text: money(value) };
        level += value;
        return bar;
      };
      const opening: Bar = { name: 'Begin cash', start: 0, end: begin, color: BLUE, text: money(begin) };
      const operating = [delta('Net income', args.net_income), ...adjustments.map(entry => delta(entry.text, entry.amount))];
      const investing = delta('Investing', args.investing);
      const financing = delta('Financing', args.financing);
      const closing: Bar = { name: 'End cash', start: 0, end: flow.ending, color: AMBER, text: money(flow.ending) };
      const all = [opening, ...operating, investing, financing, closing];
      const slot = 150 / all.length;
      const yOf = scaleFor(all.flatMap(bar => [bar.start, bar.end]), 26);
      sheet.headline(`Cash goes from ${money(begin)} to ${money(flow.ending)} (${flow.change >= 0 ? '+' : '-'}${money(Math.abs(flow.change))})`);
      sheet.line([5, yOf(0)], [155, yOf(0)], GREY);
      const draw = (id: string, bars: Bar[], first: number, extra?: () => void) => sheet.section(id, 'step', () => {
        bars.forEach((bar, offset) => cascadeBar(sheet, yOf, slot, first + offset, bar, first + offset > 0 ? all[first + offset - 1] : undefined));
        extra?.();
      }, id);
      draw('begin', [opening], 0);
      draw('operating', operating, 1, () => {
        const from = 5 + slot * 1.05;
        const to = 5 + slot * (operating.length + 0.95);
        sheet.line([from, 17], [to, 17], PURPLE);
        above(sheet, from, to, 13.5, `Operating cash flow ${money(flow.operating)}`);
      });
      draw('investing', [investing], 1 + operating.length);
      draw('financing', [financing], 2 + operating.length);
      draw('ending', [closing], 3 + operating.length);
      return sheet.result();
    },
  ),
  form(
    'financial_ratios',
    'statement amounts, any of current_assets, current_liabilities, inventory, receivables, total_debt, equity, total_assets, revenue, cogs, net_income, ebit, interest. Ids: liquidity, leverage, profitability, efficiency',
    z.strictObject(RATIO_FIELDS).refine(args => financialRatios(args).length > 0),
    { ...SAMPLE_STATEMENTS },
    args => {
      const sheet = new Sheet('ratio');
      const ratios = financialRatios(args);
      const groups = GROUPS.filter(group => ratios.some(entry => entry.group === group));
      const width = Math.min(46, 150 / groups.length - 3);
      sheet.headline('Financial ratios');
      note(sheet, 86.5, 'Rules of thumb; healthy ranges differ by industry');
      groups.forEach((group, column) => {
        const x = 80 + (column - (groups.length - 1) / 2) * (width + 3);
        sheet.section(group.toLowerCase(), 'step', () => {
          sheet.text(x, 13.5, group, 'medium');
          ratios.filter(entry => entry.group === group).forEach((entry, row) => {
            const y = 26 + row * 15.5;
            sheet.box(x, y, width, 14, '#2C3542');
            sheet.box(x - width / 2 + 0.7, y, 1.4, 14, STATUS_COLOR[entry.status]);
            sheet.text(x + 0.7, y - 4.6, clip(entry.name, Math.floor((width - 3) / 1.57)));
            sheet.text(x + 0.7, y, entry.text, 'medium');
            sheet.text(x + 0.7, y + 4.6, clip(entry.hint, Math.floor((width - 3) / 1.57)));
          });
        }, group);
      });
      return sheet.result();
    },
  ),
  form(
    'dupont',
    'net_income, revenue, assets, equity (all positive amounts except net_income). Ids: margin, turnover, multiplier, roe',
    z.strictObject({ net_income: amount, revenue: positive, assets: positive, equity: positive }),
    { net_income: 120, revenue: 1200, assets: 1000, equity: 400 },
    args => {
      const sheet = new Sheet('dupont');
      const d = dupont(args.net_income, args.revenue, args.assets, args.equity);
      const columns = [
        { id: 'margin', x: 28, name: 'Net margin', value: percent(Math.round(d.margin * 1000) / 10), top: ['Net income', args.net_income], bottom: ['Revenue', args.revenue] },
        { id: 'turnover', x: 80, name: 'Asset turnover', value: times(d.turnover), top: ['Revenue', args.revenue], bottom: ['Assets', args.assets] },
        { id: 'multiplier', x: 132, name: 'Equity multiplier', value: times(d.multiplier), top: ['Assets', args.assets], bottom: ['Equity', args.equity] },
      ] as const;
      sheet.box(80, 17, 44, 11, GREEN, `ROE ${percent(Math.round(d.roe * 1000) / 10)}`, 'roe_node');
      for (const column of columns) {
        sheet.section(column.id, 'step', () => {
          sheet.box(column.x, 42, 44, 11, BLUE, `${column.name} ${column.value}`, `${column.id}_node`);
          sheet.box(column.x - 11.5, 64, 21, 8, GREY, column.top[0] as string, `${column.id}_top`);
          sheet.box(column.x + 11.5, 64, 21, 8, GREY, column.bottom[0] as string, `${column.id}_bottom`);
          sheet.text(column.x, 64, '/');
          sheet.text(column.x - 11.5, 70.5, money(column.top[1] as number));
          sheet.text(column.x + 11.5, 70.5, money(column.bottom[1] as number));
          sheet.link(`${column.id}_node`, `${column.id}_top`);
          sheet.link(`${column.id}_node`, `${column.id}_bottom`);
        }, column.name);
      }
      sheet.section('roe', 'step', () => {
        sheet.text(54, 42, 'x', 'large');
        sheet.text(106, 42, 'x', 'large');
        for (const column of columns) sheet.link('roe_node', `${column.id}_node`);
        sheet.headline(`ROE ${percent(Math.round(d.roe * 1000) / 10)} = ${percent(Math.round(d.margin * 1000) / 10)} x ${times(d.turnover)} x ${times(d.multiplier)}`);
      }, 'ROE');
      return sheet.result();
    },
  ),
  form(
    'capital_structure',
    'unlevered_cost, debt_cost (pre-tax, percents), tax_rate (percent), distress (percent, size of distress cost). Ids: equity, debt, wacc, optimum',
    z.strictObject({ unlevered_cost: z.number().finite().min(1).max(40).optional(), debt_cost: z.number().finite().min(0).max(40).optional(), tax_rate: z.number().finite().min(0).max(60).optional(), distress: z.number().finite().min(0).max(30).optional() }).refine(args => Object.keys(args).length > 0),
    { unlevered_cost: 10, debt_cost: 5, tax_rate: 25, distress: 3 },
    args => {
      const sheet = new Sheet('capital');
      const p: CapitalInputs = { unlevered: args.unlevered_cost ?? 10, debt: args.debt_cost ?? 5, tax: args.tax_rate ?? 25, distress: args.distress ?? 3 };
      const best = optimalLeverage(p);
      const bestCosts = capitalCosts(best, p);
      const steps = Array.from({ length: 41 }, (_, index) => index * 2);
      const yMax = Math.max(p.unlevered, p.debt) * 2.2 + 1;
      const series = (pick: (c: ReturnType<typeof capitalCosts>) => number) => {
        const points: [number, number][] = [];
        for (const percentDebt of steps) {
          const value = pick(capitalCosts(percentDebt / 100, p));
          if (value > yMax) break;
          points.push([percentDebt, value]);
        }
        return points;
      };
      sheet.headline(best === 0 ? 'WACC is lowest with no debt (distress outweighs the tax shield)' : `WACC is lowest at ${Math.round(best * 100)}% debt: ${percent(Math.round(bestCosts.wacc * 100) / 100)}`);
      const axes = sheet.axes({ x: 62, y: 44, width: 118, height: 66 }, [0, 80], [0, yMax], 'Debt / value (%)', 'Cost of capital (%)', 'chart');
      sheet.plot(axes, series(c => c.equity), BLUE, true, 'equity', 'step');
      sheet.plot(axes, series(c => c.afterTaxDebt), AMBER, true, 'debt', 'step');
      sheet.plot(axes, series(c => c.wacc), GREEN, true, 'wacc', 'step');
      sheet.legend([{ color: BLUE, text: 'Cost of equity' }, { color: AMBER, text: 'Debt, after tax' }, { color: GREEN, text: 'WACC' }]);
      sheet.section('optimum', 'step', () => {
        sheet.guide(axes, [best * 100, 0], [best * 100, bestCosts.wacc], RED);
        const [x, y] = dataToBoard(axes, [best * 100, bestCosts.wacc]);
        sheet.dot(x, y, RED, 1.6);
        sheet.beside(x, y + 5, `Minimum ${percent(Math.round(bestCosts.wacc * 100) / 100)} at ${Math.round(best * 100)}% debt`, best > 0.4 ? 'left' : 'right', 1);
      }, 'optimum');
      note(sheet, 84.5, 'Simplified: WACC = Ku(1 - tL) + cL^2 (Modigliani-Miller with taxes plus a distress cost)');
      note(sheet, 88, 'Debt cost rises as kd + 2cL^2; equity cost is what is left. L = debt / value');
      return sheet.result();
    },
  ),
  form(
    'cap_table',
    'rounds (1-5 of {text, investment, pre_money, pool?: percent of post-money new options}), initial_pool (percent). Ids: start, round0, round1 and so on, summary',
    z.strictObject({
      rounds: z.array(z.strictObject({ text: label, investment: positive, pre_money: positive, pool: z.number().finite().min(0).max(40).optional() })).min(1).max(5),
      initial_pool: z.number().finite().min(0).max(40).optional(),
    }).refine(args => dilution(args.rounds, args.initial_pool ?? 0).stages.every(stage => stage.holders.every(share => share >= -1e-9)) && args.rounds.every(round => round.investment / (round.pre_money + round.investment) + (round.pool ?? 0) / 100 < 0.99)),
    { rounds: [{ text: 'Seed', investment: 1e6, pre_money: 4e6, pool: 10 }, { text: 'Series A', investment: 5e6, pre_money: 15e6 }, { text: 'Series B', investment: 20e6, pre_money: 60e6, pool: 5 }], initial_pool: 10 },
    args => {
      const sheet = new Sheet('cap');
      const { classes, stages } = dilution(args.rounds, args.initial_pool ?? 0);
      const colorOf = (index: number) => (index === 0 ? BLUE : classes[1] === 'Option pool' && index === 1 ? GREY : PALETTE[(index - (classes[1] === 'Option pool' ? 1 : 0)) % PALETTE.length]);
      const left = 28;
      const slot = 90 / stages.length;
      const top = 15;
      const height = 48;
      const founders = (stage: Stage) => Math.round(stage.holders[0] * 10) / 10;
      sheet.legend(classes.map((name, index) => ({ color: colorOf(index), text: clip(name, 16) })), 14);
      sheet.text(13, 72.5, 'Raised');
      sheet.text(13, 77, 'Pre-money');
      sheet.text(13, 81.5, 'Post-money');
      stages.forEach((stage, index) => {
        const x = left + slot * (index + 0.5);
        sheet.section(index === 0 ? 'start' : `round${index - 1}`, 'step', () => {
          let floor = top + height;
          stage.holders.forEach((share, holder) => {
            if (share < 0.05) return;
            const size = (share / 100) * height;
            const shown = share >= 10 ? `${Math.round(share)}%` : `${Math.round(share * 10) / 10}%`;
            sheet.box(x, floor - size / 2, slot * 0.7, size, colorOf(holder), size >= 4.5 ? shown : undefined);
            floor -= size;
          });
          sheet.text(x, 67, clip(stage.name, Math.max(4, Math.floor(slot / 1.55))));
          if (stage.raised !== undefined) {
            sheet.text(x, 72.5, money(stage.raised));
            sheet.text(x, 77, money(stage.pre!));
            sheet.text(x, 81.5, money(stage.post!));
          }
        }, stage.name);
      });
      sheet.headline(`Founders: 100% to ${percent(founders(stages[stages.length - 1]))} after ${args.rounds.length} round${args.rounds.length === 1 ? '' : 's'}`, 'summary', 'step');
      return sheet.result();
    },
  ),
  form(
    'cash_conversion_cycle',
    'dio, dso, dpo (days: inventory, receivables, payables). Ids: inventory, receivables, payables, ccc',
    z.strictObject({ dio: z.number().finite().min(0).max(2000).optional(), dso: z.number().finite().min(0).max(2000).optional(), dpo: z.number().finite().min(0).max(2000).optional() }).refine(args => Object.keys(args).length > 0 && (args.dio ?? 60) + (args.dso ?? 45) + (args.dpo ?? 40) > 0),
    { dio: 60, dso: 45, dpo: 40 },
    args => {
      const sheet = new Sheet('ccc');
      const dio = args.dio ?? 60;
      const dso = args.dso ?? 45;
      const dpo = args.dpo ?? 40;
      const ccc = cashCycle(dio, dso, dpo);
      const total = Math.max(dio + dso, dpo, 1);
      const xOf = (day: number) => 10 + (140 * day) / total;
      const day = (value: number) => `${Number(value.toFixed(1))}`;
      const span = (id: string, y: number, from: number, to: number, color: string, text: string) => sheet.section(id, 'step', () => {
        if (to > from) sheet.box((xOf(from) + xOf(to)) / 2, y, Math.max(0.6, xOf(to) - xOf(from)), 6, color);
        above(sheet, xOf(from), xOf(to), y - 6.2, text);
      }, id);
      span('inventory', 22, 0, dio, BLUE, `Inventory sits: DIO ${day(dio)} days`);
      span('receivables', 36, dio, dio + dso, GREEN, `Customers pay: DSO ${day(dso)} days`);
      span('payables', 50, 0, dpo, AMBER, `We pay suppliers: DPO ${day(dpo)} days`);
      sheet.section('ccc', 'step', () => {
        if (ccc > 0) {
          sheet.box((xOf(dpo) + xOf(dio + dso)) / 2, 64, Math.max(0.6, xOf(dio + dso) - xOf(dpo)), 6, RED);
          above(sheet, xOf(dpo), xOf(dio + dso), 57.8, `Cash tied up: ${day(ccc)} days`);
        } else if (ccc < 0) {
          sheet.box((xOf(dpo) + xOf(dio + dso)) / 2, 64, Math.max(0.6, xOf(dpo) - xOf(dio + dso)), 6, TEAL);
          above(sheet, xOf(dio + dso), xOf(dpo), 57.8, `Suppliers fund us for ${day(-ccc)} days`);
        } else above(sheet, 10, 150, 57.8, 'Cash out and cash in line up');
        sheet.line([10, 73], [150, 73], GREY);
        sheet.text(10, 76.5, 'Day 0');
        sheet.text(150 - textWidth(`Day ${day(total)}`) / 2, 76.5, `Day ${day(total)}`);
        sheet.headline(`Cash conversion cycle = ${day(ccc)} days`);
        sheet.text(80, 84, `CCC = DIO + DSO - DPO = ${day(dio)} + ${day(dso)} - ${day(dpo)} = ${day(ccc)}`, 'medium');
      }, 'ccc');
      return sheet.result();
    },
  ),
  form(
    'depreciation',
    'cost, salvage, life (years), methods (straight_line, double_declining, sum_of_years; default all). Ids: chart, straight_line, double_declining, sum_of_years, salvage',
    z.strictObject({
      cost: positive,
      salvage: nonNegative.optional(),
      life: z.number().int().min(2).max(40),
      methods: z.array(z.enum(['straight_line', 'double_declining', 'sum_of_years'])).min(1).max(3).optional(),
    }).refine(args => (args.salvage ?? 0) < args.cost),
    { cost: 10000, salvage: 1000, life: 5 },
    args => {
      const sheet = new Sheet('deprec');
      const salvage = args.salvage ?? 0;
      const methods: Method[] = [...new Set<Method>(args.methods ?? ['straight_line', 'double_declining', 'sum_of_years'])];
      const NAMES = { straight_line: 'Straight-line', double_declining: 'Double-declining', sum_of_years: 'Sum-of-years' } as const;
      const COLORS = { straight_line: BLUE, double_declining: AMBER, sum_of_years: GREEN } as const;
      sheet.headline(`Book value of a ${money(args.cost)} asset, ${money(salvage)} salvage, ${args.life} years`);
      const axes = sheet.axes({ x: 62, y: 44, width: 118, height: 68 }, [0, args.life], range([args.cost, 0], true, 0.05), 'Years in service', 'Book value', 'chart');
      const first: string[] = [];
      for (const method of methods) {
        const values = bookValues(method, args.cost, salvage, args.life);
        first.push(`${NAMES[method]} ${money(args.cost - values[1])}`);
        sheet.plot(axes, values.map((value, year) => [year, value] as [number, number]), COLORS[method], false, method, 'step');
      }
      sheet.legend(methods.map(method => ({ color: COLORS[method], text: NAMES[method] })));
      sheet.section('salvage', 'step', () => {
        sheet.guide(axes, [0, salvage], [args.life, salvage], RED);
        const [x, y] = dataToBoard(axes, [args.life * 0.14, salvage]);
        sheet.text(x, y - 3.2, `Salvage ${money(salvage)}`);
      }, 'salvage');
      note(sheet, 87, `Year 1 expense: ${first.join(', ')}`);
      return sheet.result();
    },
  ),
];
