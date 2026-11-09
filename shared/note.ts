import type { Rect } from './region';

export const contains = (rect: Rect, x: number, y: number) => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;

/** Keeps the whole note on screen. If it is taller than the screen, its title bar stays reachable. */
export function clampNote(note: Rect, screenWidth: number, screenHeight: number): Rect {
  return {
    ...note,
    x: Math.max(0, Math.min(note.x, screenWidth - note.width)),
    y: Math.max(0, Math.min(note.y, screenHeight - note.height)),
  };
}

const RIGHT_MARGIN_FRACTION = 0.04;

/** To the right of center, where it covers the least of what you are reading. */
export function defaultNotePosition(width: number, height: number, screenWidth: number, screenHeight: number): Rect {
  return clampNote({ x: screenWidth * (1 - RIGHT_MARGIN_FRACTION) - width, y: (screenHeight - height) / 2, width, height }, screenWidth, screenHeight);
}
