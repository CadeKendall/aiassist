/** Awkward but legal inputs for the forms in shared/packs/investing.ts. */
const long = 'A rather long descriptive name here ok';
const wave = (n: number, base: number, swing: number) => Array.from({ length: n }, (_, i) => Math.round((base + swing * Math.sin(i / 3) + i * 0.4) * 100) / 100);
const candles = Array.from({ length: 20 }, (_, i) => {
  const open = 1000 + 37 * Math.sin(i) * 3;
  const close = open + (i % 2 ? -25 : 30) * (1 + (i % 3));
  return [open, Math.max(open, close) + 15, Math.min(open, close) - 20, close];
});
const levels = (start: number, step: number, n: number) => Array.from({ length: n }, (_, i) => [Math.round((start + step * i) * 100) / 100, 1000 * (i + 1) ** 2]);

export const INVESTING_STRESS: Record<string, unknown> = {
  investing_sml_many: { type: 'security_market_line', risk_free: 0, market: 50, assets: Array.from({ length: 6 }, (_, i) => ({ text: `${long.slice(0, 30)} ${i}`, beta: -2 + i * 1.4, actual: -20 + i * 18 })) },
  investing_sml_flat: { type: 'security_market_line', risk_free: 5, market: 5, assets: [{ text: 'Same', beta: 1 }, { text: 'Also same', beta: 1, actual: 5 }] },
  investing_div_wide: { type: 'diversification', volatility: 200, correlation: 1, max_stocks: 500 },
  investing_div_zero: { type: 'diversification', volatility: 1, correlation: 0, max_stocks: 2 },
  investing_candles_max: { type: 'candlestick', candles, average: 10 },
  investing_candles_flat: { type: 'candlestick', candles: [[5, 5, 5, 5], [5, 5, 5, 5], [5, 9, 1, 5]], average: 2 },
  investing_book_full: { type: 'order_book', bids: levels(9999, -0.01, 8).map(([p, s]) => [p, s * 1e4]), asks: levels(10000, 0.01, 8).map(([p, s]) => [p, s * 1e4]), order: { side: 'sell', size: 9e8 } },
  investing_book_thin: { type: 'order_book', bids: [[0.001, 1]], asks: [[0.002, 1]], order: { side: 'buy', size: 5 } },
  investing_book_crossed: { type: 'order_book', bids: [[101, 10]], asks: [[100, 10]] },
  investing_risk_many: { type: 'risk_return', risk_free: 30, assets: Array.from({ length: 8 }, (_, i) => ({ text: `${long.slice(0, 28)} ${i}`, return: -10 + i * 11, risk: 5 + i * 20 })) },
  investing_risk_none: { type: 'risk_return', risk_free: 5, assets: [{ text: 'Cash-like', return: 1, risk: 3 }, { text: 'Loser', return: -20, risk: 40 }] },
  investing_beta_max: { type: 'beta_regression', text: long, market: wave(48, 0, 30), stock: wave(48, 5, 90) },
  investing_beta_tiny: { type: 'beta_regression', market: [-100, 0, 1000], stock: [1000, -100, 0] },
  investing_dd_long: { type: 'drawdown', values: wave(200, 5000, 3000).map(v => Math.abs(v) + 1) },
  investing_dd_flat: { type: 'drawdown', values: [10, 10, 10, 11, 12] },
  investing_dca_max: { type: 'dollar_cost_averaging', amount: 1e9, prices: Array.from({ length: 24 }, (_, i) => 1e6 * (1 + (i % 5))) },
  investing_dca_tiny: { type: 'dollar_cost_averaging', amount: 0.01, prices: [0.0001, 0.0002] },
  investing_real_max: { type: 'real_return', nominal: 20, inflation: -5, years: 60, principal: 5e5 },
  investing_real_crushed: { type: 'real_return', nominal: 20, inflation: 100, years: 60, principal: 0.01 },
  investing_real_negative: { type: 'real_return', nominal: -50, inflation: -5, years: 1 },
  investing_val_near: { type: 'stock_valuation', dividend: 1e7, growth: 99, required: 100 },
  investing_val_blowup: { type: 'stock_valuation', dividend: 1e7, growth: 99.9999, required: 100 },
  investing_val_tiny: { type: 'stock_valuation', dividend: 0.001, growth: -50, required: 0.1 },
  investing_val_refused: { type: 'stock_valuation', dividend: 2, growth: 10, required: 10 },
};
