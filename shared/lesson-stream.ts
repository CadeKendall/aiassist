import { layOut, type LaidOut, type Role } from './layout';
import { buildForm, formProblem } from './packs/index';
import { assemblyProblem, buildAssembly, leaveAndEnter, stageFromWords, type Assembly } from './assemblies/index';
import { isDuplicate, repairFigure, repairPart } from './model-repair';
import { diagramSchema, figureProblem, figureSchema, lineSchema, partSchema, rootRadius, validateOverlayLesson, type LessonFigure, type LessonLine, type LessonPart, type OverlayLesson } from './lesson';

const MAX_PARTS = 100;
const MAX_FIGURES = 100;
const MAX_LINES = 60;
const MAX_STEPS = 40;
const MAX_TITLE = 120;
/** A ready-made picture finishes building within this many lines, as lessons run about five or six. */
const STEP_LINES = 4;

const MAX_ANSWER_BLOCKS = 10;
const MAX_ANSWER_TEXT = 700;
const MAX_CODE_TEXT = 4000;

/** "read" lists the values the answer took from the screen, so a misread one can be spotted. */
export interface AnswerBlock {
  type: 'text' | 'code' | 'formula' | 'read';
  text: string;
}

const ANSWER_FIELDS = [
  ['answer', 'text', MAX_ANSWER_TEXT],
  ['code', 'code', MAX_CODE_TEXT],
  ['formula', 'formula', MAX_ANSWER_TEXT],
  ['read', 'read', MAX_ANSWER_TEXT],
] as const;

export type StreamItem =
  | { kind: 'title'; title: string }
  | { kind: 'part'; part: LessonPart }
  | { kind: 'figure'; figure: LessonFigure }
  | { kind: 'line'; line: LessonLine }
  /** A piece of a quick answer. The first piece of text is the answer itself. */
  | { kind: 'answer'; block: AnswerBlock }
  /** Show these now, without waiting for the next line. */
  | { kind: 'reveal'; steps: LessonLine['steps'] }
  /** Something was skipped, and why. Only for the log. */
  | { kind: 'problem'; message: string };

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
  /** Pieces no line has revealed yet, and how many lines have gone by without one doing so. */
  private readonly unrevealed = new Map<string, number>();
  private readonly shown = new Set<string>();
  /** Arrows laid out for you, which appear once both of their ends have. */
  private readonly autoLinks: { id: string; from: string; to: string }[] = [];
  /** Things meant to appear in turn. If a line does not show one, it brings on the next. */
  private readonly stepped: string[] = [];
  /** Laid-out boxes, which the lesson normally shows itself. */
  private readonly nodes: string[] = [];
  private firstStepsShown = false;
  /** A ready-made picture is complete, so anything drawn by hand would land on top of it. */
  private usedForm = false;
  /** A ready-made 3D model, and the stage it is at. */
  private assembly?: Assembly;
  private stage?: string;

  private readonly blocks: AnswerBlock[] = [];

  /** Pieces of a quick answer so far. */
  get answerCount(): number {
    return this.blocks.length;
  }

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
    for (const [field, type, limit] of ANSWER_FIELDS) {
      const text = record[field];
      if (typeof text === 'string') return this.readAnswer({ type, text: text.trim().slice(0, limit) });
    }
    if (this.blocks.length && Array.isArray(record.steps)) return this.readQuickSteps(record.steps);
    if ('part' in record) return this.withEarlyReveal(this.readPart(record.part));
    if ('figure' in record) return this.withEarlyReveal(this.readFigure(record.figure));
    if ('diagram' in record) return this.withEarlyReveal(this.readDiagram(record.diagram));
    if ('model' in record) return this.withEarlyReveal(this.readModel(record.model));
    if (typeof record.title === 'string' && !this.title) {
      this.title = record.title.trim().slice(0, MAX_TITLE);
      return this.title ? [{ kind: 'title', title: this.title }] : [];
    }
    return [];
  }

  private readAnswer(block: AnswerBlock): StreamItem[] {
    if (!block.text || this.blocks.length >= MAX_ANSWER_BLOCKS) return [];
    this.blocks.push(block);
    return [{ kind: 'answer', block }];
  }

  /** Labels and motion for a quick answer's picture, which has no spoken lines to carry them. */
  private readQuickSteps(written: unknown[]): StreamItem[] {
    if (this.assembly) return [];
    const steps = written.flatMap(step => {
      if (!this.ids.has(String((step as { part?: unknown } | null)?.part))) return [];
      return lineSchema.safeParse({ say: '-', steps: [step] }).data?.steps ?? [];
    });
    return steps.length ? [{ kind: 'reveal', steps: steps.slice(0, MAX_STEPS) }] : [];
  }

  /** A quick answer's picture has nothing to wait for, so all of it shows at once. */
  private revealAll(items: StreamItem[]): StreamItem[] {
    const steps: LessonLine['steps'] = [];
    const reveal = this.revealer(steps);
    for (const part of [...this.unrevealed.keys(), ...this.nodes, ...this.stepped, ...this.autoLinks.map(link => link.id)]) reveal(part);
    if (this.assembly && !this.stage) steps.push(...this.enterStage(this.assembly.idle));
    return steps.length ? [...items, { kind: 'reveal', steps }] : items;
  }

  private readPart(value: unknown): StreamItem[] {
    const parsed = partSchema.safeParse(value);
    // A model and a diagram would land on top of each other, so the first one written wins.
    if (!parsed.success || this.parts.length >= MAX_PARTS || this.figures.size > 0 || this.assembly) return [];
    if (parsed.data.parent && !this.ids.has(parsed.data.parent)) return [];
    if (isDuplicate(parsed.data, this.parts)) return [];
    const part = repairPart(parsed.data, this.parts);
    if (this.ids.has(part.id)) return [];
    if (part.shape === 'gear' && part.bore !== undefined && part.bore >= rootRadius(part.teeth, part.module)) return [];
    this.ids.add(part.id);
    this.parts.push(part);
    this.unrevealed.set(part.id, 0);
    return [{ kind: 'part', part }];
  }

  private readModel(value: unknown): StreamItem[] {
    if (this.parts.length > 0 || this.figures.size > 0) return [];
    const built = buildAssembly(value);
    if (!built) return [{ kind: 'problem', message: assemblyProblem(value) }];
    this.assembly = built;
    for (const part of built.parts) {
      this.ids.add(part.id);
      this.parts.push(part);
      if (!built.hidden.includes(part.id)) this.unrevealed.set(part.id, 1);
    }
    return built.parts.map(part => ({ kind: 'part', part }));
  }

  /** Steps to take the model to a stage, or none if it is there already. */
  private enterStage(next: string, say?: string): LessonLine['steps'] {
    if (!this.assembly || next === this.stage) return [];
    const steps = leaveAndEnter(this.assembly, this.stage, next, say);
    this.stage = next;
    return steps;
  }

  private stageSteps(say: string, written: unknown): LessonLine['steps'] {
    if (!this.assembly) return [];
    const asked = Array.isArray(written) ? (written.find(step => (step as { op?: unknown } | null)?.op === 'phase') as { name?: unknown } | undefined)?.name : undefined;
    const known = typeof asked === 'string' && Object.hasOwn(this.assembly.stages, asked) ? asked : undefined;
    const fromWords = this.lines.length > 0 ? stageFromWords(this.assembly, say, this.stage) : undefined;
    return this.enterStage(known ?? fromWords ?? this.assembly.idle, say);
  }

  private readFigure(value: unknown): StreamItem[] {
    const parsed = figureSchema.safeParse(value);
    if (!parsed.success || this.figures.size >= MAX_FIGURES || this.parts.length > 0 || this.usedForm) return [];
    return this.addFigure(parsed.data);
  }

  private addFigure(given: LessonFigure, role?: Role): StreamItem[] {
    if (this.ids.has(given.id) || figureProblem(given, this.figures)) return [];
    const figure = role ? given : repairFigure(given, this.figures.values());
    this.ids.add(figure.id);
    this.figures.set(figure.id, figure);
    if (role === 'auxiliary') this.unrevealed.set(figure.id, 1);
    if (role === 'step') this.stepped.push(figure.id);
    if (role === 'node') this.nodes.push(figure.id);
    if (!role) this.unrevealed.set(figure.id, 0);
    if (role === 'link' && figure.kind === 'link') this.autoLinks.push({ id: figure.id, from: figure.from, to: figure.to });
    return [{ kind: 'figure', figure }];
  }

  private readDiagram(value: unknown): StreamItem[] {
    if (this.parts.length > 0) return [];
    const parsed = diagramSchema.safeParse(value);
    const laidOut: LaidOut | undefined = parsed.success ? layOut(parsed.data) : buildForm(value);
    if (!laidOut) return [{ kind: 'problem', message: formProblem(value) }];
    this.usedForm = !parsed.success;
    const { figures, roles } = laidOut;
    return figures.flatMap(figure => (this.figures.size < MAX_FIGURES ? this.addFigure(figure, roles.get(figure.id) ?? 'node') : []));
  }

  private revealer(added: LessonLine['steps']): (part: string) => void {
    return part => {
      if (this.shown.has(part)) return;
      this.shown.add(part);
      this.unrevealed.delete(part);
      added.push({ op: 'show', part });
    };
  }

  /**
   * The first line is spoken as soon as it is written, usually before the picture exists, so
   * waiting for the next line leaves the first several seconds blank. It is also kept on that
   * line, so a replay shows it at the same point.
   */
  private withEarlyReveal(items: StreamItem[]): StreamItem[] {
    if (this.blocks.length) return this.revealAll(items);
    if (this.lines.length !== 1 || !items.some(item => item.kind === 'part' || item.kind === 'figure')) return items;
    const steps: LessonLine['steps'] = [];
    const reveal = this.revealer(steps);
    for (const part of [...this.unrevealed.keys()]) reveal(part);
    if (this.nodes.length) reveal(this.nodes[0]);
    if (this.assembly && !this.stage) steps.push(...this.enterStage(this.assembly.idle));
    if (!this.firstStepsShown && this.stepped.length) {
      this.firstStepsShown = true;
      this.stepped.slice(0, this.stepBatch()).forEach(reveal);
    }
    for (const link of this.autoLinks) {
      if (this.shown.has(link.from) && this.shown.has(link.to)) reveal(link.id);
    }
    if (!steps.length) return items;
    this.lines[0].steps = [...steps, ...this.lines[0].steps].slice(0, MAX_STEPS);
    return [...items, { kind: 'reveal', steps }];
  }

  private stepBatch(): number {
    return Math.ceil(this.stepped.length / STEP_LINES);
  }

  /** Lessons forget to reveal things. This reveals them, without undoing a deliberate later reveal. */
  private withReveals(steps: LessonLine['steps']): LessonLine['steps'] {
    const added: LessonLine['steps'] = [];
    const reveal = this.revealer(added);
    const keepsHidden = new Set(['hide', 'unhighlight', 'unlabel', 'stop', 'solid', 'uncut', 'animate']);
    for (const step of steps) {
      if (step.op === 'show') {
        this.shown.add(step.part);
        this.unrevealed.delete(step.part);
      } else if (!keepsHidden.has(step.op)) {
        reveal(step.part);
      }
    }
    const showsAStep = steps.some(step => !keepsHidden.has(step.op) && this.stepped.includes(step.part));
    if (!showsAStep) {
      const waiting = this.stepped.filter(part => !this.shown.has(part));
      waiting.slice(0, this.lines.length >= STEP_LINES - 1 ? waiting.length : this.stepBatch()).forEach(reveal);
    }
    // Written at least one line ago and still not revealed, so it was forgotten.
    for (const [part, age] of this.unrevealed) {
      if (age >= 1) reveal(part);
      else this.unrevealed.set(part, age + 1);
    }
    for (const link of this.autoLinks) {
      if (this.shown.has(link.from) && this.shown.has(link.to)) reveal(link.id);
    }
    return [...added, ...steps].slice(0, MAX_STEPS);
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
    // Added after checking, so a bad step from the model cannot cost the stage.
    // A ready-made model is driven only by its stages: a stray step could remove a label or break a linkage.
    line.steps = this.withReveals([...this.stageSteps(line.say, record.steps), ...(this.assembly ? [] : line.steps)]);
    this.lines.push(line);
    return [{ kind: 'line', line }];
  }
}
