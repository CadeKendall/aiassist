import { z } from 'zod';
import type { LaidOut } from '../layout';

/** A short name someone would read on a diagram. */
export const label = z.string().min(1).max(40);
export const ident = z.string().regex(/^[a-zA-Z0-9_]{1,24}$/);

export interface Form<Built = LaidOut> {
  name: string;
  /** The fields and ids, as the model is told them. */
  doc: string;
  /** Sample arguments, which the tests build. */
  sample: unknown;
  build(args: unknown): Built | undefined;
  /** Why these arguments cannot be drawn, for the log. */
  explain(args: unknown): string;
}

interface LooseIssue {
  code: string;
  path: PropertyKey[];
  keys?: string[];
  origin?: string;
  maximum?: number;
  errors?: LooseIssue[][];
}
type Loose = Record<PropertyKey, unknown>;

const cut = (holder: Loose | undefined, key: PropertyKey | undefined, maximum: number | undefined): boolean => {
  if (!holder || key === undefined || maximum === undefined) return false;
  const value = holder[key];
  if (typeof value !== 'string' && !Array.isArray(value)) return false;
  holder[key] = value.slice(0, maximum);
  return true;
};

/** Fixes what can safely be fixed: fields it does not know, and text or lists that are too long. */
function repair(root: unknown, issues: readonly LooseIssue[]): boolean {
  let changed = false;
  for (const issue of issues) {
    const parent = issue.path.slice(0, -1).reduce<unknown>((at, key) => (at as Loose | undefined)?.[key], root) as Loose | undefined;
    const last = issue.path[issue.path.length - 1];
    if (issue.code === 'unrecognized_keys') {
      const holder = (last === undefined ? root : parent?.[last]) as Loose | undefined;
      for (const key of issue.keys ?? []) if (holder) changed = delete holder[key] || changed;
    } else if (issue.code === 'too_big') {
      changed = cut(parent, last, issue.maximum) || changed;
    } else if (issue.code === 'invalid_union') {
      const tooLong = issue.errors?.flat().find(option => option.code === 'too_big' && option.origin === 'string');
      changed = cut(parent, last, tooLong?.maximum) || changed;
    }
  }
  return changed;
}

function check<S extends z.ZodType>(schema: S, args: unknown): ReturnType<S['safeParse']> {
  let candidate = args;
  for (let attempt = 0; ; attempt++) {
    const parsed = schema.safeParse(candidate) as ReturnType<S['safeParse']>;
    if (parsed.success || attempt === 4) return parsed;
    if (attempt === 0) candidate = structuredClone(args);
    if (!repair(candidate, parsed.error!.issues as unknown as LooseIssue[])) return parsed;
  }
}

/** Checks a form's arguments before drawing. Bad arguments give nothing rather than a broken picture. */
export function form<S extends z.ZodType, Built = LaidOut>(name: string, doc: string, schema: S, sample: z.input<S>, draw: (args: z.output<S>) => Built): Form<Built> {
  return {
    name,
    doc,
    sample,
    build(args) {
      const parsed = check(schema, args);
      return parsed.success ? draw(parsed.data as z.output<S>) : undefined;
    },
    explain(args) {
      const parsed = check(schema, args);
      if (parsed.success) return `${name}: drawing failed`;
      const first = parsed.error!.issues[0];
      return `${name}: ${first.path.join('.') || 'arguments'}: ${first.message}`;
    },
  };
}
