import { figureProblem, figureSchema, lineSchema, partSchema, rootRadius, validateOverlayLesson, type LessonFigure, type LessonLine, type LessonPart, type OverlayLesson } from './lesson';

const MAX_PARTS = 100;
const MAX_FIGURES = 100;
const MAX_LINES = 60;
const MAX_TITLE = 120;

export type StreamItem =
  | { kind: 'title'; title: string }
  | { kind: 'part'; part: LessonPart }
  | { kind: 'figure'; figure: LessonFigure }
  | { kind: 'line'; line: LessonLine };

/**
 * Reads a lesson as it is written, one JSON object per line of text. Each piece is
 * checked on its own the moment it is complete, and a bad piece is skipped, because
 * the lines before it may already have been spoken. It is still only data: nothing
 * in it is ever executed.
 */
export class LessonStream {
  private buffer = '';
  private raw = '';
  private title = '';
  private readonly parts: LessonPart[] = [];
  private readonly figures = new Map<string, LessonFigure>();
  private readonly lines: LessonLine[] = [];
  private readonly ids = new Set<string>();

  get lineCount(): number {
    return this.lines.length;
  }

  /** Everything written so far, for a reply that turns out not to be a lesson. */
  get text(): string {
    return this.raw.trim();
  }

  /** Takes the next piece of text and returns whatever it completed. */
  push(text: string): StreamItem[] {
    this.raw += text;
    this.buffer += text;
    const pieces = this.buffer.split('\n');
    this.buffer = pieces.pop() ?? '';
    return pieces.flatMap(piece => this.read(piece));
  }

  /** The writer has finished, so a last line with no newline is complete too. */
  end(): StreamItem[] {
    const last = this.buffer;
    this.buffer = '';
    return this.read(last);
  }

  /** The finished lesson, for replaying. Undefined if too little of it was usable. */
  lesson(): OverlayLesson | undefined {
    try {
      return validateOverlayLesson({ version: 1, title: this.title || 'Lesson', parts: this.parts, ...(this.figures.size ? { figures: [...this.figures.values()] } : {}), lines: this.lines });
    } catch {
      return undefined;
    }
  }

  private read(text: string): StreamItem[] {
    let value: unknown;
    try {
      value = JSON.parse(text.trim());
    } catch {
      return [];
    }
    if (typeof value !== 'object' || value === null) return [];
    const record = value as Record<string, unknown>;
    if (typeof record.say === 'string') return this.readLine(record);
    if ('part' in record) return this.readPart(record.part);
    if ('figure' in record) return this.readFigure(record.figure);
    if (typeof record.title === 'string' && !this.title) {
      this.title = record.title.trim().slice(0, MAX_TITLE);
      return this.title ? [{ kind: 'title', title: this.title }] : [];
    }
    return [];
  }

  private readPart(value: unknown): StreamItem[] {
    const parsed = partSchema.safeParse(value);
    // A model and a diagram would land on top of each other, so the first one written wins.
    if (!parsed.success || this.parts.length >= MAX_PARTS || this.figures.size > 0) return [];
    const part = parsed.data;
    if (this.ids.has(part.id)) return [];
    if (part.shape === 'gear' && part.bore !== undefined && part.bore >= rootRadius(part.teeth, part.module)) return [];
    this.ids.add(part.id);
    this.parts.push(part);
    return [{ kind: 'part', part }];
  }

  private readFigure(value: unknown): StreamItem[] {
    const parsed = figureSchema.safeParse(value);
    if (!parsed.success || this.figures.size >= MAX_FIGURES || this.parts.length > 0) return [];
    const figure = parsed.data;
    if (this.ids.has(figure.id) || figureProblem(figure, this.figures)) return [];
    this.ids.add(figure.id);
    this.figures.set(figure.id, figure);
    return [{ kind: 'figure', figure }];
  }

  private readLine(record: Record<string, unknown>): StreamItem[] {
    if (this.lines.length >= MAX_LINES) return [];
    const steps = Array.isArray(record.steps)
      ? record.steps.filter(step => this.ids.has(String((step as { part?: unknown } | null)?.part)))
      : [];
    // Bad steps should not cost you the sentence, so the words alone are the fallback.
    const parsed = lineSchema.safeParse({ say: record.say, steps });
    const line = parsed.success ? parsed.data : lineSchema.safeParse({ say: record.say, steps: [] }).data;
    if (!line) return [];
    this.lines.push(line);
    return [{ kind: 'line', line }];
  }
}
