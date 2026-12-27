import { z } from 'zod';

const MAX_SAID = 8;

/** Something you clicked in a lesson, and what the lesson had told you by then. */
export interface PickedPart {
  name: string;
  title: string;
  said: string[];
}

const pickedSchema = z.object({
  name: z.string().trim().min(1).transform(name => name.slice(0, 80)),
  title: z.string().transform(title => title.slice(0, 120)),
  said: z.array(z.string().max(240)).transform(lines => lines.slice(-MAX_SAID)),
});

export function readPick(value: unknown): PickedPart | undefined {
  return pickedSchema.safeParse(value).data;
}

/**
 * Goes after the question. It carries the lesson with it, because a replayed lesson may be
 * from a conversation the AI no longer remembers.
 */
export function aboutNote({ name, title, said }: PickedPart): string {
  const told = said.length ? ` So far it said: ${said.join(' ')}` : '';
  return `(I clicked "${name}" in the lesson "${title || 'Lesson'}".${told})`;
}
