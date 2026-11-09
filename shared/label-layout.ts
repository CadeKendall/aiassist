export interface LabelPosition {
  x: number;
  y: number;
}

/** A label's top-left corner where it would like to sit, and its size. */
export interface LabelBox extends LabelPosition {
  width: number;
  height: number;
  /** Where it sat before. Spots near here are favored, which stops it flipping between close solutions. */
  held?: LabelPosition;
}

export interface LabelBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface LabelLayoutOptions {
  /** Clear space kept between labels. */
  gap?: number;
  /** How close a spot must be to `held` to be favored, and how much extra distance that favor is worth. */
  hold?: number;
}

// Positions touching at exactly `gap` must not count as overlapping after rounding.
const TOLERANCE = 1e-6;

function isFree(x: number, y: number, box: LabelBox, placed: readonly LabelBox[], gap: number): boolean {
  return placed.every(
    other =>
      x >= other.x + other.width + gap - TOLERANCE ||
      x + box.width + gap <= other.x + TOLERANCE ||
      y >= other.y + other.height + gap - TOLERANCE ||
      y + box.height + gap <= other.y + TOLERANCE,
  );
}

/**
 * Distance is measured along the axes, so a move straight up or across beats a diagonal one.
 * The nearest free spot always has each coordinate either at the wanted position or against
 * another label's edge, so those combinations are the only ones worth trying.
 */
function nearestFree(box: LabelBox, placed: readonly LabelBox[], bounds: LabelBounds, gap: number, hold: number): LabelPosition {
  const maxX = Math.max(bounds.left, bounds.right - box.width);
  const maxY = Math.max(bounds.top, bounds.bottom - box.height);
  const wantedX = Math.min(maxX, Math.max(bounds.left, box.x));
  const wantedY = Math.min(maxY, Math.max(bounds.top, box.y));
  if (isFree(wantedX, wantedY, box, placed, gap)) return { x: wantedX, y: wantedY };

  const { held } = box;
  const xs = held ? [wantedX, held.x] : [wantedX];
  const ys = held ? [wantedY, held.y] : [wantedY];
  for (const other of placed) {
    xs.push(other.x - box.width - gap, other.x + other.width + gap);
    ys.push(other.y - box.height - gap, other.y + other.height + gap);
  }

  const search = (fits: (x: number, y: number) => boolean): LabelPosition | undefined => {
    let best: LabelPosition | undefined;
    let bestCost = Infinity;
    for (const x of xs) {
      for (const y of ys) {
        const staysNear = held !== undefined && Math.abs(x - held.x) + Math.abs(y - held.y) <= hold;
        const cost = Math.abs(x - box.x) + Math.abs(y - box.y) - (staysNear ? hold : 0);
        if (cost < bestCost && fits(x, y) && isFree(x, y, box, placed, gap)) {
          best = { x, y };
          bestCost = cost;
        }
      }
    }
    return best;
  };

  const inBounds = (x: number, y: number) => x >= bounds.left && x <= maxX && y >= bounds.top && y <= maxY;
  // When the bounds are too full, spilling past them is better than covering another label.
  return search(inBounds) ?? search(() => true)!;
}

/**
 * Finds a position for each label so that none overlap, moving each as little as it can.
 * Earlier labels take priority: each one is placed around those before it, so adding a
 * label to the end of the list never disturbs the others.
 */
export function layoutLabels(boxes: readonly LabelBox[], bounds: LabelBounds, options: LabelLayoutOptions = {}): LabelPosition[] {
  const { gap = 0, hold = 0 } = options;
  const placed: LabelBox[] = [];
  return boxes.map(box => {
    const spot = nearestFree(box, placed, bounds, gap, hold);
    placed.push({ x: spot.x, y: spot.y, width: box.width, height: box.height });
    return spot;
  });
}
