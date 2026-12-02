import test from 'node:test';
import assert from 'node:assert/strict';
import { adEquilibrium, arcElasticity, basketPrice, clipLine, cleanBrackets, doublingTime, elasticityAt, exchangeEffects, gdpTotal, moneyCreated, moneyRounds, payoffSchedule, phillips, realValue, retirementPath, revenueAt, ruleOf70, taxOwed, trendFit, turningPoints } from '../shared/packs/economics';

const close = (actual: number, expected: number, tolerance = 0.01) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test('AD-AS: a demand increase raises both price and output (inflationary gap)', () => {
  const start = adEquilibrium(0, 0);
  assert.deepEqual([start.output, start.price, start.gap], [100, 100, 0]);
  // AD: P = 220 - Y and SRAS: P = Y give Y = P = 110 by hand.
  const up = adEquilibrium(20, 0);
  assert.deepEqual([up.output, up.price, up.gap], [110, 110, 10]);
});

test('AD-AS: an adverse supply shock gives stagflation, a favourable one the opposite', () => {
  // AD: P = 200 - Y, SRAS: P = 20 + Y give Y = 90, P = 110 by hand.
  const shock = adEquilibrium(0, 20);
  assert.deepEqual([shock.output, shock.price, shock.gap], [90, 110, -10]);
  const boom = adEquilibrium(0, -20);
  assert.deepEqual([boom.output, boom.price], [110, 90]);
});

test('lines are cut at the chart edge', () => {
  assert.deepEqual(clipLine(1, 0, 40, 160, 40, 160), [[40, 40], [160, 160]]);
  assert.deepEqual(clipLine(-1, 220, 40, 160, 40, 160), [[60, 160], [160, 60]]);
  assert.equal(clipLine(0, 500, 0, 1, 0, 1), undefined);
});

test('elasticity along a straight demand curve (Mankiw, Principles of Economics, ch. 5: elasticity falls as price falls, 1 at the midpoint)', () => {
  assert.equal(elasticityAt(50, 100), 1);
  assert.equal(elasticityAt(75, 100), 3);
  close(elasticityAt(25, 100), 1 / 3, 1e-9);
  assert.equal(elasticityAt(100, 100), Infinity);
});

test('revenue is highest at unit elasticity', () => {
  const at = (p: number) => revenueAt(p, 100, 100);
  assert.equal(at(50), 2500);
  assert.ok(at(49) < 2500 && at(51) < 2500);
});

test('midpoint elasticity: price 4 to 5 and quantity 120 to 80 gives 1.8 (hand calculation: 22.2% / 40%)', () => {
  const arc = arcElasticity(4, 120, 5, 80);
  close(arc.pricePercent, 22.22, 0.01);
  close(arc.quantityPercent, -40, 0.01);
  close(arc.elasticity, 1.8, 0.001);
});

test('money multiplier: a 1,000 deposit with a 10% reserve ratio supports 10,000 (Mankiw ch. 29: multiplier 1/R)', () => {
  assert.equal(moneyCreated(1000, 10), 10000);
  assert.equal(moneyCreated(100, 20), 500);
  const rounds = moneyRounds(1000, 10, 3);
  assert.deepEqual(rounds.map(r => r.deposit), [1000, 900, 810]);
  close(rounds[0].reserve, 100, 1e-9);
  close(rounds[1].loan, 810, 1e-9);
  close(rounds[2].total, 2710, 1e-9);
});

test('money multiplier rounds converge on deposit / ratio', () => {
  const rounds = moneyRounds(1000, 10, 200);
  close(rounds[199].total, 10000, 1e-3);
  assert.ok(rounds.every(round => round.total <= 10000));
});

test('GDP is C + I + G + (X - M) (expenditure approach; hand sum of 19 + 4.8 + 4.9 + 3 - 3.8)', () => {
  close(gdpTotal(19, 4.8, 4.9, 3, 3.8), 27.9, 1e-9);
  assert.equal(gdpTotal(10, 2, 3, 1, 40), -24);
});

const SCHEDULE = [[0, 10], [10000, 15], [40000, 25], [90000, 35]] as const;

test('progressive tax, hand calculation: 75,000 = 1,000 + 4,500 + 8,750 = 14,250', () => {
  const result = taxOwed(SCHEDULE, 75000);
  close(result.total, 14250, 1e-9);
  assert.deepEqual(result.slices.map(slice => slice.tax), [1000, 4500, 8750, 0]);
  assert.equal(result.marginal, 25);
  close(result.effective, 19, 1e-9);
});

test('tax at a bracket edge and in the top bracket', () => {
  assert.equal(taxOwed(SCHEDULE, 10000).marginal, 10);
  assert.equal(taxOwed(SCHEDULE, 10001).marginal, 15);
  // 1,000 + 4,500 + 12,500 + 0.35 * 10,000 = 21,500
  close(taxOwed(SCHEDULE, 100000).total, 21500, 1e-9);
  assert.equal(taxOwed(SCHEDULE, 0).effective, 0);
});

test('brackets are sorted, start at zero and drop repeated thresholds', () => {
  assert.deepEqual(cleanBrackets([[90000, 35], [5, 10], [40000, 25], [40000, 20]]), [[0, 10], [40000, 20], [90000, 35]]);
});

test('debt payoff with a fixed payment matches the loan formula (1,000 at 12% APR, 100 a month = 11 months)', () => {
  // n = -ln(1 - r B / P) / ln(1 + r) with r = 0.01 is 10.59, so 11 payments, the last a little smaller.
  const run = payoffSchedule(1000, 12, { fixed: 100 });
  assert.equal(run.months, 11);
  assert.equal(run.paidOff, true);
  close(run.balances[1], 910, 1e-9);
  close(run.interest, run.paid - 1000, 1e-9);
  // After 10 payments 1000 * 1.01^10 - 100 * (1.01^10 - 1) / 0.01 = 58.40 is left, so the last payment is 58.40 * 1.01 = 58.98 and interest is 58.98.
  close(run.interest, 58.98, 0.01);
});

test('zero APR: 100 a month clears 1,000 in 10 months with no interest', () => {
  const run = payoffSchedule(1000, 0, { fixed: 100 });
  assert.equal(run.months, 10);
  assert.equal(run.interest, 0);
});

test('a payment below the monthly interest never pays the debt off', () => {
  // 10,000 at 24% APR owes 200 a month in interest, so 150 a month only digs deeper.
  const run = payoffSchedule(10000, 24, { fixed: 150 });
  assert.equal(run.paidOff, false);
  assert.ok(run.balances[run.balances.length - 1] > 10000);
});

test('minimum payment of 2% with a 25 floor: first payment is 100 on 5,000 and it takes many years', () => {
  const run = payoffSchedule(5000, 20, { percent: 2, floor: 25 });
  assert.equal(run.firstPayment, 100);
  assert.equal(run.paidOff, true);
  assert.ok(run.months > 150);
  const fixed = payoffSchedule(5000, 20, { fixed: 250 });
  assert.ok(fixed.interest < run.interest && fixed.months < run.months);
});

test('retirement: 1,000,000 at 0% return and 100,000 a year lasts exactly 10 years', () => {
  const path = retirementPath({ age: 65, retire: 65, end: 100, savings: 1e6, contribution: 0, returnPercent: 0, withdrawal: 1e5, inflationPercent: 0 });
  close(path.runOut!, 75, 1e-9);
});

test('retirement: 1,000,000 at 5% with 80,000 a year runs out after about 20.1 years (annuity formula n = -ln(1 - rP/W) / ln(1 + r))', () => {
  const path = retirementPath({ age: 65, retire: 65, end: 110, savings: 1e6, contribution: 0, returnPercent: 5, withdrawal: 8e4, inflationPercent: 0 });
  close(path.runOut! - 65, 20.1, 0.1);
});

test('retirement: 5% on 1,000,000 with 50,000 withdrawals never runs out', () => {
  const path = retirementPath({ age: 65, retire: 65, end: 100, savings: 1e6, contribution: 0, returnPercent: 5, withdrawal: 5e4, inflationPercent: 0 });
  assert.equal(path.runOut, undefined);
  close(path.points[path.points.length - 1][1], 1e6, 1e-3);
});

test('retirement saving: 10,000 a year for 35 years at 6% is 1,114,348 (future value of an annuity)', () => {
  const path = retirementPath({ age: 30, retire: 65, end: 66, savings: 0, contribution: 10000, returnPercent: 6, withdrawal: 0, inflationPercent: 0 });
  const atRetirement = path.points.find(([age]) => age === 65)![1];
  close(atRetirement, 1114347.6, 1);
});

test('inflation-adjusted withdrawals deplete savings sooner', () => {
  const base = { age: 65, retire: 65, end: 110, savings: 1e6, contribution: 0, returnPercent: 5, withdrawal: 6e4 };
  const flat = retirementPath({ ...base, inflationPercent: 0 });
  const grows = retirementPath({ ...base, inflationPercent: 3 });
  assert.ok(grows.runOut! < (flat.runOut ?? 200));
});

test('purchasing power: 1,000 after 10 years at 3% is 744.09 (1000 / 1.03^10)', () => {
  close(realValue(1000, 3, 10), 744.09, 0.01);
  close(basketPrice(100, 3, 10), 134.39, 0.01);
  assert.equal(realValue(500, 0, 40), 500);
});

test('rule of 70 against the exact doubling time (3%: 23.3 versus 23.45 years)', () => {
  close(ruleOf70(3), 23.33, 0.01);
  close(doublingTime(3), 23.45, 0.01);
  close(doublingTime(7), 10.24, 0.01);
});

test('Phillips curve: inflation equals expected inflation at the natural rate and rises as unemployment falls', () => {
  assert.equal(phillips(5, 5, 2, 0.5), 2);
  assert.equal(phillips(3, 5, 2, 0.5), 3);
  assert.equal(phillips(7, 5, 5, 0.5), 4);
});

test('exchange rate: euro per dollar 0.90 to 1.00 makes a EUR 100 import cheaper and a USD 100 export dearer', () => {
  const effects = exchangeEffects(0.9, 1, 100, 100);
  close(effects.change, 11.11, 0.01);
  close(effects.importBefore, 111.11, 0.01);
  close(effects.importAfter, 100, 1e-9);
  close(effects.exportBefore, 90, 1e-9);
  close(effects.exportAfter, 100, 1e-9);
});

test('trend fit and turning points', () => {
  const fit = trendFit([1, 3, 5, 7]);
  close(fit.slope, 2, 1e-9);
  close(fit.start, 1, 1e-9);
  assert.deepEqual(turningPoints([1, 3, 2, 0, 4, 4, 1]).map(p => `${p.kind}${p.index}`), ['peak1', 'trough3']);
});

test('an interest-plus-one-percent minimum pays a card off in about twenty years', () => {
  // $5,000 at 24% APR: first payment is $100 interest + $50 (1%). The balance falls 1% a month
  // (5000 x 0.99^n) until 3% of it is under the $25 floor at about $833, after about 178 months;
  // $25 a month then clears $833 at 2% a month in about 56 more, so about 234 months in all.
  const run = payoffSchedule(5000, 24, { percent: 1, floor: 25, plusInterest: true });
  assert.ok(run.paidOff);
  assert.ok(Math.abs(run.firstPayment - 150) < 1e-9, String(run.firstPayment));
  assert.ok(run.months >= 228 && run.months <= 240, String(run.months));
});
