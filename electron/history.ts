import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { validateOverlayLesson, type OverlayLesson } from '../shared/lesson';

const KEPT = 50;
const LESSON_FILE = /^lesson-\d+\.json$/;

export interface SavedLesson {
  file: string;
  lesson: OverlayLesson;
}

/** Finished lessons, kept on this computer so they can be replayed after a restart. Newest first. */
export class LessonHistory {
  private saved: SavedLesson[] = [];

  constructor(private readonly directory: string) {
    let names: string[] = [];
    try {
      names = readdirSync(directory).filter(name => LESSON_FILE.test(name));
    } catch {
      // Nothing has been saved yet.
    }
    for (const name of names) {
      const file = path.join(directory, name);
      try {
        this.saved.push({ file, lesson: validateOverlayLesson(JSON.parse(readFileSync(file, 'utf8'))) });
      } catch {
        // A damaged file, or one from an older format, is left out.
      }
    }
    this.saved.sort((a, b) => stamp(b.file) - stamp(a.file));
  }

  get lessons(): readonly SavedLesson[] {
    return this.saved;
  }

  add(lesson: OverlayLesson): void {
    // Two lessons in the same millisecond must not share a file.
    const time = Math.max(Date.now(), this.saved.length ? stamp(this.saved[0].file) + 1 : 0);
    const file = path.join(this.directory, `lesson-${time}.json`);
    mkdirSync(this.directory, { recursive: true });
    writeFileSync(file, JSON.stringify(lesson));
    this.saved.unshift({ file, lesson });
    for (const old of this.saved.splice(KEPT)) rmSync(old.file, { force: true });
  }

  clear(): void {
    for (const { file } of this.saved) rmSync(file, { force: true });
    this.saved = [];
  }
}

const stamp = (file: string) => Number(/lesson-(\d+)\.json$/.exec(file)?.[1] ?? 0);
