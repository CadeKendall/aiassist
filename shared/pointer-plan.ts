import type { LessonStep } from './lesson';

export interface PointerTarget {
  /** What the thing is called, so it can be found in the sentence. */
  name: string;
  /** Arrows are only worth pointing at while something is flowing along them. */
  arrow: boolean;
}

export interface PointerStop {
  part: string;
  /** How far into the sentence, in characters, the pointer should go there. */
  at: number;
}

const MAX_STOPS = 4;
/** About a second of speech, so the pointer can arrive and be seen before it moves on. */
const MIN_CHARS_BETWEEN_STOPS = 18;
const MIN_WORD_LENGTH = 4;
/** Unnamed things go in the earlier part of the sentence, while there is still time to look. */
const UNNAMED_SHARE_OF_LINE = 0.7;
const NOT_ABOUT_A_THING = new Set<LessonStep['op']>(['hide', 'unhighlight', 'unlabel', 'stop', 'solid', 'uncut', 'animate']);

export const readableName = (id: string) => id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase();

function wordStart(text: string, word: string): number {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (at === 0 || !/[a-z0-9]/.test(text[at - 1])) return at;
  }
  return -1;
}

/** Where a sentence mentions this name: the whole name if it can, or else its longest word. */
export function findName(sentence: string, name: string): number {
  const text = sentence.toLowerCase();
  const wanted = name.toLowerCase().trim();
  if (!wanted) return -1;
  const whole = wordStart(text, wanted);
  if (whole >= 0) return whole;
  const words = wanted.split(/[^a-z0-9]+/).filter(word => word.length >= MIN_WORD_LENGTH).sort((a, b) => b.length - a.length);
  for (const word of words) {
    const found = wordStart(text, word.replace(/s$/, ''));
    if (found >= 0) return found;
  }
  return -1;
}

/** Decides what the pointer visits during a line, and when, from what the line does and says. */
export function planPointer(say: string, steps: readonly LessonStep[], targets: ReadonlyMap<string, PointerTarget>): PointerStop[] {
  const explicit = steps.some(step => step.op === 'point');
  const relevant = steps.filter(step => {
    if (explicit ? step.op !== 'point' : NOT_ABOUT_A_THING.has(step.op)) return false;
    const target = targets.get(step.part);
    return target !== undefined && (!target.arrow || step.op === 'flow' || step.op === 'point');
  });
  const labels = new Map<string, string>();
  for (const step of steps) if (step.op === 'label') labels.set(step.part, step.text);

  const parts = [...new Set(relevant.map(step => step.part))];
  const placed = parts.map(part => ({ part, at: Math.max(findName(say, labels.get(part) ?? ''), findName(say, targets.get(part)!.name)) }));
  const named = placed.filter(stop => stop.at >= 0);
  const unnamed = placed.filter(stop => stop.at < 0);
  const spaced = unnamed.map((stop, index) => ({ part: stop.part, at: Math.round((index / unnamed.length) * say.length * UNNAMED_SHARE_OF_LINE) }));

  // Things the sentence names are kept first, since those are the ones being talked about.
  const kept = [...named, ...spaced].slice(0, MAX_STOPS).sort((a, b) => a.at - b.at);
  const stops: PointerStop[] = [];
  for (const stop of kept) {
    const previous = stops[stops.length - 1];
    const at = previous ? Math.max(stop.at, previous.at + MIN_CHARS_BETWEEN_STOPS) : stop.at;
    if (at < say.length) stops.push({ part: stop.part, at });
  }
  return stops;
}
