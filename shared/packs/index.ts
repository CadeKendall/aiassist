import type { LaidOut } from '../layout';
import { CODING } from './coding';
import { CORPORATE } from './corporate';
import { DERIVATIVES } from './derivatives';
import { ECONOMICS } from './economics';
import { FINANCE } from './finance';
import type { Form } from './form';
import { INVESTING } from './investing';
import { LLM } from './llm';
import { MECHANICAL } from './mechanical';

export const PACKS: Record<string, Form[]> = {
  Finance: FINANCE,
  'Investing and markets': INVESTING,
  'Derivatives and fixed income': DERIVATIVES,
  'Corporate finance and accounting': CORPORATE,
  'Economics and personal finance': ECONOMICS,
  Coding: CODING, 'LLM use': LLM, 'Mechanical engineering': MECHANICAL };

export const FORMS = new Map<string, Form>(Object.values(PACKS).flat().map(entry => [entry.name, entry]));

/** Draws a form, or gives nothing if there is no such form or its arguments are bad. */
export function buildForm(value: unknown): LaidOut | undefined {
  if (typeof value !== 'object' || value === null || !('type' in value)) return undefined;
  const { type, ...args } = value as { type: unknown };
  if (typeof type !== 'string') return undefined;
  try {
    return FORMS.get(type)?.build(args);
  } catch {
    return undefined;
  }
}

/** Why a diagram could not be drawn, for the log. */
export function formProblem(value: unknown): string {
  const { type, ...args } = (typeof value === 'object' && value !== null ? value : {}) as { type?: unknown };
  const entry = typeof type === 'string' ? FORMS.get(type) : undefined;
  if (!entry) return `unknown diagram type: ${String(type).slice(0, 40)}`;
  try {
    return entry.explain(args);
  } catch (error) {
    return `${entry.name}: ${String(error).slice(0, 120)}`;
  }
}

/** What the model is told, built from the forms themselves so the two cannot drift apart. */
export const FORM_INSTRUCTIONS = Object.entries(PACKS)
  .map(([pack, forms]) => `${pack}:\n${forms.map(entry => `- "${entry.name}": ${entry.doc}`).join('\n')}`)
  .join('\n');
