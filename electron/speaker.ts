import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { SpeechClip } from '../shared/speech';
import { downloadPinned, type PinnedFile } from './download';

const SOURCE = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231';

/** The Kokoro voice, Apache 2.0. Nothing is loaded unless it matched these hashes when it was downloaded. */
export const VOICE_FILES: Record<string, PinnedFile> = {
  'config.json': { url: `${SOURCE}/config.json`, sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f' },
  'tokenizer.json': { url: `${SOURCE}/tokenizer.json`, sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34' },
  'tokenizer_config.json': { url: `${SOURCE}/tokenizer_config.json`, sha256: 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20' },
  'onnx/model_quantized.onnx': { url: `${SOURCE}/onnx/model_quantized.onnx`, sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478' },
};

/** The voice takes about half a gigabyte of memory, so it goes when it has not been used for a while. */
const IDLE_MS = 3 * 60_000;
const SPEECH_TIMEOUT_MS = 60_000;

export interface VoiceProcess {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (message: any) => void): unknown;
  on(event: 'exit', listener: () => void): unknown;
  kill(): unknown;
}

export interface SpeakerOptions {
  directory: string;
  /** Starts the process that makes the sound, so the app stays responsive while it works. */
  start: (directory: string) => VoiceProcess;
  files?: Record<string, PinnedFile>;
  fetcher?: typeof fetch;
  idleMs?: number;
}

type Waiting = { resolve(clip: SpeechClip | null): void; timer: ReturnType<typeof setTimeout> };

/** Text to speech on this computer. */
export class Speaker {
  private readonly files: Record<string, PinnedFile>;
  private child?: VoiceProcess;
  private installing?: Promise<void>;
  private serial = 0;
  private readonly waiting = new Map<number, Waiting>();
  private idle?: ReturnType<typeof setTimeout>;

  constructor(private readonly options: SpeakerOptions) {
    this.files = options.files ?? VOICE_FILES;
  }

  get installed(): boolean {
    return Object.keys(this.files).every(name => existsSync(path.join(this.options.directory, name)));
  }

  install(onProgress?: (percent: number) => void): Promise<void> {
    this.installing ??= (async () => {
      for (const [name, file] of Object.entries(this.files)) {
        const destination = path.join(this.options.directory, name);
        if (existsSync(destination)) continue;
        await mkdir(path.dirname(destination), { recursive: true });
        // Only the model is big enough for its progress to mean anything.
        await downloadPinned(file, destination, this.options.fetcher, name.endsWith('.onnx') ? onProgress : undefined);
      }
    })().finally(() => {
      this.installing = undefined;
    });
    return this.installing;
  }

  /** Resolves null if it was cancelled or the voice failed, and the caller carries on without it. */
  say(text: string): Promise<SpeechClip | null> {
    clearTimeout(this.idle);
    const child = this.ensureChild();
    const id = ++this.serial;
    return new Promise(resolve => {
      const timer = setTimeout(() => this.stop(), SPEECH_TIMEOUT_MS);
      timer.unref?.();
      this.waiting.set(id, { resolve, timer });
      child.postMessage({ id, text });
    });
  }

  /** Drops everything not yet spoken. */
  cancel(): void {
    if (!this.waiting.size) return;
    this.child?.postMessage({ cancel: true });
    for (const id of [...this.waiting.keys()]) this.settle(id, null);
  }

  stop(): void {
    clearTimeout(this.idle);
    const child = this.child;
    this.child = undefined;
    for (const id of [...this.waiting.keys()]) this.settle(id, null);
    child?.kill();
  }

  private ensureChild(): VoiceProcess {
    if (this.child) return this.child;
    const child = this.options.start(this.options.directory);
    this.child = child;
    child.on('message', message => {
      if (this.child !== child) return;
      const { id, samples, rate, error } = message ?? {};
      if (error) console.error('The voice failed:', error);
      this.settle(id, samples instanceof Float32Array && typeof rate === 'number' ? { samples, rate } : null);
    });
    child.on('exit', () => {
      if (this.child === child) this.stop();
    });
    return child;
  }

  private settle(id: number, clip: SpeechClip | null): void {
    const waiting = this.waiting.get(id);
    if (!waiting) return;
    this.waiting.delete(id);
    clearTimeout(waiting.timer);
    waiting.resolve(clip);
    if (this.waiting.size || !this.child) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), this.options.idleMs ?? IDLE_MS);
    this.idle.unref?.();
  }
}
