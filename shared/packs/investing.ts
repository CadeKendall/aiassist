import { z } from 'zod';
import { chartFrame, dataToBoard, type Axes } from '../diagram';
import { AMBER, BLUE, FULL_CHART, GREEN, GREY, LEGEND_CHART, PURPLE, RED, Sheet, WHITE, clip, money, percent, range } from './kit';
import { form, label, type Form } from './form';

// Conventions: returns, rates and volatilities are percents, annual, compounded once a year,
// unless a comment says otherwise.

const pct = (low: number, high: number) => z.number().finite().min(low).max(high);
const price = z.number().finite().positive().max(1e7);
const bigMoney = z.number().finite().positive().max(1e9);
const signed = (value: number) => `${value >= 0 ? '+' : '-'}${percent(Math.abs(value))}`;
const fixed = (value: number, digits = 2) => value.toFixed(digits);

// ---- The math. Exported so tests can check it against known answers.

/** CAPM: the return the market asks for given beta. All in percent. */
export const capm = (riskFree: number, market: number, beta: number) => riskFree + beta * (market - riskFree);

/** Jensen's alpha: what the asset actually earned beyond what CAPM says it should. */
export const alphaOf = (actual: number, riskFree: number, market: number, beta: number) => actual - capm(riskFree, market, beta);

/** Return earned per unit of risk above the risk-free rate (percents in, ratio out). */
export const sharpe = (returnPercent: number, riskFree: number, volatility: number) => (returnPercent - riskFree) / volatility;

/**
 * Volatility of an equal-weighted portfolio of n stocks that each have volatility sigma and
 * the same pairwise correlation rho: variance = sigma^2 (1/n + (1 - 1/n) rho).
 */
export const portfolioRisk = (sigma: number, rho: number, n: number) => sigma * Math.sqrt(1 / n + (1 - 1 / n) * rho);

/** The risk that adding stocks can never remove: sigma times the square root of rho. */
export const marketRiskFloor = (sigma: number, rho: number) => sigma * Math.sqrt(rho);

/** Ordinary least squares of y on x. R^2 is 0 when y never changes. */
export function regression(xs: readonly number[], ys: readonly number[]): { slope: number; intercept: number; r2: number } {
  const n = xs.length;
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - meanX) ** 2;
    sxy += (xs[i] - meanX) * (ys[i] - meanY);
    syy += (ys[i] - meanY) ** 2;
  }
  const slope = sxy / sxx;
  return { slope, intercept: meanY - slope * meanX, r2: syy === 0 ? 0 : (sxy * sxy) / (sxx * syy) };
}

export interface Drawdown {
  /** Largest fall from a peak, as a fraction (0.25 is 25 percent). */
  depth: number;
  peak: number;
  trough: number;
  /** First index after the trough that gets back to the old peak. */
  recovery?: number;
}

/** The running peak at each point. */
export function runningPeak(values: readonly number[]): number[] {
  let high = -Infinity;
  return values.map(value => (high = Math.max(high, value)));
}

export function maxDrawdown(values: readonly number[]): Drawdown {
  let peakAt = 0;
  const best: Drawdown = { depth: 0, peak: 0, trough: 0 };
  values.forEach((value, index) => {
    if (value > values[peakAt]) peakAt = index;
    const depth = (values[peakAt] - value) / values[peakAt];
    if (depth > best.depth) Object.assign(best, { depth, peak: peakAt, trough: index });
  });
  if (best.depth > 0) {
    const recovery = values.findIndex((value, index) => index > best.trough && value >= values[best.peak]);
    if (recovery >= 0) best.recovery = recovery;
  }
  return best;
}

/** Fixed money bought each period against putting the whole sum in at the first price. */
export function dcaResult(amount: number, prices: readonly number[]) {
  const shares = prices.reduce((sum, p) => sum + amount / p, 0);
  const invested = amount * prices.length;
  const last = prices[prices.length - 1];
  const lumpShares = invested / prices[0];
  return {
    invested,
    shares,
    /** What each share cost on average: the harmonic mean of the prices. */
    averageCost: invested / shares,
    averagePrice: prices.reduce((a, b) => a + b, 0) / prices.length,
    lumpShares,
    finalValue: shares * last,
    lumpValue: lumpShares * last,
  };
}

/** Fisher: (1 + real) = (1 + nominal) / (1 + inflation). Percents in and out. */
export const fisherReal = (nominal: number, inflation: number) => ((1 + nominal / 100) / (1 + inflation / 100) - 1) * 100;

/** Gordon growth: price = next dividend / (required return - growth). Undefined unless growth is below the return. */
export const gordonPrice = (nextDividend: number, requiredPercent: number, growthPercent: number): number | undefined =>
  growthPercent < requiredPercent ? nextDividend / ((requiredPercent - growthPercent) / 100) : undefined;

export const movingAverage = (values: readonly number[], period: number): number[] =>
  values.slice(period - 1).map((_, start) => values.slice(start, start + period).reduce((a, b) => a + b, 0) / period);

export type Candle = readonly [number, number, number, number];
/** Open, high, low, close, made consistent: the high and low must cover the body. */
export const tidyCandle = ([open, high, low, close]: Candle): Candle => [open, Math.max(high, open, close), Math.min(low, open, close), close];

export interface Walk {
  filled: number;
  cost: number;
  average: number;
  /** How much was taken at each level, best price first. */
  taken: number[];
}

/** Walks an order through levels (best price first) and reports what it paid or received. */
export function walkBook(levels: readonly (readonly [number, number])[], size: number): Walk {
  let left = size;
  let cost = 0;
  const taken = levels.map(([p, available]) => {
    const part = Math.min(left, available);
    left -= part;
    cost += part * p;
    return part;
  });
  const filled = size - left;
  return { filled, cost, average: filled > 0 ? cost / filled : levels[0][0], taken };
}

// ---- Drawing helpers.

type Frame = ReturnType<typeof chartFrame>;
type Box = [number, number, number, number];

/** Puts labels beside their points, keeping clear of each other and of the chart's edge. */
class Labels {
  private taken: Box[] = [];

  constructor(private readonly sheet: Sheet, private readonly frame: Frame) {}

  hold(x: number, y: number, radius = 1.8): void {
    this.taken.push([x - radius, y - radius, x + radius, y + radius]);
  }

  /** Keeps labels off a line, given as board points. */
  holdPath(points: readonly (readonly [number, number])[]): void {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
      for (let k = 0; k <= steps; k++) this.hold(a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps, 1.2);
    }
  }

  put(x: number, y: number, text: string, gap = 2.4): void {
    const w = text.length * 1.6 + 1;
    const h = 3.6;
    const spots: [number, number][] = [
      [x + gap + w / 2, y - 2.8], [x + gap + w / 2, y + 2.8], [x + gap + w / 2, y],
      [x - gap - w / 2, y - 2.8], [x - gap - w / 2, y + 2.8], [x - gap - w / 2, y],
      [x, y - gap - h / 2], [x, y + gap + h / 2],
      [x + gap + w / 2, y - 6], [x + gap + w / 2, y + 6], [x - gap - w / 2, y - 6], [x - gap - w / 2, y + 6],
    ];
    let choice = spots[0];
    let worst = Infinity;
    for (const spot of spots) {
      const box: Box = [spot[0] - w / 2, spot[1] - h / 2, spot[0] + w / 2, spot[1] + h / 2];
      const outside = box[0] < Math.max(1, this.frame.left - 1) || box[2] > 159 || box[1] < this.frame.top - 1 || box[3] > this.frame.bottom + 1;
      const hits = this.taken.filter(other => box[0] < other[2] && other[0] < box[2] && box[1] < other[3] && other[1] < box[3]).length;
      const score = hits * 10 + (outside ? 1000 : 0);
      if (score < worst) {
        worst = score;
        choice = spot;
      }
    }
    this.sheet.text(choice[0], choice[1], text);
    this.taken.push([choice[0] - w / 2, choice[1] - h / 2, choice[0] + w / 2, choice[1] + h / 2]);
  }
}

/** A short line of text in the top left corner of a chart, where rising lines leave room. */
const corner = (sheet: Sheet, axes: Axes, text: string, row = 0) => {
  const frame = chartFrame(axes);
  sheet.text(frame.left + 2 + (text.length * 1.57) / 2, frame.top + 1.5 + row * 4, text);
};

/** Draws a plain explanation on the board for something that cannot be shown. */
const refuse = (sheet: Sheet, id: string, headline: string, lines: readonly string[]) => {
  sheet.add({ id, kind: 'text', x: 80, y: 30, color: RED, text: clip(headline, 76), size: 'medium', width: 150 }, 'step');
  lines.forEach((line, index) => sheet.text(80, 42 + index * 9, line));
  return sheet.result();
};

const whole = (value: number) => money(value >= 100 ? Math.round(value) : value);

const compact = (value: number) => {
  if (value >= 1e9) return `${Number((value / 1e9).toPrecision(3))}B`;
  if (value >= 1e6) return `${Number((value / 1e6).toPrecision(3))}M`;
  if (value >= 1000) return Math.round(value).toLocaleString('en-US');
  return String(Number(value.toPrecision(4)));
};

// ---- The forms.

const asset = z.strictObject({ text: label, beta: pct(-3, 5), actual: pct(-100, 300).optional() });
const SML_SAMPLE_ASSETS = [{ text: 'Utility', beta: 0.6, actual: 7 }, { text: 'Tech', beta: 1.5, actual: 9 }, { text: 'Index fund', beta: 1 }];

const point4 = z.tuple([price, price, price, price]);
const TYPICAL_CANDLES: Candle[] = [
  [100, 103, 99, 102], [102, 105, 101, 104], [104, 106, 102, 103], [103, 104, 99, 100], [100, 101, 96, 97], [97, 100, 95, 99],
  [99, 103, 98, 102], [102, 107, 101, 106], [106, 108, 104, 105], [105, 106, 101, 102], [102, 105, 100, 104], [104, 109, 103, 108],
];

const level = z.tuple([price, bigMoney]);
const TYPICAL_BIDS: [number, number][] = [[99.9, 200], [99.8, 350], [99.7, 500], [99.6, 800]];
const TYPICAL_ASKS: [number, number][] = [[100.1, 150], [100.2, 300], [100.3, 450], [100.4, 700]];

const TYPICAL_PRICES = [100, 90, 80, 70, 85, 95, 110, 105, 115, 120];
const returns = z.array(pct(-100, 1000)).max(48);
const TYPICAL_MARKET = [2.1, -1.4, 3.3, 0.8, -2.6, 1.9, 4.2, -0.5, 2.8, -3.1, 1.2, 0.4];
const TYPICAL_STOCK = [3.4, -2.2, 4.1, 0.5, -3.9, 2.0, 6.3, -1.1, 3.0, -4.2, 2.6, -0.3];

export const INVESTING: Form[] = [
  form(
    'security_market_line',
    'assets up to 6 [{text, beta, actual? return %}], risk_free and market (return %, default 3 and 8). Ids: chart, sml, market, assets, alpha',
    z.strictObject({ risk_free: pct(0, 30).optional(), market: pct(0, 50).optional(), assets: z.array(asset).min(1).max(6) }),
    { risk_free: 3, market: 8, assets: SML_SAMPLE_ASSETS },
    args => {
      const rf = args.risk_free ?? 3;
      const market = args.market ?? 8;
      const assets = args.assets;
      const sheet = new Sheet('sml');
      const betas = assets.map(a => a.beta);
      const xMin = Math.min(0, Math.min(...betas) - 0.2);
      const xMax = Math.max(1.5, Math.max(...betas) + 0.4);
      const ys = [capm(rf, market, xMin), capm(rf, market, xMax), market, ...assets.flatMap(a => (a.actual === undefined ? [] : [a.actual]))];
      const yRange = range(ys, false, 0.15);
      sheet.headline(`CAPM: expected return = ${percent(rf)} + beta x ${percent(market - rf)} market premium`);
      const axes = sheet.axes(FULL_CHART, [xMin, xMax], yRange, 'Beta (market risk)', 'Expected return (%)', 'chart');
      const labels = new Labels(sheet, chartFrame(axes));
      const at = (beta: number, y: number) => dataToBoard(axes, [beta, y]);
      if (assets.some(a => a.actual !== undefined)) {
        corner(sheet, axes, 'Above the line: undervalued');
        corner(sheet, axes, 'Below the line: overvalued', 1);
      }
      labels.holdPath([at(xMin, capm(rf, market, xMin)), at(xMax, capm(rf, market, xMax))]);
      sheet.section('sml', 'step', () => {
        sheet.plot(axes, [[xMin, capm(rf, market, xMin)], [xMax, capm(rf, market, xMax)]], BLUE);
        const [x, y] = at(0, rf);
        sheet.dot(x, y, GREY, 1.2);
        labels.hold(x, y);
        labels.put(x, y, `Risk-free ${percent(rf)}`);
      }, 'Security market line');
      // An asset sitting exactly on the market point shares its dot and label.
      const merged = assets.map(a => Math.abs(a.beta - 1) < 1e-9 && (a.actual === undefined || Math.abs(a.actual - market) < 0.05));
      sheet.section('market', 'step', () => {
        const [x, y] = at(1, market);
        sheet.dot(x, y, AMBER, 1.6);
        labels.hold(x, y);
        const names = assets.filter((_, i) => merged[i]).map(a => clip(a.text, 14));
        labels.put(x, y, clip(`Market ${percent(market)}${names.length ? ` (${names.join(', ')})` : ''}`, 40));
      });
      const spots = assets.map(a => at(a.beta, a.actual ?? capm(rf, market, a.beta)));
      const onLine = assets.map(a => at(a.beta, capm(rf, market, a.beta)));
      const shown = assets.map((_, i) => i).filter(i => !merged[i]);
      shown.forEach(i => labels.hold(...spots[i]));
      if (shown.length) {
        sheet.section('assets', 'step', () => {
          for (const index of shown) {
            const a = assets[index];
            const [x, y] = spots[index];
            const gain = a.actual === undefined ? 0 : alphaOf(a.actual, rf, market, a.beta);
            sheet.dot(x, y, a.actual === undefined ? PURPLE : gain >= 0 ? GREEN : RED, 1.5);
            labels.put(x, y, a.actual === undefined ? `${clip(a.text, 16)}: ${percent(capm(rf, market, a.beta))}` : clip(a.text, 18), 2.2);
          }
        });
      }
      const gaps = shown.filter(i => assets[i].actual !== undefined && Math.abs(alphaOf(assets[i].actual!, rf, market, assets[i].beta)) >= 0.05);
      if (gaps.length) {
        sheet.section('alpha', 'step', () => {
          for (const index of gaps) {
            const gain = alphaOf(assets[index].actual!, rf, market, assets[index].beta);
            sheet.line(spots[index], onLine[index], gain >= 0 ? GREEN : RED, { dashed: true });
            sheet.dot(onLine[index][0], onLine[index][1], WHITE, 0.8);
            labels.put((spots[index][0] + onLine[index][0]) / 2, (spots[index][1] + onLine[index][1]) / 2, `alpha ${signed(gain)}`, 1.2);
          }
        });
      }
      return sheet.result();
    },
  ),
  form(
    'diversification',
    'volatility (average stock, %), correlation (0 to 1, default 0.3), max_stocks (2 to 500, default 30). Ids: chart, curve, floor, diversifiable',
    z.strictObject({ volatility: pct(1, 200), correlation: pct(0, 1).optional(), max_stocks: z.number().int().min(2).max(500).optional() }),
    { volatility: 30, correlation: 0.3, max_stocks: 30 },
    args => {
      const sigma = args.volatility;
      const rho = args.correlation ?? 0.3;
      const max = args.max_stocks ?? 30;
      const sheet = new Sheet('div');
      const floor = marketRiskFloor(sigma, rho);
      const risk = (n: number) => portfolioRisk(sigma, rho, n);
      const ns = [...new Set(Array.from({ length: Math.min(max, 60) }, (_, i) => (max <= 60 ? i + 1 : Math.round(1 + (i * (max - 1)) / 59))))];
      sheet.headline(`${max} stocks cut risk from ${percent(sigma)} to ${percent(risk(max))}; ${percent(floor)} is market risk`);
      const axes = sheet.axes(FULL_CHART, [1, max], [0, sigma * 1.12], 'Number of stocks', 'Portfolio volatility (%)', 'chart');
      const frame = chartFrame(axes);
      const labels = new Labels(sheet, frame);
      const at = (n: number, y: number) => dataToBoard(axes, [n, y]);
      sheet.section('curve', 'step', () => {
        sheet.plot(axes, ns.map(n => [n, risk(n)]), BLUE, true);
        const [x1, y1] = at(1, sigma);
        sheet.dot(x1, y1, BLUE);
        labels.hold(x1, y1);
        labels.put(x1, y1, `1 stock: ${percent(sigma)}`);
        const [x2, y2] = at(max, risk(max));
        sheet.dot(x2, y2, BLUE);
        labels.hold(x2, y2);
        labels.put(x2, y2, `${max} stocks: ${percent(risk(max))}`);
      }, 'Portfolio risk');
      sheet.section('floor', 'step', () => {
        sheet.guide(axes, [1, floor], [max, floor], AMBER);
        const [, y] = at(max, floor);
        const text = `Market risk floor: ${percent(floor)}`;
        const below = y + 3.5 <= frame.bottom - 1;
        sheet.text(frame.right - 1 - (text.length * 1.57) / 2, below ? y + 3.5 : y - 3, text);
      }, 'Market risk floor');
      sheet.section('diversifiable', 'step', () => {
        const lines = Math.min(12, max - 1);
        for (let j = 1; j <= lines; j++) {
          const n = 1 + (j * (max - 1)) / (lines + 1);
          sheet.line(at(n, risk(n)), at(n, floor), RED);
        }
        const none = rho >= 0.999;
        const text = none ? 'Correlation 1: nothing to diversify' : 'Red: risk that adding stocks removes';
        sheet.text(none ? 80 : frame.right - 1 - (text.length * 1.57) / 2, none ? 48 : frame.top + 2.5, text);
      }, 'Diversifiable risk');
      return sheet.result();
    },
  ),
  form(
    'candlestick',
    'candles up to 20 as [open, high, low, close] ([] for a typical example), average (moving average period 2 to 10). Ids: chart, candles, average, bullish, bearish',
    z.strictObject({ candles: z.array(point4).max(20), average: z.number().int().min(2).max(10).optional() }),
    { candles: [], average: 3 },
    args => {
      const candles = (args.candles.length >= 2 ? args.candles : TYPICAL_CANDLES).map(tidyCandle);
      const n = candles.length;
      const sheet = new Sheet('candle');
      const bulls = candles.filter(c => c[3] >= c[0]).length;
      const closes = candles.map(c => c[3]);
      sheet.headline(`${n} candles: ${bulls} bullish (green), ${n - bulls} bearish (red). Last close ${money(closes[n - 1])}`);
      const chart = { x: 50, y: 47, width: 96, height: 82 };
      const axes = sheet.axes(chart, [0.5, n + 0.5], range(candles.flatMap(c => [c[1], c[2]]), false, 0.08), 'Period', 'Price', 'chart');
      const frame = chartFrame(axes);
      const slot = (frame.right - frame.left) / n;
      const bodyWidth = Math.min(6, slot * 0.6);
      sheet.section('candles', 'step', () => {
        candles.forEach(([open, high, low, close], index) => {
          const color = close >= open ? GREEN : RED;
          const [x, top] = dataToBoard(axes, [index + 1, high]);
          const [, bottom] = dataToBoard(axes, [index + 1, low]);
          sheet.line([x, top], [x, bottom], color);
          const [, a] = dataToBoard(axes, [index + 1, open]);
          const [, b] = dataToBoard(axes, [index + 1, close]);
          sheet.box(x, (a + b) / 2, bodyWidth, Math.max(0.5, Math.abs(a - b)), color);
        });
      }, 'Candles');
      if (args.average !== undefined && n - args.average + 1 >= 2) {
        const period = args.average;
        sheet.plot(axes, movingAverage(closes, period).map((value, index) => [index + period, value]), AMBER, false, 'average', 'step');
      }
      const mini = (id: string, up: boolean, top: number, title: string) => sheet.section(id, 'step', () => {
        const color = up ? GREEN : RED;
        sheet.text(138, top - 6, title);
        sheet.line([109, top], [109, top + 24], color);
        sheet.box(109, top + 12, 7, 12, color);
        const tags: [number, string][] = [[6, up ? 'Close' : 'Open'], [18, up ? 'Open' : 'Close']];
        for (const [offset, name] of tags) sheet.beside(113, top + offset, name, 'right', 0.5);
        sheet.beside(128, top + 1, 'Upper wick: high', 'right', 0.5);
        sheet.beside(128, top + 12, 'Body: open to close', 'right', 0.5);
        sheet.beside(128, top + 23, 'Lower wick: low', 'right', 0.5);
      }, title);
      mini('bullish', true, 19, 'Bullish: closes above open');
      mini('bearish', false, 55, 'Bearish: closes below open');
      return sheet.result();
    },
  ),
  form(
    'order_book',
    'bids, asks up to 8 each as [price, size] ([] for typical), order optional {side "buy"/"sell", size} walks the book. Ids: bids, asks, spread, order',
    z.strictObject({
      bids: z.array(level).max(8),
      asks: z.array(level).max(8),
      order: z.strictObject({ side: z.enum(['buy', 'sell']), size: bigMoney }).optional(),
    }),
    { bids: TYPICAL_BIDS, asks: TYPICAL_ASKS, order: { side: 'buy', size: 500 } },
    args => {
      const bids = [...(args.bids.length ? args.bids : TYPICAL_BIDS)].sort((a, b) => b[0] - a[0]);
      const asks = [...(args.asks.length ? args.asks : TYPICAL_ASKS)].sort((a, b) => a[0] - b[0]);
      const sheet = new Sheet('book');
      const bestBid = bids[0][0];
      const bestAsk = asks[0][0];
      if (bestBid >= bestAsk) {
        sheet.headline('Crossed book', 'spread', 'step');
        return refuse(sheet, 'order', 'This book cannot be drawn: a bid is at or above an ask', [`Best bid ${money(bestBid)} must be lower than best ask ${money(bestAsk)},`, 'otherwise the two orders would already have traded.']);
      }
      const spread = bestAsk - bestBid;
      const mid = (bestBid + bestAsk) / 2;
      sheet.headline(`Best bid ${money(bestBid)}, best ask ${money(bestAsk)}, spread ${money(spread)}`);
      const cumulative = (levels: typeof bids) => levels.reduce<number[]>((all, [, size]) => [...all, (all[all.length - 1] ?? 0) + size], []);
      const bidDepth = cumulative(bids);
      const askDepth = cumulative(asks);
      const scale = 33 / Math.max(bidDepth[bidDepth.length - 1], askDepth[askDepth.length - 1]);
      const rowY = (index: number) => 22 + index * 8;
      const widthOf = (depth: number) => Math.max(0.6, depth * scale);
      sheet.text(28, 14, 'Bids: buyers');
      sheet.text(92, 14, 'Asks: sellers');
      sheet.section('bids', 'step', () => {
        bids.forEach(([p, size], index) => {
          const w = widthOf(bidDepth[index]);
          sheet.box(45 - w / 2, rowY(index), w, 6, GREEN);
          sheet.text(52, rowY(index), money(p));
          sheet.text(45 - w - 1.5 - (compact(size).length * 1.57) / 2, rowY(index), compact(size));
        });
      }, 'Bids');
      sheet.section('asks', 'step', () => {
        asks.forEach(([p, size], index) => {
          const w = widthOf(askDepth[index]);
          sheet.box(75 + w / 2, rowY(index), w, 6, RED);
          sheet.text(68, rowY(index), money(p));
          sheet.text(75 + w + 1.5 + (compact(size).length * 1.57) / 2, rowY(index), compact(size));
        });
      }, 'Asks');
      sheet.text(60, 85, 'Bar = total size at this price or better');
      sheet.section('spread', 'step', () => {
        const lines = [`Best bid: ${money(bestBid)}`, `Best ask: ${money(bestAsk)}`, `Spread: ${money(spread)} (${percent((spread / mid) * 100)})`, `Mid price: ${money(mid)}`];
        lines.forEach((text, index) => sheet.text(141, 22 + index * 6, clip(text, 30)));
      }, 'Spread');
      if (args.order) {
        const { side, size } = args.order;
        const book = side === 'buy' ? asks : bids;
        const walk = walkBook(book, size);
        const best = book[0][0];
        const slip = side === 'buy' ? walk.average - best : best - walk.average;
        sheet.section('order', 'step', () => {
          let sofar = 0;
          walk.taken.forEach((part, index) => {
            sofar += part;
            if (part <= 0) return;
            const w = widthOf(sofar);
            sheet.box(side === 'buy' ? 75 + w / 2 : 45 - w / 2, rowY(index), w, 3, AMBER);
          });
          const lines = [
            `Market ${side} ${compact(size)}`,
            `Avg fill: ${money(walk.average)}`,
            `vs best ${side === 'buy' ? 'ask' : 'bid'}: ${money(best)}`,
            `Slippage: ${money(slip)} (${percent((slip / best) * 100)})`,
            walk.filled < size ? `Only ${compact(walk.filled)} filled` : `Filled all ${compact(size)}`,
          ];
          lines.forEach((text, index) => sheet.text(141, 52 + index * 6, clip(text, 30)));
        }, 'Market order');
      }
      return sheet.result();
    },
  ),
  form(
    'risk_return',
    'assets 2 to 8 [{text, return, risk}] (percent), risk_free (percent). Ids: chart, assets, riskfree, cal',
    z.strictObject({
      assets: z.array(z.strictObject({ text: label, return: pct(-50, 100), risk: pct(0.01, 200) })).min(2).max(8),
      risk_free: pct(0, 30).optional(),
    }),
    { assets: [{ text: 'Bonds', return: 4, risk: 5 }, { text: 'Stocks', return: 9, risk: 16 }, { text: 'Tech', return: 13, risk: 28 }, { text: 'Gold', return: 5, risk: 18 }], risk_free: 2 },
    args => {
      const rf = args.risk_free ?? 2;
      const sheet = new Sheet('rr');
      const scores = args.assets.map(a => sharpe(a.return, rf, a.risk));
      const top = scores.indexOf(Math.max(...scores));
      const winner = args.assets[top];
      const useful = scores[top] > 0;
      sheet.headline(useful ? `Best Sharpe ratio: ${clip(winner.text, 24)}, ${fixed(scores[top])}` : 'No asset beats the risk-free rate');
      const xMax = Math.max(...args.assets.map(a => a.risk)) * 1.25;
      const ys = [rf, ...args.assets.map(a => a.return), ...(useful ? [rf + scores[top] * xMax] : [])];
      const yRange = range(ys, false, 0.18);
      const axes = sheet.axes(FULL_CHART, [0, xMax], yRange, 'Risk: volatility (%)', 'Return (%)', 'chart');
      const labels = new Labels(sheet, chartFrame(axes));
      const at = (risk: number, ret: number) => dataToBoard(axes, [risk, ret]);
      args.assets.forEach(a => labels.hold(...at(a.risk, a.return)));
      if (useful) labels.holdPath([at(0, rf), at(xMax, rf + scores[top] * xMax)]);
      sheet.section('assets', 'step', () => {
        args.assets.forEach((a, index) => {
          const [x, y] = at(a.risk, a.return);
          sheet.dot(x, y, index === top && useful ? GREEN : BLUE, 1.5);
          labels.put(x, y, `${clip(a.text, 16)} (Sharpe ${fixed(scores[index])})`, 2.2);
        });
      }, 'Assets');
      sheet.section('riskfree', 'step', () => {
        const [x, y] = at(0, rf);
        sheet.dot(x, y, AMBER, 1.5);
        labels.hold(x, y);
        labels.put(x, y, `Risk-free ${percent(rf)}`);
      }, 'Risk-free');
      if (useful) {
        sheet.section('cal', 'step', () => {
          sheet.plot(axes, [[0, rf], [xMax, rf + scores[top] * xMax]], GREEN);
          const [x, y] = at(xMax * 0.97, rf + scores[top] * xMax * 0.97);
          labels.put(x, y, 'Capital allocation line', 1.5);
        }, 'Capital allocation line');
      }
      return sheet.result();
    },
  ),
  form(
    'beta_regression',
    'market and stock: paired return arrays (%, 3 to 48, same length; [] for typical), text (name). Ids: chart, points, fit, stats',
    z.strictObject({ market: returns, stock: returns, text: label.optional() })
      .refine(a => a.market.length === a.stock.length, 'market and stock need the same length')
      .refine(a => a.market.length === 0 || (a.market.length >= 3 && new Set(a.market).size > 1), 'need 3 or more market returns that are not all equal'),
    { market: [], stock: [] },
    args => {
      const market = args.market.length ? args.market : TYPICAL_MARKET;
      const stock = args.market.length ? args.stock : TYPICAL_STOCK;
      const name = args.text ?? 'Stock';
      const { slope, intercept, r2 } = regression(market, stock);
      const sheet = new Sheet('beta');
      sheet.headline(`${clip(name, 16)}: beta ${fixed(slope)}, alpha ${percent(intercept)} per period, R-squared ${fixed(r2)}`);
      const xRange = range(market, true, 0.1);
      const axes = sheet.axes(LEGEND_CHART, xRange, range([...stock, intercept + slope * xRange[0], intercept + slope * xRange[1]], true, 0.1), 'Market return (%)', `${clip(name, 20)} return (%)`, 'chart');
      sheet.section('points', 'step', () => {
        market.forEach((m, index) => sheet.dot(...(dataToBoard(axes, [m, stock[index]]) as [number, number]), BLUE, 0.9));
      }, 'Returns');
      sheet.section('fit', 'step', () => {
        sheet.plot(axes, [[xRange[0], intercept + slope * xRange[0]], [xRange[1], intercept + slope * xRange[1]]], GREEN);
        const [x, y] = dataToBoard(axes, [0, intercept]);
        sheet.dot(x, y, AMBER, 1.3);
      }, 'Fitted line');
      sheet.section('stats', 'step', () => {
        const lines = [`Beta = slope: ${fixed(slope)}`, 'Alpha = intercept:', `${percent(intercept)} per period`, `R-squared: ${fixed(r2)}`, `Market explains ${Math.round(r2 * 100)}%`, 'of the stock moves'];
        lines.forEach((text, index) => sheet.text(141, 20 + index * 6.5, clip(text, 30)));
      }, 'Statistics');
      return sheet.result();
    },
  ),
  form(
    'drawdown',
    'values (price or portfolio value over time, 3 to 200 positive numbers). Ids: value, peak, drawdown, maxdd, recovery',
    z.strictObject({ values: z.array(price).min(3).max(200) }),
    { values: [100, 108, 115, 120, 110, 95, 88, 92, 105, 118, 126, 130] },
    args => {
      const values = args.values;
      const sheet = new Sheet('dd');
      const peaks = runningPeak(values);
      const under = values.map((v, i) => ((v - peaks[i]) / peaks[i]) * 100);
      const dd = maxDrawdown(values);
      sheet.headline(dd.depth === 0 ? 'No drawdown: the value never fell below a peak' : `Maximum drawdown ${percent(dd.depth * 100)}${dd.recovery === undefined ? ', not yet recovered' : `, recovered at period ${dd.recovery}`}`);
      const top = sheet.axes({ x: 80, y: 27, width: 150, height: 37 }, [0, values.length - 1], range(values, false, 0.1), 'Period', 'Value', 'chart');
      const bottom = sheet.axes({ x: 80, y: 67, width: 150, height: 37 }, [0, values.length - 1], range(under, true, 0.15), 'Period', 'Below peak (%)', 'depth_chart');
      const index = (list: readonly number[]) => list.map((v, i) => [i, v] as [number, number]);
      sheet.plot(top, index(values), BLUE, false, 'value', 'step');
      sheet.plot(top, index(peaks), GREY, false, 'peak', 'step');
      sheet.plot(bottom, index(under), RED, false, 'drawdown', 'step');
      const upper = new Labels(sheet, chartFrame(top));
      const lower = new Labels(sheet, chartFrame(bottom));
      upper.holdPath(values.map((v, i) => dataToBoard(top, [i, v]) as [number, number]));
      upper.holdPath(peaks.map((v, i) => dataToBoard(top, [i, v]) as [number, number]));
      lower.holdPath(under.map((v, i) => dataToBoard(bottom, [i, v]) as [number, number]));
      sheet.section('maxdd', 'step', () => {
        if (dd.depth === 0) {
          sheet.text(80, 47, 'Flat or rising all the way');
          return;
        }
        const yMin = top.yMin;
        const yMax = top.yMax;
        sheet.guide(top, [dd.peak, yMin], [dd.peak, yMax], GREEN);
        sheet.guide(top, [dd.trough, yMin], [dd.trough, yMax], RED);
        const [px, py] = dataToBoard(top, [dd.peak, values[dd.peak]]);
        const [tx, ty] = dataToBoard(top, [dd.trough, values[dd.trough]]);
        sheet.dot(px, py, GREEN);
        sheet.dot(tx, ty, RED);
        upper.hold(px, py);
        upper.hold(tx, ty);
        upper.put(px, py, `Peak ${money(values[dd.peak])}`);
        upper.put(tx, ty, `Trough ${money(values[dd.trough])}`);
        const [bx, by] = dataToBoard(bottom, [dd.trough, under[dd.trough]]);
        sheet.dot(bx, by, RED);
        lower.hold(bx, by);
        lower.put(bx, by, `Max drawdown -${percent(dd.depth * 100)}`);
      }, 'Maximum drawdown');
      sheet.section('recovery', 'step', () => {
        if (dd.depth === 0) {
          sheet.text(80, 62, 'Nothing to recover from');
          return;
        }
        if (dd.recovery === undefined) {
          const [x, y] = dataToBoard(top, [values.length - 1, values[values.length - 1]]);
          upper.put(x, y, 'Not recovered yet', 1.5);
          return;
        }
        const [x, y] = dataToBoard(top, [dd.recovery, values[dd.recovery]]);
        sheet.dot(x, y, AMBER, 1.6);
        upper.hold(x, y);
        upper.put(x, y, `Recovered: period ${dd.recovery}`, 2);
      }, 'Recovery');
      return sheet.result();
    },
  ),
  form(
    'dollar_cost_averaging',
    'amount (each period), prices (one per period, up to 24; [] for typical). Versus lump sum at first price. Ids: chart, prices, buys, averages, compare',
    z.strictObject({ amount: bigMoney, prices: z.array(price).max(24) }),
    { amount: 100, prices: [100, 90, 80, 70, 85, 95, 110, 105, 115, 120] },
    args => {
      const amount = args.amount;
      const prices = args.prices.length >= 2 ? args.prices : TYPICAL_PRICES;
      const result = dcaResult(amount, prices);
      const sheet = new Sheet('dca');
      sheet.headline(`${money(amount)} a period: average cost ${money(result.averageCost)} vs average price ${money(result.averagePrice)}`);
      const axes = sheet.axes(LEGEND_CHART, [1, prices.length], range([...prices, result.averageCost, result.averagePrice], false, 0.15), 'Period', 'Share price', 'chart');
      sheet.plot(axes, prices.length > 1 ? prices.map((p, i) => [i + 1, p]) : [], BLUE, false, 'prices', 'step');
      sheet.section('buys', 'step', () => {
        prices.forEach((p, i) => sheet.dot(...(dataToBoard(axes, [i + 1, p]) as [number, number]), GREEN, 1.1));
      }, 'Purchases');
      sheet.section('averages', 'step', () => {
        sheet.plot(axes, [[1, result.averagePrice], [prices.length, result.averagePrice]], PURPLE);
        sheet.plot(axes, [[1, result.averageCost], [prices.length, result.averageCost]], AMBER);
      }, 'Averages');
      sheet.legend([{ color: BLUE, text: 'Share price' }, { color: GREEN, text: 'Buy each period' }, { color: PURPLE, text: `Avg price ${money(result.averagePrice)}` }, { color: AMBER, text: `Avg cost ${money(result.averageCost)}` }], 14);
      sheet.section('compare', 'step', () => {
        const lines = [
          `Total in: ${money(result.invested)}`,
          `DCA: ${compact(result.shares)} shares`,
          `Lump sum: ${compact(result.lumpShares)} shares`,
          `DCA worth ${whole(result.finalValue)}`,
          `Lump sum worth ${whole(result.lumpValue)}`,
        ];
        lines.forEach((text, index) => sheet.text(141, 48 + index * 6, clip(text, 30)));
      }, 'Comparison');
      return sheet.result();
    },
  ),
  form(
    'real_return',
    'nominal and inflation (annual %), years (1 to 60), principal (default 1000). Ids: chart, nominal, real, fisher',
    z.strictObject({ nominal: pct(-50, 20), inflation: pct(-5, 100), years: z.number().int().min(1).max(60).optional(), principal: pct(0.01, 5e5).optional() }),
    { nominal: 7, inflation: 3, years: 30, principal: 1000 },
    args => {
      const years = args.years ?? 30;
      const principal = args.principal ?? 1000;
      const real = fisherReal(args.nominal, args.inflation);
      const sheet = new Sheet('real');
      const grow = (rate: number, year: number) => principal * (1 + rate / 100) ** year;
      const line = (rate: number) => Array.from({ length: years + 1 }, (_, year) => [year, grow(rate, year)] as [number, number]);
      sheet.headline(`${percent(args.nominal)} nominal with ${percent(args.inflation)} inflation is ${percent(Number(real.toFixed(2)))} real`);
      const finals = [grow(args.nominal, years), grow(real, years)];
      const axes = sheet.axes(LEGEND_CHART, [0, years], range([principal, ...finals], false, 0.1), 'Years', 'Value', 'chart');
      const solo = (points: [number, number][]) => (points.length > 1 ? points : [points[0], [1, points[0][1]] as [number, number]]);
      sheet.plot(axes, solo(line(args.nominal)), BLUE, true, 'nominal', 'step');
      sheet.plot(axes, solo(line(real)), GREEN, true, 'real', 'step');
      sheet.legend([{ color: BLUE, text: `Nominal: ${whole(finals[0])}` }, { color: GREEN, text: `Real: ${whole(finals[1])}` }], 14);
      sheet.section('fisher', 'step', () => {
        const lines = ['Fisher relation', '1 + r = (1 + n) / (1 + i)', `= ${fixed(1 + args.nominal / 100, 4)} / ${fixed(1 + args.inflation / 100, 4)}`, `r = ${percent(Number(real.toFixed(3)))}`, `(n - i = ${percent(Number((args.nominal - args.inflation).toFixed(3)))} is only close)`];
        lines.forEach((text, index) => sheet.text(141, 34 + index * 6.5, clip(text, 34)));
      }, 'Fisher relation');
      return sheet.result();
    },
  ),
  form(
    'stock_valuation',
    'dividend (next year, per share), growth (% a year, forever), required (return %, must exceed growth). Ids: chart, curve, current, limit',
    z.strictObject({ dividend: price, growth: pct(-50, 100), required: pct(0.1, 100) }),
    { dividend: 2, growth: 4, required: 10 },
    args => {
      const { dividend, growth, required } = args;
      const sheet = new Sheet('ddm');
      const value = gordonPrice(dividend, required, growth);
      if (value === undefined || value > 1e10) {
        sheet.headline('Gordon growth model', 'price', 'step');
        if (value !== undefined) return refuse(sheet, 'limit', 'Price is unbounded: growth is almost equal to the return', [`The price would top $10B because g = ${Number(growth.toFixed(4))}% is`, `almost r = ${percent(required)}. Treat it as infinite and use`, 'a lower long-run growth rate or a two-stage model.']);
        return refuse(sheet, 'limit', 'Cannot value: growth must be below the required return', [`Growth ${percent(growth)} is not below required return ${percent(required)},`, 'so the formula D / (r - g) gives nonsense.', 'No company outgrows the economy forever: try a two-stage model.']);
      }
      sheet.headline(`Price = ${money(dividend)} / (${percent(required)} - ${percent(growth)}) = ${money(value)}`, 'price', 'step');
      const top = value * 2.4;
      const xMin = Math.min(growth, 0) - Math.max(2, required * 0.3);
      const xMax = required + (required - xMin) * 0.08;
      const cut = required - (dividend * 100) / top;
      const curve = Array.from({ length: 61 }, (_, i) => {
        const g = xMin + ((cut - xMin) * i) / 60;
        return [g, gordonPrice(dividend, required, g)!] as [number, number];
      });
      const axes = sheet.axes(FULL_CHART, [xMin, xMax], [0, top * 1.05], 'Growth rate g (% a year)', 'Share price', 'chart');
      const labels = new Labels(sheet, chartFrame(axes));
      sheet.plot(axes, curve, BLUE, false, 'curve', 'step');
      sheet.section('current', 'step', () => {
        const [x, y] = dataToBoard(axes, [growth, value]);
        sheet.dot(x, y, GREEN, 1.6);
        labels.hold(x, y);
        labels.put(x, y, `g = ${percent(growth)}: ${money(value)}`);
      }, 'Price at this growth');
      sheet.section('limit', 'step', () => {
        sheet.guide(axes, [required, 0], [required, top * 1.05], RED);
        const [x, y] = dataToBoard(axes, [required, top * 0.9]);
        sheet.text(x - 1.5 - (`g = r = ${percent(required)}`.length * 1.57) / 2, y, `g = r = ${percent(required)}`);
        sheet.text(x - 1.5 - 14, y + 4, 'price is infinite');
      }, 'Limit: g reaches r');
      return sheet.result();
    },
  ),
];
