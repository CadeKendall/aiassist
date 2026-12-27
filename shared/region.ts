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

const PANEL_MARGIN = 24;
const PANEL_TOP = 72;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

/** Keeps the panel on screen, or at least its top if it is too tall. */
export function clampPanel(panel: Rect, area: Rect): Rect {
  return {
    ...panel,
    x: Math.round(clamp(panel.x, area.x, area.x + area.width - panel.width)),
    y: Math.round(clamp(panel.y, area.y, area.y + area.height - panel.height)),
  };
}

/** The right edge of the screen, where it covers the least of what you are working on. */
export function defaultPanelPosition(area: Rect, size: Size, remembered?: { x: number; y: number }): { x: number; y: number } {
  const { x, y } = remembered ?? { x: area.width - size.width - PANEL_MARGIN, y: PANEL_TOP };
  const placed = clampPanel({ x: area.x + x, y: area.y + y, ...size }, area);
  return { x: placed.x, y: placed.y };
}

/** Beside what you circled, on the side with the most room, so the panel can grow without covering it. */
export function panelBeside(target: Rect, area: Rect, size: Size, gap = 16): { x: number; y: number } {
  const right = area.x + area.width - (target.x + target.width);
  const left = target.x - area.x;
  const below = area.y + area.height - (target.y + target.height);
  const above = target.y - area.y;
  const placed = (x: number, y: number) => {
    const at = clampPanel({ x, y, ...size }, area);
    return { x: at.x, y: at.y };
  };
  if (Math.max(right, left) >= size.width + gap) return placed(right >= left ? target.x + target.width + gap : target.x - gap - size.width, target.y);
  const x = target.x + (target.width - size.width) / 2;
  if (Math.max(below, above) >= size.height + gap) return placed(x, below >= above ? target.y + target.height + gap : target.y - gap - size.height);
  return defaultPanelPosition(area, size);
}
