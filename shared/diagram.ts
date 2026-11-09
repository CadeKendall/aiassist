import type { LessonFigure } from './lesson';

// The arithmetic behind 2D lessons, kept apart from the page so it can be tested.

export type Point = readonly [number, number];
export type Node = Extract<LessonFigure, { kind: 'box' | 'ellipse' }>;
export type Axes = Extract<LessonFigure, { kind: 'axes' }>;
export interface Frame {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Breaks text at spaces. A word longer than the limit is left whole. */
export function wrapText(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.trim().split(/\s+/)) {
    if (current && current.length + 1 + word.length > maxChars) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Where a line from the node's center toward a point crosses its outline. */
export function edgePoint(node: Node, toward: Point): Point {
  const dx = toward[0] - node.x;
  const dy = toward[1] - node.y;
  if (dx === 0 && dy === 0) return [node.x, node.y];
  if (node.kind === 'box') {
    const scale = Math.min(node.width / 2 / Math.abs(dx || 1e-9), node.height / 2 / Math.abs(dy || 1e-9));
    return [node.x + dx * scale, node.y + dy * scale];
  }
  const scale = 1 / Math.hypot(dx / node.rx, dy / node.ry);
  return [node.x + dx * scale, node.y + dy * scale];
}

const GAP = 1.2;

/**
 * The path of an arrow between two nodes, stopping just short of each. `bow` bends it
 * sideways, so a return arrow does not sit on top of the outward one.
 */
export function linkPath(from: Node, to: Node, bow = 0): { start: Point; end: Point; control?: Point } | undefined {
  const fromCenter: Point = [from.x, from.y];
  const toCenter: Point = [to.x, to.y];
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length === 0) return undefined;
  const control: Point | undefined = bow
    ? [(from.x + to.x) / 2 + ((to.y - from.y) / length) * bow, (from.y + to.y) / 2 - ((to.x - from.x) / length) * bow]
    : undefined;
  const start = edgePoint(from, control ?? toCenter);
  const end = edgePoint(to, control ?? fromCenter);
  const shorten = (point: Point, away: Point): Point => {
    const distance = Math.hypot(away[0] - point[0], away[1] - point[1]) || 1;
    return [point[0] + ((away[0] - point[0]) / distance) * GAP, point[1] + ((away[1] - point[1]) / distance) * GAP];
  };
  const startClear = shorten(start, control ?? end);
  const endClear = shorten(end, control ?? start);
  // The nodes touch or overlap, so there is no room for an arrow.
  if (!control && ((endClear[0] - startClear[0]) * (to.x - from.x) + (endClear[1] - startClear[1]) * (to.y - from.y) <= 0)) return undefined;
  return { start: startClear, end: endClear, control };
}

const LINK_SAMPLES = 32;
const LINK_CLEARANCE = 1.5;
const BOW_STEP = 6;
const MAX_BOW = 72;

/** Whether an arrow crosses one of these shapes, or leaves the board. */
export function linkHits(route: { start: Point; end: Point; control?: Point }, others: readonly Node[], boardWidth: number, boardHeight: number): boolean {
  const { start, end, control } = route;
  const bend = control ?? [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  for (let i = 0; i <= LINK_SAMPLES; i++) {
    const t = i / LINK_SAMPLES;
    const [x, y] = [0, 1].map(axis => (1 - t) ** 2 * start[axis] + 2 * (1 - t) * t * bend[axis] + t ** 2 * end[axis]);
    if (x < 0 || x > boardWidth || y < 0 || y > boardHeight) return true;
    for (const other of others) {
      const halfWidth = (other.kind === 'box' ? other.width / 2 : other.rx) + LINK_CLEARANCE;
      const halfHeight = (other.kind === 'box' ? other.height / 2 : other.ry) + LINK_CLEARANCE;
      if (Math.abs(x - other.x) < halfWidth && Math.abs(y - other.y) < halfHeight) return true;
    }
  }
  return false;
}

/**
 * The gentlest bend that takes an arrow around the other shapes. Returns the bend it was
 * given if it is already clear, or if nothing is.
 */
export function clearBow(from: Node, to: Node, others: readonly Node[], boardWidth: number, boardHeight: number, preferred = 0): number {
  const clear = (bow: number) => {
    const route = linkPath(from, to, bow);
    return route !== undefined && !linkHits(route, others, boardWidth, boardHeight);
  };
  if (clear(preferred)) return preferred;
  for (let size = BOW_STEP; size <= MAX_BOW; size += BOW_STEP) {
    for (const bow of [preferred + size, preferred - size]) if (clear(bow)) return bow;
  }
  return preferred;
}

/** Where an arrow's text goes: beside the line, on the outside of any bend, so the arrow stays visible. */
export function linkTextCenter(start: Point, end: Point, control: Point | undefined, width: number, height: number): Point {
  const middle: Point = control
    ? [(start[0] + 2 * control[0] + end[0]) / 4, (start[1] + 2 * control[1] + end[1]) / 4]
    : [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
  let normal: Point = [(end[1] - start[1]) / length, -(end[0] - start[0]) / length];
  const flip = control
    ? (control[0] - middle[0]) * normal[0] + (control[1] - middle[1]) * normal[1] < 0
    : normal[1] > 0 || (normal[1] === 0 && normal[0] < 0);
  if (flip) normal = [-normal[0], -normal[1]];
  const clearance = (Math.abs(normal[0]) * width) / 2 + (Math.abs(normal[1]) * height) / 2 + 0.8;
  return [middle[0] + normal[0] * clearance, middle[1] + normal[1] * clearance];
}

/** One stretch of a path, including its own start: two points is a line, three a quadratic curve, four a cubic. */
export type PathPiece = readonly Point[];

/** The pieces of a path through the points. Smooth curves pass through every point. */
export function pathPieces(points: readonly Point[], smooth = false): PathPiece[] {
  const pieces: PathPiece[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const start = points[i];
    const end = points[i + 1];
    if (!smooth || points.length < 3) {
      pieces.push([start, end]);
      continue;
    }
    const before = points[Math.max(i - 1, 0)];
    const after = points[Math.min(i + 2, points.length - 1)];
    const c1: Point = [start[0] + (end[0] - before[0]) / 6, start[1] + (end[1] - before[1]) / 6];
    const c2: Point = [end[0] - (after[0] - start[0]) / 6, end[1] - (after[1] - start[1]) / 6];
    pieces.push([start, c1, c2, end]);
  }
  return pieces;
}

/** The SVG path for a run of connected pieces. */
export function piecesPath(pieces: readonly PathPiece[]): string {
  const text = (point: Point) => `${round(point[0])} ${round(point[1])}`;
  let path = `M${text(pieces[0][0])}`;
  for (const piece of pieces) path += `${' LQC'[piece.length - 1]}${piece.slice(1).map(text).join(' ')}`;
  return path;
}

/** An SVG path through the points. Smooth curves pass through every point. */
export function pathThrough(points: readonly Point[], smooth = false): string {
  return piecesPath(pathPieces(points, smooth));
}

/** The part of a curve before `t`, which is still a curve of the same kind (de Casteljau). */
function pieceBefore(piece: PathPiece, t: number): Point[] {
  if (piece.length === 1) return [piece[0]];
  const next = piece.slice(1).map((point, i): Point => [piece[i][0] + (point[0] - piece[i][0]) * t, piece[i][1] + (point[1] - piece[i][1]) * t]);
  return [piece[0], ...pieceBefore(next, t)];
}

const TRIM_SAMPLES = 32;

/** The path with `length` removed from its end, measured along the path. Undefined if nothing would be left. */
export function trimPathEnd(pieces: readonly PathPiece[], length: number): PathPiece[] | undefined {
  const kept = [...pieces];
  let remaining = length;
  while (kept.length > 0) {
    const piece = kept[kept.length - 1];
    let after = piece[piece.length - 1];
    for (let i = TRIM_SAMPLES - 1; i >= 0; i--) {
      const before = pieceBefore(piece, i / TRIM_SAMPLES)[piece.length - 1];
      const step = Math.hypot(after[0] - before[0], after[1] - before[1]);
      if (step > remaining) {
        kept[kept.length - 1] = pieceBefore(piece, (i + 1 - remaining / step) / TRIM_SAMPLES);
        return kept;
      }
      remaining -= step;
      after = before;
    }
    kept.pop();
  }
  return undefined;
}

const HEAD_SPREAD = 0.45;
// Half of the stroke-width of "#board .flow" in overlay.css: a round cap reaches this far past the end of its path.
const FLOW_DOT_RADIUS = 0.65;

/** The path for an arrow's moving dots, ending so the dots stop behind the head. Null if the arrow is too short for any. */
export function arrowFlowPath(pieces: readonly PathPiece[], size = 3): string | null {
  const kept = trimPathEnd(pieces, size * Math.cos(HEAD_SPREAD) + FLOW_DOT_RADIUS);
  return kept ? piecesPath(kept) : null;
}

/** The three corners of an arrowhead at `tip`, pointing away from `from`. */
export function arrowHead(tip: Point, from: Point, size = 3): Point[] {
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  return [
    [tip[0], tip[1]],
    [tip[0] - size * Math.cos(angle - HEAD_SPREAD), tip[1] - size * Math.sin(angle - HEAD_SPREAD)],
    [tip[0] - size * Math.cos(angle + HEAD_SPREAD), tip[1] - size * Math.sin(angle + HEAD_SPREAD)],
  ];
}

/** Round numbers for an axis, spanning the range and never outside it. */
export function niceTicks(min: number, max: number, target = 5): number[] {
  const rough = (max - min) / Math.max(target, 1);
  const power = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / power;
  const step = (fraction < 1.5 ? 1 : fraction < 3 ? 2 : fraction < 7 ? 5 : 10) * power;
  const ticks: number[] = [];
  const first = Math.ceil(min / step - 1e-9);
  for (let n = first; n * step <= max + step * 1e-9; n++) ticks.push(Number((n * step).toPrecision(12)));
  return ticks;
}

export function formatTick(value: number): string {
  const size = Math.abs(value);
  if (size > 0 && size < 1e-3) return value.toExponential(0).replace('e+', 'e');
  // Thousands start at 10,000 so that years such as 2024 stay as they are.
  for (const [from, unit, name] of [[1e12, 1e12, 'T'], [1e9, 1e9, 'B'], [1e6, 1e6, 'M'], [1e4, 1e3, 'K']] as const) {
    if (size >= from) return `${Number((value / unit).toPrecision(3))}${name}`;
  }
  return String(Number(value.toPrecision(4)));
}

/** The inside of a chart, leaving room for its numbers and axis names. */
export function chartFrame(chart: { x: number; y: number; width: number; height: number }): Frame {
  return {
    left: chart.x - chart.width / 2 + 11,
    right: chart.x + chart.width / 2 - 2,
    top: chart.y - chart.height / 2 + 2,
    bottom: chart.y + chart.height / 2 - 9,
  };
}

/** Maps a point in the chart's own values onto the board, keeping it inside the axes. */
export function dataToBoard(axes: Axes, point: Point): Point {
  const frame = chartFrame(axes);
  const across = Math.min(1, Math.max(0, (point[0] - axes.xMin) / (axes.xMax - axes.xMin)));
  const up = Math.min(1, Math.max(0, (point[1] - axes.yMin) / (axes.yMax - axes.yMin)));
  return [frame.left + across * (frame.right - frame.left), frame.bottom - up * (frame.bottom - frame.top)];
}

/** Lightens a color that would disappear on the dark card. */
export function readableColor(hex: string): string {
  const channels = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
  const luminance = (0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]) / 255;
  const MINIMUM = 0.45;
  if (luminance >= MINIMUM) return hex;
  const mix = (MINIMUM - luminance) / (1 - luminance);
  return `#${channels.map(value => Math.round(value + (255 - value) * mix).toString(16).padStart(2, '0')).join('')}`;
}
