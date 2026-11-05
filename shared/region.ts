export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Size {
  width: number;
  height: number;
}

/** Smaller than this is a stray click, not a circle. */
const MIN_CIRCLE = 16;
/** Keeps the edges of what was circled in the picture. */
const CROP_MARGIN = 12;

export const isCircle = (bounds: Rect) => bounds.width >= MIN_CIRCLE && bounds.height >= MIN_CIRCLE;

/** The part of a screenshot to send. Takes display coordinates and returns image pixels. */
export function cropRect(bounds: Rect, display: Size, scale: number): Rect {
  const left = Math.max(0, bounds.x - CROP_MARGIN);
  const top = Math.max(0, bounds.y - CROP_MARGIN);
  const right = Math.min(display.width, bounds.x + bounds.width + CROP_MARGIN);
  const bottom = Math.min(display.height, bounds.y + bounds.height + CROP_MARGIN);
  return {
    x: Math.round(left * scale),
    y: Math.round(top * scale),
    width: Math.round((right - left) * scale),
    height: Math.round((bottom - top) * scale),
  };
}

/** Puts the prompt box under the circle, or above it if there is no room, always on screen. */
export function promptBoxPosition(circle: Rect, area: Rect, box: Size, gap = 16): { x: number; y: number } {
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
  const below = circle.y + circle.height + gap;
  const above = circle.y - gap - box.height;
  const fitsBelow = below + box.height <= area.y + area.height;
  const fitsAbove = above >= area.y;
  const y = fitsBelow ? below : fitsAbove ? above : area.y + area.height - box.height - gap;
  const x = circle.x + (circle.width - box.width) / 2;
  return {
    x: Math.round(clamp(x, area.x, area.x + area.width - box.width)),
    y: Math.round(clamp(y, area.y, area.y + area.height - box.height)),
  };
}
