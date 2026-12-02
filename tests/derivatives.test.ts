import test from 'node:test';
import assert from 'node:assert/strict';
import { buildForm } from '../shared/packs/index';
import { DERIVATIVES, binomialPrice, blackScholes, bondPriceAt, convexity, convexityEstimate, durationEstimate, forwardAt, forwardPrice, forwardValue, greeks, impliedDefaultProbability, legProfit, macaulayDuration, marginAccount, modifiedDuration, normCdf, parity, presetLegs, strategyBreakevens, strategyExtremes, strategyProfit, swapNet, type StrategyName } from '../shared/packs/derivatives';

const close = (actual: number, expected: number, tolerance = 0.01) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

test('the normal distribution matches the standard table', () => {
  close(normCdf(0), 0.5, 1e-12);
  close(normCdf(1), 0.8413447, 1e-7); // standard normal table
  close(normCdf(1.96), 0.9750021, 1e-7);
  close(normCdf(-1.5), 0.0668072, 1e-7);
  close(normCdf(0.7693), 0.7791, 1e-4); // Hull, d1 in the S=42 example
  close(normCdf(-40), 0, 1e-12);
  close(normCdf(40), 1, 1e-12);
});

// Hull, Options, Futures, and Other Derivatives, the S=42, K=40, r=10%, sigma=20%, T=0.5 example.
test('Black-Scholes reproduces the textbook call and put', () => {
  close(blackScholes(42, 40, 0.5, 10, 20, 'call'), 4.76);
  close(blackScholes(42, 40, 0.5, 10, 20, 'put'), 0.81);
});

test('Black-Scholes obeys put-call parity and its limits', () => {
  const call = blackScholes(42, 40, 0.5, 10, 20, 'call');
  const put = blackScholes(42, 40, 0.5, 10, 20, 'put');
  close(call - put, 42 - 40 * Math.exp(-0.05), 1e-9);
  // A dividend yield lowers the call and raises the put: C - P = S e^(-qT) - K e^(-rT).
  close(blackScholes(42, 40, 0.5, 10, 20, 'call', 3) - blackScholes(42, 40, 0.5, 10, 20, 'put', 3), 42 * Math.exp(-0.015) - 40 * Math.exp(-0.05), 1e-9);
  close(blackScholes(500, 100, 1, 5, 20, 'call'), 500 - 100 * Math.exp(-0.05), 1e-6); // deep in the money is the forward value
  close(blackScholes(1, 100, 0.25, 5, 20, 'call'), 0, 1e-9);
});

test('the greeks match hand calculation and finite differences', () => {
  // d1 = (ln 1.05 + 0.12 x 0.5) / (0.2 sqrt 0.5) = 0.7693, so delta of the call is N(d1) = 0.7791 and the put delta is N(d1) - 1.
  const call = greeks(42, 40, 0.5, 10, 20, 'call');
  close(call.delta, 0.7791, 1e-3);
  close(greeks(42, 40, 0.5, 10, 20, 'put').delta, 0.7791 - 1, 1e-3);
  const price = (s: number, t: number, v: number, option: 'call' | 'put' = 'call') => blackScholes(s, 40, t, 10, v, option);
  close(call.gamma, (price(42.01, 0.5, 20) - 2 * price(42, 0.5, 20) + price(41.99, 0.5, 20)) / 0.0001, 1e-4);
  close(call.vega / 100, price(42, 0.5, 20.5) - price(42, 0.5, 19.5), 1e-4);
  close(call.theta, -(price(42, 0.5 + 1e-5, 20) - price(42, 0.5 - 1e-5, 20)) / 2e-5, 1e-3);
  const put = greeks(42, 40, 0.5, 10, 20, 'put');
  close(put.theta, -(price(42, 0.5 + 1e-5, 20, 'put') - price(42, 0.5 - 1e-5, 20, 'put')) / 2e-5, 1e-3);
  close(put.vega, call.vega, 1e-9);
  close(put.gamma, call.gamma, 1e-9);
});

test('the binomial tree uses Cox-Ross-Rubinstein parameters', () => {
  // Hand calculation: S=50, K=52, T=2, r=5%, sigma=30%, 2 steps. u = e^0.3 = 1.3499, d = 0.7408, p = (e^0.05 - d) / (u - d) = 0.5097.
  const tree = binomialPrice(50, 52, 2, 5, 30, 2, 'put', true);
  close(tree.u, 1.3499, 1e-4);
  close(tree.d, 0.7408, 1e-4);
  close(tree.p, 0.5097, 1e-4);
  close(tree.stock[2][2], 91.11, 0.01);
  close(tree.stock[2][1], 50, 1e-9);
  close(tree.stock[2][0], 27.44, 0.01);
  // European: e^-0.1 (2p(1-p) x 2 + (1-p)^2 x 24.56) = 6.25.
  close(binomialPrice(50, 52, 2, 5, 30, 2, 'put', false).price, 6.25);
  // American: the down node (37.04) is worth 52 - 37.04 = 14.96 exercised against 12.44 held, so the root is 7.43.
  close(tree.price, 7.43);
  close(tree.value[1][0], 14.96);
  assert.equal(tree.early[1][0], true);
  assert.equal(tree.early[1][1], false);
});

test('a fine binomial tree converges to Black-Scholes, and an American call on no dividend is not exercised early', () => {
  close(binomialPrice(42, 40, 0.5, 10, 20, 1000, 'call', false).price, 4.76, 0.005);
  close(binomialPrice(42, 40, 0.5, 10, 20, 1000, 'put', false).price, 0.81, 0.005);
  const american = binomialPrice(42, 40, 0.5, 10, 20, 50, 'call', true);
  close(american.price, binomialPrice(42, 40, 0.5, 10, 20, 50, 'call', false).price, 1e-9);
  assert.ok(binomialPrice(42, 40, 0.5, 10, 20, 50, 'put', true).price > binomialPrice(42, 40, 0.5, 10, 20, 50, 'put', false).price);
});

test('put-call parity finds the gap', () => {
  const call = blackScholes(100, 100, 1, 5, 20, 'call');
  const put = blackScholes(100, 100, 1, 5, 20, 'put');
  close(parity(call, put, 100, 100, 5, 1).gap, 0, 1e-9);
  // 95.12 = 100 e^-0.05. A call quoted at 3 against a put at 5.57: 3 + 95.12 - 5.57 - 100 = -7.45.
  const broken = parity(3, 5.57, 100, 100, 5, 1);
  close(broken.pvStrike, 95.12);
  close(broken.gap, -7.45);
});

test('bond duration matches the closed forms', () => {
  // A par bond with annual coupons has D = (1+y)/y x (1 - (1+y)^-n): 13.5 x (1 - 1.08^-5) = 4.3121 years.
  const closed = (1.08 / 0.08) * (1 - 1.08 ** -5);
  close(bondPriceAt(1000, 8, 5, 8, 1), 1000, 1e-9);
  close(macaulayDuration(1000, 8, 5, 8, 1), closed, 1e-9);
  close(macaulayDuration(1000, 8, 5, 8, 1), 4.3121, 1e-3);
  close(modifiedDuration(1000, 8, 5, 8, 1), 4.3121 / 1.08, 1e-3);
  // Semiannual par bond, 3 years at 6%: (1.03 / 0.03) x (1 - 1.03^-6) / 2 = 2.7899 years.
  close(macaulayDuration(1000, 6, 3, 6, 2), ((1.03 / 0.03) * (1 - 1.03 ** -6)) / 2, 1e-9);
  close(macaulayDuration(1000, 6, 3, 6, 2), 2.7899, 1e-3);
  // A zero coupon bond's duration is its maturity, and its convexity is T(T+1)/(1+y)^2.
  close(macaulayDuration(1000, 0, 10, 5, 1), 10, 1e-9);
  close(convexity(1000, 0, 10, 5, 1), 110 / 1.05 ** 2, 1e-9);
});

test('convexity is the second derivative of price over price, and the estimates bracket the truth', () => {
  const bump = 0.01;
  const up = bondPriceAt(1000, 5, 10, 5 + bump, 2);
  const down = bondPriceAt(1000, 5, 10, 5 - bump, 2);
  const middle = bondPriceAt(1000, 5, 10, 5, 2);
  const numeric = (up - 2 * middle + down) / (middle * (bump / 100) ** 2);
  close(convexity(1000, 5, 10, 5, 2), numeric, 0.05);
  const slope = (down - up) / (2 * (bump / 100));
  close(modifiedDuration(1000, 5, 10, 5, 2), slope / middle, 1e-3);
  const mod = modifiedDuration(1000, 5, 10, 5, 2);
  const conv = convexity(1000, 5, 10, 5, 2);
  const actual = bondPriceAt(1000, 5, 10, 3, 2);
  const linear = durationEstimate(middle, mod, -2);
  const better = convexityEstimate(middle, mod, conv, -2);
  assert.ok(actual > linear, 'duration alone undershoots');
  assert.ok(Math.abs(better - actual) < Math.abs(linear - actual) / 4, 'adding convexity is much closer');
});

test('forward prices follow the cost of carry', () => {
  // Hand calculation: 40 x e^(0.05 x 0.25) = 40.50 (Hull, forward on a non-dividend stock).
  close(forwardPrice(40, 5, 0, 0.25), 40.5, 0.005);
  close(forwardPrice(100, 5, 2, 1), 100 * Math.exp(0.03), 1e-9);
  close(forwardPrice(100, 3, 3, 5), 100, 1e-9);
  close(forwardAt(40, 5, 0, 0.25, 0), forwardPrice(40, 5, 0, 0.25), 1e-12);
  close(forwardAt(40, 5, 0, 0.25, 0.25), 40, 1e-12);
  // A forward struck at the fair price is worth nothing when it is made, and moves with the spot after.
  close(forwardValue(40, forwardPrice(40, 5, 0, 0.25), 5, 0, 0.25), 0, 1e-9);
  close(forwardValue(42, 40.5, 5, 0, 0.25), 42 - 40.5 * Math.exp(-0.0125), 1e-9);
});

test('the credit triangle gives the default probability from spread and recovery', () => {
  close(impliedDefaultProbability(150, 40), 0.025, 1e-12);
  close(impliedDefaultProbability(240, 40), 0.04, 1e-12); // Hull: a 240 bp spread with 40% recovery is a 4% hazard rate
  close(impliedDefaultProbability(100, 0), 0.01, 1e-12);
});

test('a futures margin account is topped up to the initial margin after a call', () => {
  // Hand calculation: 2 contracts x 100 units, initial 6,000 and maintenance 4,500 each, so 12,000 and 9,000.
  const prices = [1250, 1241, 1238.3, 1236.2, 1229.9, 1230.8];
  const long = marginAccount(prices, 'long', 2, 100, 6000, 4500);
  close(long.days[1].gain, -1800, 1e-6);
  close(long.days[1].before, 10200, 1e-6);
  close(long.days[2].before, 9660, 1e-6);
  close(long.days[3].before, 9240, 1e-6);
  close(long.days[4].before, 7980, 1e-6); // below 9,000
  close(long.days[4].deposit, 4020, 1e-6);
  close(long.days[4].after, 12000, 1e-6);
  close(long.days[5].before, 12180, 1e-6);
  close(long.deposits, 4020, 1e-6);
  close(long.total, (1230.8 - 1250) * 200, 1e-6);
  const short = marginAccount(prices, 'short', 2, 100, 6000, 4500);
  assert.equal(short.deposits, 0);
  close(short.total, -long.total, 1e-6);
  close(short.days[5].before, 12000 + 3840, 1e-6);
});

test('swap net payments match the Hull Intel and Microsoft table', () => {
  // Hull, Table 7.1: $100 million, 5% fixed against 6-month LIBOR paid every six months. LIBOR 4.2% gives 2.10m floating against 2.50m fixed.
  close(swapNet(100e6, 5, 4.2, 2), -0.4e6, 1e-3);
  close(swapNet(100e6, 5, 4.8, 2), -0.1e6, 1e-3);
  close(swapNet(100e6, 5, 5.3, 2), 0.15e6, 1e-3);
  close(swapNet(100e6, 5, 5.9, 2), 0.45e6, 1e-3);
  close(swapNet(1000, 4, 4, 1), 0, 1e-12);
});

test('strategy presets have their textbook payoffs', () => {
  const profile = (name: StrategyName) => {
    const legs = presetLegs(name);
    return { legs, ...strategyExtremes(legs), breakevens: strategyBreakevens(legs, 0, 400).map(x => Math.round(x * 1e6) / 1e6) };
  };
  // Straddle: pay 5 + 4. Breakevens 100 +/- 9, loss capped at 9, profit unlimited.
  const straddle = profile('straddle');
  assert.equal(straddle.maxProfit, Infinity);
  close(straddle.maxLoss, 9, 1e-9);
  assert.deepEqual(straddle.breakevens, [91, 109]);
  // Bull call spread: pay 6, receive 2. Max profit 10 - 4 = 6, max loss 4, breakeven 104.
  const bull = profile('bull_call_spread');
  close(bull.maxProfit, 6, 1e-9);
  close(bull.maxLoss, 4, 1e-9);
  assert.deepEqual(bull.breakevens, [104]);
  // Bear put spread: pay 5.5, receive 1.5. Max profit 10 - 4 = 6, breakeven 96.
  const bear = profile('bear_put_spread');
  close(bear.maxProfit, 6, 1e-9);
  close(bear.maxLoss, 4, 1e-9);
  assert.deepEqual(bear.breakevens, [96]);
  // Covered call: max profit (105 - 100) + 3 = 8; the stock can fall to zero, losing 100 - 3 = 97.
  const covered = profile('covered_call');
  close(covered.maxProfit, 8, 1e-9);
  close(covered.maxLoss, 97, 1e-9);
  assert.deepEqual(covered.breakevens, [97]);
  // Protective put: loss capped at (100 - 95) + 2 = 7, breakeven 102, unlimited profit.
  const protective = profile('protective_put');
  assert.equal(protective.maxProfit, Infinity);
  close(protective.maxLoss, 7, 1e-9);
  assert.deepEqual(protective.breakevens, [102]);
  // Iron condor: credit 1.5 + 1.5 - 0.5 - 0.5 = 2; wings 5 wide so the loss is 3; breakevens 88 and 112.
  const condor = profile('iron_condor');
  close(condor.maxProfit, 2, 1e-9);
  close(condor.maxLoss, 3, 1e-9);
  assert.deepEqual(condor.breakevens, [88, 112]);
  // Butterfly: debit 11 + 1.5 - 2 x 5 = 2.5; max profit 10 - 2.5 = 7.5 at 100; breakevens 92.5 and 107.5.
  const butterfly = profile('butterfly');
  close(butterfly.maxProfit, 7.5, 1e-9);
  close(butterfly.maxLoss, 2.5, 1e-9);
  assert.deepEqual(butterfly.breakevens, [92.5, 107.5]);
  close(strategyProfit(butterfly.legs, 100), 7.5, 1e-9);
  // Strangle: pay 2 + 2.5 with strikes 95 and 105, so breakevens are 90.5 and 109.5.
  assert.deepEqual(profile('strangle').breakevens, [90.5, 109.5]);
});

test('presets scale with the spot price and legs report their own profit', () => {
  const scaled = presetLegs('bull_call_spread', 50);
  assert.deepEqual(scaled.map(leg => [leg.strike, leg.premium]), [[50, 3], [55, 1]]);
  assert.equal(legProfit({ type: 'stock', side: 'short', strike: 100, premium: 0, qty: 2 }, 90), 20);
  assert.equal(legProfit({ type: 'put', side: 'long', strike: 100, premium: 4, qty: 3 }, 90), 18);
  assert.equal(legProfit({ type: 'call', side: 'short', strike: 100, premium: 4, qty: 1 }, 90), 4);
});

test('every form in the pack is named as asked, is short to describe, and draws its sample', () => {
  const names = DERIVATIVES.map(entry => entry.name);
  assert.deepEqual(names, ['option_strategy', 'black_scholes', 'option_greeks', 'binomial_tree', 'put_call_parity', 'futures_margin', 'interest_rate_swap', 'duration_convexity', 'credit_spread', 'forward_price']);
  for (const entry of DERIVATIVES) {
    assert.ok(entry.doc.length <= 230, `${entry.name} doc is ${entry.doc.length} characters`);
    assert.ok(entry.build(entry.sample), entry.name);
  }
});

test('every named strategy draws, and legs and presets agree', () => {
  for (const strategy of ['straddle', 'strangle', 'bull_call_spread', 'bear_put_spread', 'covered_call', 'protective_put', 'iron_condor', 'butterfly']) {
    assert.ok(buildForm({ type: 'option_strategy', strategy }), strategy);
  }
  const preset = buildForm({ type: 'option_strategy', strategy: 'bull_call_spread' })!;
  const custom = buildForm({ type: 'option_strategy', legs: [{ type: 'call', side: 'long', strike: 100, premium: 6 }, { type: 'call', side: 'short', strike: 110, premium: 2 }] })!;
  const payoff = (built: typeof preset) => built.figures.find(figure => figure.id === 'payoff');
  assert.deepEqual(payoff(preset), payoff(custom));
  assert.equal(buildForm({ type: 'option_strategy' }), undefined);
});

test('forms accept sensible shortcuts and refuse impossible numbers', () => {
  assert.ok(buildForm({ type: 'black_scholes', option: 'put' }));
  assert.ok(buildForm({ type: 'option_greeks', option: 'call' }));
  assert.ok(buildForm({ type: 'binomial_tree', option: 'call' }));
  assert.ok(buildForm({ type: 'credit_spread', spread: 200 }));
  assert.equal(buildForm({ type: 'credit_spread' }), undefined);
  assert.equal(buildForm({ type: 'futures_margin', prices: [100, 99], initial: 100, maintenance: 200 }), undefined);
  assert.equal(buildForm({ type: 'black_scholes', option: 'call', vol: 0 }), undefined);
  // 4 steps over 30 years at 50% interest with 5% volatility would imply a probability above one.
  assert.equal(buildForm({ type: 'binomial_tree', option: 'call', years: 30, rate: 50, vol: 5, steps: 4 }), undefined);
});

test('the Black-Scholes headline carries the price and greeks, and the margin headline its result', () => {
  const text = (built: NonNullable<ReturnType<typeof buildForm>>) => built.figures.map(figure => (figure.kind === 'text' ? figure.text : '')).join(' | ');
  const bs = text(buildForm({ type: 'black_scholes', option: 'call', spot: 42, strike: 40, years: 0.5, rate: 10, vol: 20 })!);
  assert.ok(bs.includes('Call $4.76') && bs.includes('delta 0.779'), bs);
  const margin = text(buildForm({ type: 'futures_margin', prices: [1250, 1241, 1238.3, 1236.2, 1229.9], contracts: 2, size: 100, initial: 6000, maintenance: 4500 })!);
  assert.ok(margin.includes('1 margin call') && margin.includes('$4,020'), margin);
});
