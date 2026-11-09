import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const settingsSchema = z.object({ muted: z.boolean().catch(false), seeScreen: z.boolean().catch(true) });
export type Settings = z.infer<typeof settingsSchema>;

const DEFAULTS: Settings = { muted: false, seeScreen: true };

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
