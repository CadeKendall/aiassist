import { BOARD_HEIGHT, BOARD_WIDTH, type LessonFigure, type LessonPart } from './lesson';

// Models make the same few mistakes. These fix them as each piece arrives, before anyone sees it.

const RADIAN_VALUES = [Math.PI / 6, Math.PI / 4, Math.PI / 3, Math.PI / 2, (2 * Math.PI) / 3, (3 * Math.PI) / 4, Math.PI, (3 * Math.PI) / 2, 2 * Math.PI];

/** A rotation like [0, 0, 1.57] was meant in radians, since nobody turns something 1.57 degrees. */
export function looksLikeRadians(rotation: readonly number[]): boolean {
  const used = rotation.filter(value => value !== 0);
  return used.length > 0 && used.every(value => RADIAN_VALUES.some(known => Math.abs(Math.abs(value) - known) < 0.02));
}

const MINIMUM_LUMINANCE = 0.1;

/** Near-black parts vanish against a dark desktop, so they are lifted just enough to see. */
export function visibleColor(hex: string): string {
  const channels = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
  const luminance = (0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]) / 255;
  if (luminance >= MINIMUM_LUMINANCE) return hex;
  const mix = (MINIMUM_LUMINANCE - luminance) / (1 - luminance);
  return `#${channels.map(value => Math.round(value + (255 - value) * mix).toString(16).padStart(2, '0')).join('')}`;
}

/** Half the width, height and depth, for simple parts lying square to the axes. */
export function halfExtents(part: LessonPart): [number, number, number] | undefined {
  if (part.rotation?.some(value => value !== 0) || part.repeat || part.around || part.mirror) return undefined;
  switch (part.shape) {
    case 'box':
      return [part.size[0] / 2, part.size[1] / 2, part.size[2] / 2];
    case 'cylinder':
    case 'cone':
      return [part.radius, part.height / 2, part.radius];
    case 'sphere':
      return [part.radius, part.radius, part.radius];
    case 'capsule':
      return [part.radius, part.radius + part.length / 2, part.radius];
    default:
      return undefined;
  }
}

/** The fraction of the smaller part's size that still counts as "meant to touch". */
const SNAP_FRACTION = 0.3;

/**
 * Closes a small gap between a part and one it was clearly meant to touch. A model that
 * misjudges by a little leaves parts hovering. Large gaps are left alone, since they
 * may be deliberate.
 */
export function snapSmallGap(part: LessonPart, earlier: readonly LessonPart[]): LessonPart {
  const own = halfExtents(part);
  if (!own || part.parent) return part;
  for (const other of earlier) {
    const theirs = halfExtents(other);
    if (!theirs || other.parent) continue;
    const distance = [0, 1, 2].map(axis => part.position[axis] - other.position[axis]);
    const gaps = distance.map((d, axis) => Math.abs(d) - own[axis] - theirs[axis]);
    // Lined up on two axes, and apart only on the third.
    const apart = [0, 1, 2].filter(axis => gaps[axis] > 1e-6);
    if (apart.length !== 1) continue;
    const axis = apart[0];
    if (gaps[axis] > SNAP_FRACTION * 2 * Math.min(own[axis], theirs[axis])) continue;
    const position: [number, number, number] = [...part.position];
    position[axis] -= Math.sign(distance[axis]) * gaps[axis];
    return { ...part, position };
  }
  return part;
}

/** Keeps a part from being the exact copy of an earlier one, which flickers on screen. */
export function isDuplicate(part: LessonPart, earlier: readonly LessonPart[]): boolean {
  const { id: _id, ...shape } = part;
  const signature = JSON.stringify(shape);
  return earlier.some(other => {
    const { id: _other, ...rest } = other;
    return JSON.stringify(rest) === signature;
  });
}

export function repairPart(part: LessonPart, earlier: readonly LessonPart[]): LessonPart {
  let fixed: LessonPart = { ...part, color: visibleColor(part.color) };
  if (fixed.rotation && looksLikeRadians(fixed.rotation)) {
    fixed = { ...fixed, rotation: fixed.rotation.map(value => (value * 180) / Math.PI) as [number, number, number] };
  }
  return snapSmallGap(fixed, earlier);
}

const within = (value: number, half: number, limit: number) => Math.min(limit - half, Math.max(half, value));
const halfSize = (figure: Extract<LessonFigure, { kind: 'box' | 'ellipse' }>): [number, number] =>
  figure.kind === 'box' ? [figure.width / 2, figure.height / 2] : [figure.rx, figure.ry];

const NUDGE_GAP = 2;

/** Pulls a shape fully onto the board and off any earlier shape it landed on. */
export function repairFigure(figure: LessonFigure, earlier: Iterable<LessonFigure>): LessonFigure {
  if (figure.kind !== 'box' && figure.kind !== 'ellipse') return figure;
  const [halfWidth, halfHeight] = halfSize(figure);
  let x = within(figure.x, halfWidth, BOARD_WIDTH);
  let y = within(figure.y, halfHeight, BOARD_HEIGHT);
  for (const other of earlier) {
    if (other.kind !== 'box' && other.kind !== 'ellipse') continue;
    const [otherWidth, otherHeight] = halfSize(other);
    const overlapX = halfWidth + otherWidth - Math.abs(x - other.x);
    const overlapY = halfHeight + otherHeight - Math.abs(y - other.y);
    if (overlapX <= 0 || overlapY <= 0) continue;
    if (overlapX < overlapY) x = within(x + (x >= other.x ? 1 : -1) * (overlapX + NUDGE_GAP), halfWidth, BOARD_WIDTH);
    else y = within(y + (y >= other.y ? 1 : -1) * (overlapY + NUDGE_GAP), halfHeight, BOARD_HEIGHT);
  }
  return { ...figure, x, y };
}
