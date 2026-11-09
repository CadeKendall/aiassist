import { z } from 'zod';
import type { LaidOut } from '../layout';

/** A short name someone would read on a diagram. */
export const label = z.string().min(1).max(40);
export const ident = z.string().regex(/^[a-zA-Z0-9_]{1,24}$/);

export interface Form {
  name: string;
  /** The fields and ids, as the model is told them. */
  doc: string;
  /** Sample arguments, which the tests build. */
  sample: unknown;
  build(args: unknown): LaidOut | undefined;
}

/** Checks a form's arguments before drawing. Bad arguments give nothing rather than a broken picture. */
export function form<S extends z.ZodType>(name: string, doc: string, schema: S, sample: z.input<S>, draw: (args: z.output<S>) => LaidOut): Form {
  return {
    name,
    doc,
    sample,
    build(args) {
      const parsed = schema.safeParse(args);
      return parsed.success ? draw(parsed.data) : undefined;
    },
  };
}
