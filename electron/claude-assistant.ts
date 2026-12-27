import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { LessonStream, type StreamItem } from '../shared/lesson-stream';
import { INSTRUCTIONS, SCREEN_NOTE, type Assistant, type AssistantCallbacks, type AssistantResult } from './lesson-assistant';

/** After this long the old conversation is over, and its screenshots only slow the next answer. */
const LIMITS = { turnTimeoutMs: 180_000, idleResetMs: 30 * 60_000, maxQuestions: 40 };
const SIGN_IN_CHECK_MS = 20_000;
const MAX_LINE_LENGTH = 8 * 1024 * 1024;
const MAX_QUESTION_LENGTH = 2000;
const DATA_URL = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/;

/** Fast enough for a first line in about two seconds, and good at building models. */
export const CLAUDE_MODEL = 'sonnet';

/** Where the Claude Code CLI is: the native installer's folder, or anywhere on PATH. */
export function locateClaude(env: NodeJS.ProcessEnv = process.env): string {
  if (env.CLAUDE_EXECUTABLE) {
    if (!existsSync(env.CLAUDE_EXECUTABLE)) throw new Error('CLAUDE_EXECUTABLE does not exist.');
    return env.CLAUDE_EXECUTABLE;
  }
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const folders = [path.join(homedir(), '.local', 'bin'), ...(env.PATH ?? env.Path ?? '').split(path.delimiter)];
  for (const folder of folders) {
    const candidate = path.join(folder, name);
    if (folder && existsSync(candidate)) return candidate;
  }
  throw new Error('Claude Code was not found. Install it from claude.com/code, run "claude" once to sign in, then ask again.');
}

/**
 * Everything that could let Claude act is switched off: no tools, no MCP servers, no settings,
 * hooks, plugins or CLAUDE.md files, and nothing is saved to its history.
 */
export function claudeArguments(instructionsFile: string, model: string): string[] {
  return [
    '--print',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--tools', '',
    '--strict-mcp-config',
    '--setting-sources', '',
    '--safe-mode',
    '--disable-slash-commands',
    '--permission-mode', 'dontAsk',
    '--no-session-persistence',
    '--system-prompt-file', instructionsFile,
    '--model', model,
    '--effort', process.env.OVERLAY_EFFORT ?? 'low',
  ];
}

export type ClaudeProcessFactory = (cwd: string, args: string[]) => ChildProcessWithoutNullStreams;
export type SignInCheck = () => Promise<boolean>;

const spawnClaude: ClaudeProcessFactory = (cwd, args) => spawn(locateClaude(), args, { cwd, windowsHide: true, stdio: 'pipe' });

const checkSignedIn: SignInCheck = () =>
  new Promise(resolve => {
    execFile(locateClaude(), ['auth', 'status', '--json'], { windowsHide: true, timeout: SIGN_IN_CHECK_MS }, (error, stdout) => {
      try {
        resolve(JSON.parse(stdout).loggedIn === true);
      } catch {
        // An older CLI without the command: let the question itself find out.
        resolve(!error);
      }
    });
  });

type Message = { type?: string; subtype?: string; event?: any; is_error?: boolean; result?: unknown; errors?: unknown };

const asError = (error: unknown) => (error instanceof Error ? error : new Error(String(error)));

/** Connects the overlay to the signed-in Claude Code CLI. It has no tools: all it can do is write lessons. */
export class ClaudeAssistant implements Assistant {
  private child?: ChildProcessWithoutNullStreams;
  private active = false;
  /** Questions sent this session, and results received. Claude answers them in order. */
  private sent = 0;
  private answered = 0;
  /** Goes up with every question and every stop, so an ask() that was replaced while Claude started gives way. */
  private attempt = 0;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private readonly limits: typeof LIMITS;
  /** Which question the current ask() is, so a stopped answer's leftovers are ignored. */
  private turn = 0;
  private stream = new LessonStream();
  private turnTimer?: ReturnType<typeof setTimeout>;
  private preparing?: Promise<void>;
  private serial = 0;

  constructor(
    private readonly cwd: string,
    private readonly callbacks: AssistantCallbacks,
    private readonly createProcess: ClaudeProcessFactory = spawnClaude,
    private readonly signedIn: SignInCheck = checkSignedIn,
    private readonly model = process.env.OVERLAY_MODEL ?? CLAUDE_MODEL,
    limits: Partial<typeof LIMITS> = {},
  ) {
    this.limits = { ...LIMITS, ...limits };
  }

  get busy(): boolean {
    return this.active;
  }

  /** Starts Claude ahead of time, so the first question doesn't wait for it. Failures wait for ask(). */
  warmUp(): void {
    this.prepare().catch(() => undefined);
  }

  private prepare(): Promise<void> {
    if (this.child) return Promise.resolve();
    this.preparing ??= this.start().finally(() => {
      this.preparing = undefined;
    });
    return this.preparing;
  }

  async ask(question: string, imageUrl?: string, imageSource: 'circled' | 'screen' = 'circled', about?: string): Promise<void> {
    if (this.active) throw new Error('Already working on a question.');
    const text = question.trim();
    if (!text || text.length > MAX_QUESTION_LENGTH) throw new Error(`A question must be 1 to ${MAX_QUESTION_LENGTH} characters.`);

    const attempt = ++this.attempt;
    this.active = true;
    clearTimeout(this.idleTimer);
    this.stream = new LessonStream();
    try {
      const image = imageUrl === undefined ? undefined : DATA_URL.exec(imageUrl);
      if (imageUrl !== undefined && !image) throw new Error('The picture could not be sent.');
      await this.prepare();
      if (attempt !== this.attempt) return;

      this.turnTimer = setTimeout(() => {
        // Its reply may never come, and later replies are matched up by counting, so start over.
        this.stop();
        this.finish({ outcome: 'error', message: 'Claude took too long to answer.' });
      }, this.limits.turnTimeoutMs);
      this.turnTimer.unref?.();

      const content: unknown[] = [{ type: 'text', text: [text, about, image && imageSource === 'screen' ? SCREEN_NOTE : undefined].filter(Boolean).join('\n\n') }];
      if (image) content.push({ type: 'image', source: { type: 'base64', media_type: image[1], data: image[2] } });
      this.turn = ++this.sent;
      this.send({ type: 'user', message: { role: 'user', content } });
    } catch (error) {
      if (attempt !== this.attempt) return;
      this.finish({ outcome: 'error', message: asError(error).message });
    }
  }

  async cancel(): Promise<void> {
    if (!this.active) return;
    this.attempt += 1;
    // Before the question is sent there is nothing to interrupt, and ask() notices on its own.
    if (this.turn !== 0) this.interrupt();
    this.finish({ outcome: 'cancelled' });
  }

  /** Ends the session. The next question starts a new one, with no memory of this one. */
  stop(): void {
    clearTimeout(this.idleTimer);
    const child = this.child;
    this.child = undefined;
    this.sent = 0;
    this.answered = 0;
    this.turn = 0;
    child?.kill();
  }

  private async start(): Promise<void> {
    if (!(await this.signedIn())) throw new Error('Claude Code is not signed in. Run "claude" in a terminal to sign in, then ask again.');
    const instructions = path.join(this.cwd, 'instructions.md');
    await writeFile(instructions, INSTRUCTIONS);
    const child = this.createProcess(this.cwd, claudeArguments(instructions, this.model));
    this.child = child;

    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      if (this.child !== child || line.length > MAX_LINE_LENGTH) return;
      let message: Message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      this.receive(message);
    });
    let errors = '';
    child.stderr.on('data', chunk => {
      errors = (errors + String(chunk)).slice(-400);
    });
    const lost = (message: string) => {
      if (this.child !== child) return;
      this.stop();
      this.finish({ outcome: 'error', message });
    };
    child.on('error', error => lost(`Could not start Claude: ${error.message}`));
    child.on('exit', () => lost(`Claude stopped unexpectedly${errors.trim() ? `: ${errors.trim().split('\n').pop()}` : ''}. Ask again to reconnect.`));
    child.stdin.on('error', () => lost('Lost the connection to Claude. Ask again to reconnect.'));
  }

  private send(message: unknown): void {
    if (!this.child?.stdin.writable) throw new Error('Claude is not connected.');
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private interrupt(): void {
    if (this.answered >= this.sent) return;
    try {
      this.send({ type: 'control_request', request_id: `stop-${++this.serial}`, request: { subtype: 'interrupt' } });
    } catch {
      // Already gone, so already stopped.
    }
  }

  private receive(message: Message): void {
    if (message.type === 'stream_event') {
      const delta = message.event?.delta;
      if (this.active && this.answered + 1 === this.turn && delta?.type === 'text_delta' && typeof delta.text === 'string') {
        this.deliver(this.stream.push(delta.text));
      }
      return;
    }
    if (message.type === 'control_request') {
      // Claude asking permission for something: it has no tools, so the answer is always no.
      const id = (message as { request_id?: string }).request_id;
      if (id) this.send({ type: 'control_response', response: { subtype: 'error', request_id: id, error: 'Not available.' } });
      return;
    }
    if (message.type === 'result') this.completeTurn(message);
  }

  private completeTurn(message: Message): void {
    this.answered += 1;
    if (!this.active || this.answered !== this.turn) return;
    if (message.is_error || message.subtype !== 'success') {
      const detail = typeof message.result === 'string' && message.result ? message.result : Array.isArray(message.errors) ? message.errors.join(' ') : '';
      return this.finish({ outcome: 'error', message: detail ? `Claude could not answer: ${detail.slice(0, 200)}` : 'Claude could not answer.' });
    }
    this.deliver(this.stream.end());
    if (this.stream.lineCount > 0) return this.finish({ outcome: 'lesson' });
    const text = this.stream.text;
    if (text && !text.startsWith('{')) return this.finish({ outcome: 'text', text });
    this.finish({ outcome: 'error', message: 'Claude finished without an answer.' });
  }

  private finish(result: AssistantResult): void {
    if (!this.active) return;
    this.active = false;
    this.turn = 0;
    clearTimeout(this.turnTimer);
    const spoke = result.outcome === 'lesson' || (result.outcome === 'error' && this.stream.lineCount > 0);
    this.callbacks.onFinished(spoke ? { outcome: 'lesson', lesson: this.stream.lesson() } : result);
    if (this.active || !this.child) return;
    if (this.sent >= this.limits.maxQuestions) return this.startFresh();
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.startFresh(), this.limits.idleResetMs);
    this.idleTimer.unref?.();
  }

  /** Forgets the conversation, and has a new session waiting so the next question is no slower. */
  private startFresh(): void {
    this.stop();
    this.warmUp();
  }

  private deliver(items: StreamItem[]): void {
    for (const item of items) this.callbacks.onItem(item);
  }
}
