import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const settingsSchema = z.object({
  muted: z.boolean().catch(false),
  seeScreen: z.boolean().catch(true),
  /** Alt+Space opens the panel, instead of a window's system menu. */
  altSpace: z.boolean().catch(true),
  /** Keeps the app out of screenshots and screen sharing. */
  hidden: z.boolean().catch(false),
  /** Where you dragged the panel, measured from the corner of the screen it was on. */
  panel: z.object({ x: z.number(), y: z.number() }).optional().catch(undefined),
});
export type Settings = z.infer<typeof settingsSchema>;

const DEFAULTS: Settings = { muted: false, seeScreen: true, altSpace: true, hidden: false };

/** A missing or damaged file just means the defaults. */
export function loadSettings(file: string): Settings {
  try {
    return settingsSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(file: string, settings: Settings): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2));
}
