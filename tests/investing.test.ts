import test from 'node:test';
import assert from 'node:assert/strict';
import { buildForm } from '../shared/packs/index';
import { alphaOf, capm, dcaResult, fisherReal, gordonPrice, marketRiskFloor, maxDrawdown, movingAverage, portfolioRisk, regression, runningPeak, sharpe, tidyCandle, walkBook } from '../shared/packs/investing';

const close = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test('CAPM: rf 3%, market 8%, beta 1.5 gives 3 + 1.5 x 5 = 10.5% (hand calculation)', () => {
  close(capm(3, 8, 1.5), 10.5);
  close(capm(3, 8, 0), 3);
  close(capm(3, 8, 1), 8);
  // Bodie, Kane and Marcus style: rf 5%, market 12%, beta 0.8 gives 10.6%; earning 12% is an alpha of +1.4%.
  close(capm(5, 12, 0.8), 10.6);
  close(alphaOf(12, 5, 12, 0.8), 1.4);
});

test('Sharpe ratio: (12% - 2%) / 20% = 0.5 (hand calculation)', () => {
  close(sharpe(12, 2, 20), 0.5);
  close(sharpe(1, 2, 5), -0.2);
});

test('diversification: sigma 20%, rho 0.5, 10 stocks gives variance 40 + 0.9 x 200 = 220 (hand calculation)', () => {
  close(portfolioRisk(20, 0.5, 10), Math.sqrt(220));
  close(portfolioRisk(20, 0.5, 1), 20);
  close(marketRiskFloor(20, 0.5), Math.sqrt(200));
  assert.ok(portfolioRisk(20, 0.5, 1000) > marketRiskFloor(20, 0.5));
  close(portfolioRisk(20, 0, 4), 10); // uncorrelated: sigma / sqrt(n)
  close(portfolioRisk(20, 1, 7), 20); // perfectly correlated: no benefit
});

test('regression: exact line, and Anscombe quartet I (slope 0.500, intercept 3.00, R2 0.667)', () => {
  const exact = regression([1, 2, 3, 4], [3, 5, 7, 9]);
  close(exact.slope, 2);
  close(exact.intercept, 1);
  close(exact.r2, 1);
  // Anscombe (1973), data set I; published fit y = 3.00 + 0.500x, R2 = 0.67.
  const x = [10, 8, 13, 9, 11, 14, 6, 4, 12, 7, 5];
  const y = [8.04, 6.95, 7.58, 8.81, 8.33, 9.96, 7.24, 4.26, 10.84, 4.82, 5.68];
  const fit = regression(x, y);
  close(fit.slope, 0.5, 0.001);
  close(fit.intercept, 3.0, 0.001);
  close(fit.r2, 0.667, 0.001);
  assert.equal(regression([1, 2, 3], [4, 4, 4]).r2, 0);
});

test('maximum drawdown: 100, 120, 90, 110, 130 falls 25% from 120 to 90 and recovers at 130 (hand calculation)', () => {
  const dd = maxDrawdown([100, 120, 90, 110, 130]);
  close(dd.depth, 0.25);
  assert.deepEqual([dd.peak, dd.trough, dd.recovery], [1, 2, 4]);
  const open = maxDrawdown([100, 80, 90]);
  close(open.depth, 0.2);
  assert.equal(open.recovery, undefined);
  assert.equal(maxDrawdown([1, 2, 3]).depth, 0);
  assert.deepEqual(runningPeak([3, 1, 4, 2]), [3, 3, 4, 4]);
  // The deepest fall is not always the first one: 100 -> 90 is 10%, 200 -> 120 is 40%.
  close(maxDrawdown([100, 90, 200, 120, 150]).depth, 0.4);
});

test('dollar cost averaging: 100 at prices 10, 20, 25 buys 19 shares at the harmonic mean 15.789 (hand calculation)', () => {
  const r = dcaResult(100, [10, 20, 25]);
  close(r.shares, 19);
  close(r.invested, 300);
  close(r.averageCost, 300 / 19);
  close(r.averagePrice, 55 / 3);
  assert.ok(r.averageCost < r.averagePrice);
  close(r.lumpShares, 30);
  close(r.finalValue, 19 * 25);
  close(r.lumpValue, 750);
  // Constant prices: cost equals price.
  close(dcaResult(50, [8, 8, 8]).averageCost, 8);
});

test('Fisher: 7% nominal and 3% inflation is 3.883% real; 10% and 4% is 5.769% (hand calculation)', () => {
  close(fisherReal(7, 3), (1.07 / 1.03 - 1) * 100);
  close(fisherReal(7, 3), 3.8835, 0.0001);
  close(fisherReal(10, 4), 5.7692, 0.0001);
  close(fisherReal(5, 5), 0);
  close(fisherReal(0, 100), -50);
});

test('Gordon growth: D1 2, r 10%, g 4% gives 33.33; g at or above r gives nothing (hand calculation)', () => {
  close(gordonPrice(2, 10, 4)!, 100 / 3);
  close(gordonPrice(1, 8, 0)!, 12.5); // a perpetuity
  close(gordonPrice(3, 12, -3)!, 20);
  assert.equal(gordonPrice(2, 10, 10), undefined);
  assert.equal(gordonPrice(2, 10, 12), undefined);
});

test('moving average and tidy candles', () => {
  assert.deepEqual(movingAverage([1, 2, 3, 4, 5], 3), [2, 3, 4]);
  assert.deepEqual(tidyCandle([10, 9, 11, 12]), [10, 12, 10, 12]);
  assert.deepEqual(tidyCandle([10, 13, 8, 11]), [10, 13, 8, 11]);
});

test('walking the book: buying 200 against 150 at 100.1 and 300 at 100.2 pays 100.125 on average (hand calculation)', () => {
  const walk = walkBook([[100.1, 150], [100.2, 300]], 200);
  close(walk.cost, 150 * 100.1 + 50 * 100.2);
  close(walk.average, 100.125);
  assert.deepEqual(walk.taken, [150, 50]);
  assert.equal(walk.filled, 200);
  const thin = walkBook([[10, 5]], 8);
  assert.equal(thin.filled, 5);
  assert.deepEqual(thin.taken, [5]);
  close(thin.average, 10);
});

test('the forms refuse what cannot be drawn and say so on the board', () => {
  const refused = buildForm({ type: 'stock_valuation', dividend: 2, growth: 10, required: 10 })!;
  assert.ok(refused.figures.some(f => f.kind === 'text' && f.text.includes('Cannot value')));
  assert.ok(!refused.figures.some(f => f.kind === 'plot'));
  const crossed = buildForm({ type: 'order_book', bids: [[101, 1]], asks: [[100, 1]] })!;
  assert.ok(crossed.figures.some(f => f.kind === 'text' && f.text.includes('cannot be drawn')));
  assert.equal(buildForm({ type: 'beta_regression', market: [1, 2, 3], stock: [1, 2] }), undefined);
  assert.equal(buildForm({ type: 'beta_regression', market: [1, 1, 1], stock: [1, 2, 3] }), undefined);
});

test('empty lists give a typical example', () => {
  for (const type of ['candlestick', 'order_book', 'dollar_cost_averaging', 'beta_regression']) {
    const args = { candlestick: { candles: [] }, order_book: { bids: [], asks: [] }, dollar_cost_averaging: { amount: 100, prices: [] }, beta_regression: { market: [], stock: [] } }[type]!;
    assert.ok(buildForm({ type, ...args }), type);
  }
});
