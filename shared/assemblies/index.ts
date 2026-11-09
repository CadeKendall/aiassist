import type { LessonStep } from '../lesson';
import type { Form } from '../packs/form';
import { undo, type Assembly } from './common';
import { FOUR_STROKE } from './engine';
import { HEART } from './heart';
import { DC_MOTOR, GEAR_TRAIN } from './machines';
import { CAM_FOLLOWER, FOUR_BAR, HYDRAULIC_PRESS, PLANETARY_GEAR } from './mechanisms';

export type { Assembly } from './common';

export const ASSEMBLIES = new Map<string, Form<Assembly>>([FOUR_STROKE, HEART, GEAR_TRAIN, DC_MOTOR, FOUR_BAR, PLANETARY_GEAR, CAM_FOLLOWER, HYDRAULIC_PRESS].map(entry => [entry.name, entry]));

/** What the model is told, built from the assemblies themselves so the two cannot drift apart. */
export const ASSEMBLY_INSTRUCTIONS = [...ASSEMBLIES.values()].map(entry => `- "${entry.name}": ${entry.doc}`).join('\n');

export function buildAssembly(value: unknown): Assembly | undefined {
  if (typeof value !== 'object' || value === null || !('type' in value)) return undefined;
  const { type, ...args } = value as { type: unknown };
  if (typeof type !== 'string') return undefined;
  try {
    return ASSEMBLIES.get(type)?.build(args);
  } catch {
    return undefined;
  }
}

export function assemblyProblem(value: unknown): string {
  const { type, ...args } = (typeof value === 'object' && value !== null ? value : {}) as { type?: unknown };
  const entry = typeof type === 'string' ? ASSEMBLIES.get(type) : undefined;
  return entry ? entry.explain(args) : `unknown model type: ${String(type).slice(0, 40)}`;
}

/** Where a stage is first mentioned in a sentence, or -1. */
function firstMention(text: string, words: readonly string[]): number {
  const places = words.map(word => text.search(new RegExp(`\\b${word}\\b`))).filter(place => place >= 0);
  return places.length ? Math.min(...places) : -1;
}

/** Which stage a sentence is about. One that names every stage is an overview, about none in particular. */
export function stageFromWords(assembly: Assembly, say: string, current?: string): string | undefined {
  const text = say.toLowerCase();
  const order = Object.keys(assembly.stages).filter(name => name !== assembly.idle);
  const named = order.map(name => ({ name, place: firstMention(text, assembly.stages[name].words) })).filter(entry => entry.place >= 0);
  if (named.length === 0 || (named.length === order.length && order.length > 1)) return undefined;
  if (named.length === 1) return named[0].name;
  // "From the lungs to the left atrium" is reaching the next one along.
  const next = order[current ? order.indexOf(current) + 1 : 0];
  if (next && named.some(entry => entry.name === next)) return next;
  // Otherwise a sentence is about what it starts with: "The carrier joins the planets".
  return named.reduce((first, entry) => (entry.place < first.place ? entry : first)).name;
}

// Measured from recorded lessons at normal speed.
const SPOKEN_WORDS_PER_SECOND = 2.2;
const SHORTEST_MOTION_SECONDS = 3;
const LONGEST_MOTION_SECONDS = 11;

/** A motion lasts as long as the sentence about it, so the model does not stop while it is still being described. */
export function motionSeconds(say: string): number {
  const words = say.trim().split(/\s+/).length;
  return Math.round(Math.min(LONGEST_MOTION_SECONDS, Math.max(SHORTEST_MOTION_SECONDS, words / SPOKEN_WORDS_PER_SECOND)) * 10) / 10;
}

export function leaveAndEnter(assembly: Assembly, current: string | undefined, next: string, say?: string): LessonStep[] {
  const entering = assembly.stages[next].steps.map(step =>
    say !== undefined && step.op === 'animate' && !step.loop ? { ...step, period: motionSeconds(say) } : step,
  );
  return [...(current ? undo(assembly.stages[current].steps) : (assembly.always ?? [])), ...entering];
}
