import { BACKDROP_ID, BOARD_HEIGHT, BOARD_WIDTH, type LessonFigure } from '../lesson';
import { dataToBoard, type Axes, type Point } from '../diagram';
import type { LaidOut, Role } from '../layout';

// Shared drawing helpers for the subject packs. A form is plain code that turns a few checked
// numbers into figures, so the math is exact and the model only has to write one short line.

export const BLUE = '#4C8BF5';
export const GREEN = '#57C26B';
export const AMBER = '#F2B134';
export const RED = '#E8665A';
export const PURPLE = '#A77BEA';
export const TEAL = '#3CC6C0';
export const GREY = '#8A95A3';
export const PALETTE = [BLUE, GREEN, AMBER, RED, PURPLE, TEAL, '#F08FC0'];
export const WHITE = '#FFFFFF';

const MAX_FIGURE_TEXT = 80;
const MAX_GROUP_MEMBERS = 30;
const LEGEND_CHAR_LIMIT = 24;
const HEADLINE_WIDTH = 152;
const HEADLINE_CHARS = 76;
const SMALL_CHAR = 1.57;
const BOX_CHAR = 1.6;
const BOX_LINE = 3.5;

export const HEADLINE_Y = 4.5;
/** A chart that fills the board below a headline. */
export const FULL_CHART = { x: 80, y: 47, width: 150, height: 82 };
/** Leaves a column on the right for a legend. */
export const LEGEND_CHART = { x: 62, y: 47, width: 118, height: 82 };
const LEGEND_X = 124;

type Draft = LessonFigure extends infer F ? (F extends LessonFigure ? Omit<F, 'id'> & { id?: string } : never) : never;

export const clip = (text: string, limit = MAX_FIGURE_TEXT) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);
const within = (value: number, limit: number) => Math.max(0, Math.min(limit, value));

/** Shortens text to what a box of this size can hold, since a box cannot grow. */
export function fit(text: string, width: number, height: number): string {
  const perLine = Math.max(4, Math.floor((width - 3) / BOX_CHAR));
  const lines = Math.max(1, Math.floor((height - 1) / BOX_LINE));
  return clip(text, lines === 1 || !text.includes(' ') ? perLine : Math.floor(perLine * lines * 0.8));
}

const trimmed = (value: number, digits: number) => value.toFixed(digits).replace(/\.?0+$/, '');

export function money(value: number): string {
  const sign = value < 0 ? '-' : '';
  const size = Math.abs(value);
  if (size >= 1e9) return `${sign}$${trimmed(size / 1e9, 2)}B`;
  if (size >= 1e6) return `${sign}$${trimmed(size / 1e6, 2)}M`;
  if (size > 0 && size < 0.1) return `${sign}$${Number(size.toPrecision(3))}`;
  const cents = size < 10000 && Math.abs(size - Math.round(size)) >= 0.005;
  return `${sign}$${size.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;
}

export const percent = (value: number) => `${trimmed(value, 2) || '0'}%`;
export const count = (value: number) => Math.round(value).toLocaleString('en-US');

/** Padded so a line is not drawn along the very edge of its chart, and always includes zero if asked. */
export function range(values: readonly number[], includeZero = true, padding = 0.12): [number, number] {
  const all = includeZero ? [...values, 0] : [...values];
  const low = Math.min(...all);
  const high = Math.max(...all);
  const room = (high - low || Math.abs(high) || 1) * padding;
  return [includeZero && low === 0 ? 0 : low - room, high + room];
}

export class Sheet {
  readonly figures: LessonFigure[] = [];
  readonly roles = new Map<string, Role>();
  private generated = 0;
  private open?: string[];

  constructor(private readonly prefix: string) {}

  result(): LaidOut {
    // Axes, captions and the like appear as one, so the pointer does not tour them and a big
    // picture stays under the limit on how many things one line can reveal.
    const hasSteps = [...this.roles.values()].includes('step');
    const behind = this.figures.map(figure => figure.id).filter(id => {
      const role = this.roles.get(id);
      return (role === 'auxiliary' && id.startsWith(`${this.prefix}_`)) || (role === 'link' && !hasSteps);
    });
    if (behind.length) {
      for (const id of behind) this.roles.set(id, 'member');
      this.bundle(BACKDROP_ID, behind, 'auxiliary', {});
    }
    return { figures: this.figures, roles: this.roles };
  }

  private bundle(id: string, members: string[], role: Role, name: { text?: string }): void {
    if (members.length <= MAX_GROUP_MEMBERS) {
      this.add({ id, kind: 'group', members, ...name }, role);
      return;
    }
    const outer = this.open;
    const chunks: string[] = [];
    this.open = chunks;
    for (let start = 0; start < members.length; start += MAX_GROUP_MEMBERS) {
      this.add({ id: `${id}_${chunks.length}`, kind: 'group', members: members.slice(start, start + MAX_GROUP_MEMBERS) });
    }
    this.open = outer;
    this.add({ id, kind: 'group', members: chunks, ...name }, role);
  }

  add(draft: Draft, role: Role = 'auxiliary'): string {
    const id = draft.id ?? `${this.prefix}_${++this.generated}`;
    this.figures.push({ ...draft, id } as LessonFigure);
    if (this.open) {
      this.open.push(id);
      this.roles.set(id, 'member');
    } else {
      this.roles.set(id, role);
    }
    return id;
  }

  /** Draws several things that appear and highlight together, under one name. */
  section(id: string, role: Role, draw: () => void, text?: string): void {
    const outer = this.open;
    const members: string[] = [];
    this.open = members;
    draw();
    this.open = outer;
    this.bundle(id, members, role, text ? { text: clip(text) } : {});
  }

  text(x: number, y: number, text: string, size: 'small' | 'medium' | 'large' = 'small', id?: string): void {
    this.add({ ...(id ? { id } : {}), kind: 'text', x: within(x, BOARD_WIDTH), y: within(y, BOARD_HEIGHT), color: WHITE, text: clip(text, 120), size });
  }

  headline(text: string, id?: string, role?: Role): void {
    this.add({ ...(id ? { id } : {}), kind: 'text', x: 80, y: HEADLINE_Y, color: WHITE, text: clip(text, HEADLINE_CHARS), size: 'medium', width: HEADLINE_WIDTH }, role);
  }

  /** Text that starts to one side of a spot, rather than centered on it. */
  beside(x: number, y: number, text: string, side: 'left' | 'right' = 'right', gap = 1.5): void {
    this.text(x + (side === 'right' ? 1 : -1) * (gap + (text.length * SMALL_CHAR) / 2), y, text);
  }

  box(x: number, y: number, width: number, height: number, color: string, text?: string, id?: string, role?: Role): string {
    return this.add({ ...(id ? { id } : {}), kind: 'box', x, y, width, height, color, ...(text ? { text: fit(text, width, height) } : {}) }, role);
  }

  dot(x: number, y: number, color: string, radius = 1.4, id?: string): string {
    return this.add({ ...(id ? { id } : {}), kind: 'ellipse', x, y, rx: radius, ry: radius, color });
  }

  line(from: Point, to: Point, color: string, options: { arrow?: boolean; dashed?: boolean } = {}): string {
    const onBoard = ([x, y]: Point): [number, number] => [within(x, BOARD_WIDTH), within(y, BOARD_HEIGHT)];
    return this.add({ kind: 'line', points: [onBoard(from), onBoard(to)], color, ...options });
  }

  link(from: string, to: string, text?: string, color = '#C9D2DC'): string {
    return this.add({ id: `${from}-to-${to}`, kind: 'link', from, to, color, ...(text ? { text: clip(text) } : {}) }, 'link');
  }

  axes(box: { x: number; y: number; width: number; height: number }, xRange: [number, number], yRange: [number, number], xLabel: string, yLabel: string, id?: string): Axes {
    const axes = {
      id: id ?? `${this.prefix}_axes`,
      kind: 'axes' as const,
      ...box,
      xMin: xRange[0],
      xMax: xRange[1] > xRange[0] ? xRange[1] : xRange[0] + 1,
      yMin: yRange[0],
      yMax: yRange[1] > yRange[0] ? yRange[1] : yRange[0] + 1,
      xLabel: clip(xLabel),
      yLabel: clip(yLabel),
    };
    this.add(axes);
    return axes;
  }

  plot(axes: Axes, points: readonly (readonly [number, number])[], color: string, smooth = false, id?: string, role?: Role): void {
    this.add({ ...(id ? { id } : {}), kind: 'plot', axes: axes.id, points: points.map(([x, y]) => [x, y] as [number, number]), color, ...(smooth ? { smooth } : {}) }, role);
  }

  /** A dashed straight line across a chart, between two points in the chart's own values. */
  guide(axes: Axes, from: Point, to: Point, color = GREY): void {
    this.line(dataToBoard(axes, from), dataToBoard(axes, to), color, { dashed: true });
  }

  legend(entries: readonly { color: string; text: string }[], top = 14): void {
    entries.forEach((entry, index) => {
      const y = top + index * 7;
      this.line([LEGEND_X, y], [LEGEND_X + 5, y], entry.color);
      const label = clip(entry.text, LEGEND_CHAR_LIMIT);
      this.text(LEGEND_X + 7 + label.length * 0.78, y, label);
    });
  }
}
