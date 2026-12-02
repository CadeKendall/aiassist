import test from 'node:test';
import assert from 'node:assert/strict';
import { bookValues, capitalCosts, cashCycle, cashFlow, dcf, dilution, dupont, financialRatios, incomeStatement, optimalLeverage, waccOf } from '../shared/packs/corporate';

const close = (actual: number, expected: number, tolerance = 0.01) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test('dcf: a flat perpetuity of 100 at 10% is worth 1000', () => {
  // Gordon growth with g = 0: PV = C / r = 100 / 0.10 = 1000; explicit years 1-3 are 100 x annuity factor 2.48685 (hand calculation).
  const result = dcf([100, 100, 100], 10, { growth: 0 });
  close(result.pvExplicit, 248.685);
  close(result.terminal, 1000);
  close(result.pvTerminal, 751.315);
  close(result.enterprise, 1000);
});

test('dcf: exit multiple, net debt and shares', () => {
  // Hand calculation: TV = 8 x 100 = 800; PV = 800 / 1.1^3 = 601.05; EV = 248.685 + 601.05 = 849.74; equity = EV - 200; per share = / 10.
  const result = dcf([100, 100, 100], 10, { multiple: 8 }, 200, 10);
  close(result.pvTerminal, 601.05);
  close(result.enterprise, 849.74);
  close(result.equity!, 649.74);
  close(result.perShare!, 64.974);
  assert.equal(dcf([100], 10, { growth: 2 }).equity, undefined);
});

test('wacc: 60% equity at 12%, 40% debt at 6% with 30% tax', () => {
  // Hand calculation: 0.6 x 12 + 0.4 x 6 x 0.7 = 7.2 + 1.68 = 8.88.
  const result = waccOf(600, 400, 12, 6, 30);
  close(result.afterTaxDebt, 4.2);
  close(result.equityPart, 7.2);
  close(result.debtPart, 1.68);
  close(result.wacc, 8.88);
  close(waccOf(100, 0, 9, 5, 30).wacc, 9);
});

test('income statement subtotals', () => {
  // Hand calculation: 1000 - 600 = 400 gross; - 200 = 200 EBITDA; - 50 = 150 EBIT; - 30 = 120 pre-tax; tax 25% = 30; net 90.
  const s = incomeStatement(1000, 600, 200, 50, 30, 25);
  assert.deepEqual([s.gross, s.ebitda, s.ebit, s.pretax, s.tax, s.net], [400, 200, 150, 120, 30, 90]);
  assert.equal(incomeStatement(100, 90, 20, 0, 0, 25).tax, 0);
});

test('cash flow statement bridge', () => {
  // Hand calculation: CFO = 90 + 50 - 20 = 120; change = 120 - 80 + 10 = 50; ending = 100 + 50 = 150.
  const result = cashFlow(90, [50, -20], -80, 10, 100);
  assert.deepEqual(result, { operating: 120, change: 50, ending: 150 });
});

test('financial ratios: computed only from the inputs given', () => {
  // Hand calculation: current 500/300 = 1.67; quick (500-150)/300 = 1.17; D/E 400/600 = 0.67; net margin 180/2400 = 7.5%;
  // ROE 180/600 = 30%; asset turnover 2400/1200 = 2; inventory turnover 1500/150 = 10.
  const all = financialRatios({ current_assets: 500, current_liabilities: 300, inventory: 150, total_debt: 400, equity: 600, total_assets: 1200, revenue: 2400, cogs: 1500, net_income: 180, ebit: 300, interest: 40 });
  const byKey = Object.fromEntries(all.map(entry => [entry.key, entry]));
  close(byKey.current_ratio.value, 1.667);
  close(byKey.quick_ratio.value, 1.167);
  close(byKey.debt_to_equity.value, 0.667);
  close(byKey.net_margin.value, 7.5);
  close(byKey.gross_margin.value, 37.5);
  close(byKey.roe.value, 30);
  close(byKey.roa.value, 15);
  close(byKey.asset_turnover.value, 2);
  close(byKey.inventory_turnover.value, 10);
  close(byKey.interest_cover.value, 7.5);
  assert.equal(byKey.receivables_turnover, undefined);
  assert.equal(byKey.current_ratio.status, 'good');
  assert.deepEqual(financialRatios({ revenue: 100, net_income: 12 }).map(entry => entry.key), ['net_margin']);
  assert.deepEqual(financialRatios({ total_debt: 10, equity: -5 }), []);
});

test('dupont: the three factors multiply to ROE', () => {
  // Hand calculation: 120/1200 = 10%, 1200/1000 = 1.2, 1000/400 = 2.5; product 0.30 = 120/400.
  const d = dupont(120, 1200, 1000, 400);
  close(d.margin, 0.1, 1e-9);
  close(d.turnover, 1.2, 1e-9);
  close(d.multiplier, 2.5, 1e-9);
  close(d.roe, 0.3, 1e-9);
});

test('capital structure: trade-off model', () => {
  const p = { unlevered: 10, debt: 5, tax: 25, distress: 3 };
  // At no debt the firm is all equity: Ke = Ku = WACC = 10.
  close(capitalCosts(0, p).wacc, 10, 1e-9);
  close(capitalCosts(0, p).equity, 10, 1e-9);
  // Hand calculation at L = 0.4: WACC = 10 x (1 - 0.1) + 3 x 0.16 = 9.48.
  close(capitalCosts(0.4, p).wacc, 9.48, 1e-9);
  // Minimum at L = t Ku / (2 c) = 2.5 / 6 = 0.4167 (set the derivative to zero), checked on the 0.1% grid.
  close(optimalLeverage(p), 0.4167, 0.001);
  // With no distress cost the tax shield always wins, so the search runs to the edge (MM with taxes).
  assert.equal(optimalLeverage({ ...p, distress: 0 }), 0.8);
  // With no taxes there is no reason to borrow.
  assert.equal(optimalLeverage({ ...p, tax: 0 }), 0);
  // Without distress, MM proposition II with taxes: Ke = Ku + (Ku - Kd)(1 - t) D/E; at L = 0.5, D/E = 1 gives 10 + 5 x 0.75 = 13.75.
  close(capitalCosts(0.5, { ...p, distress: 0 }).equity, 13.75, 1e-9);
});

test('cap table: dilution through rounds', () => {
  // Hand calculation: seed 1M on 4M pre = 20% (post 5M); Series A 5M on 15M pre = 25% (post 20M), so founders 80% x 0.75 = 60% and seed 15%.
  const plain = dilution([{ text: 'Seed', investment: 1e6, pre_money: 4e6 }, { text: 'A', investment: 5e6, pre_money: 15e6 }]);
  assert.deepEqual(plain.classes, ['Founders', 'Seed', 'A']);
  close(plain.stages[1].holders[0], 80);
  close(plain.stages[2].holders[0], 60);
  close(plain.stages[2].holders[1], 15);
  close(plain.stages[2].holders[2], 25);
  assert.equal(plain.stages[2].post, 20e6);
  // A 10% post-money option pool created in round A dilutes only those before it: factor 1 - 0.25 - 0.10 = 0.65.
  const pooled = dilution([{ text: 'Seed', investment: 1e6, pre_money: 4e6 }, { text: 'A', investment: 5e6, pre_money: 15e6, pool: 10 }]);
  assert.deepEqual(pooled.classes, ['Founders', 'Option pool', 'Seed', 'A']);
  close(pooled.stages[2].holders[0], 52);
  close(pooled.stages[2].holders[1], 10);
  close(pooled.stages[2].holders[2], 13);
  for (const stage of pooled.stages) close(stage.holders.reduce((sum, share) => sum + share, 0), 100, 1e-9);
});

test('cash conversion cycle', () => {
  // Hand calculation: 45 + 30 - 35 = 40 days; paying suppliers slowly can make it negative.
  assert.equal(cashCycle(45, 30, 35), 40);
  assert.equal(cashCycle(5, 2, 90), -83);
});

test('depreciation schedules', () => {
  // Hand calculation, cost 10,000, salvage 1,000, 5 years: straight-line is 1,800 a year.
  const sl = bookValues('straight_line', 10000, 1000, 5);
  assert.deepEqual(sl.map(Math.round), [10000, 8200, 6400, 4600, 2800, 1000]);
  // Double-declining at 2/5 = 40% of book value: 4000, 2400, 1440, 864, then limited to 296 so book value stops at salvage.
  const ddb = bookValues('double_declining', 10000, 1000, 5);
  assert.deepEqual(ddb.map(value => Math.round(value * 100) / 100), [10000, 6000, 3600, 2160, 1296, 1000]);
  // Sum-of-years digits (5+4+3+2+1 = 15): 9000 x 5/15 = 3000, then 2400, 1800, 1200, 600.
  const syd = bookValues('sum_of_years', 10000, 1000, 5);
  assert.deepEqual(syd.map(Math.round), [10000, 7000, 4600, 2800, 1600, 1000]);
});
