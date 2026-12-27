import type { SpeechClip } from '../shared/speech';
import { playClip } from './clip';

const ESTIMATED_CHARS_PER_SECOND = 15;
const START_TIMEOUT_MS = 1500;

export const estimateSpeechMs = (text: string) => Math.max(1200, (text.length / ESTIMATED_CHARS_PER_SECOND) * 1000);

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export type SpeechMode = 'voice' | 'timed';

const SPEECH_CLOCK_TICK_MS = 100;

function startSpeechClock(onProgress: (chars: number) => void): () => void {
  const startedAt = performance.now();
  onProgress(0);
  const timer = setInterval(() => onProgress(((performance.now() - startedAt) / 1000) * ESTIMATED_CHARS_PER_SECOND), SPEECH_CLOCK_TICK_MS);
  return () => clearInterval(timer);
}

/** Windows voices load late, so give them a moment before deciding there are none. */
async function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  const voices = speechSynthesis.getVoices();
  if (voices.length) return voices;
  await Promise.race([new Promise(resolve => speechSynthesis.addEventListener('voiceschanged', resolve, { once: true })), wait(1000)]);
  return speechSynthesis.getVoices();
}

/**
 * Speaks a line. `onStart` fires when the audio begins, which is what lets the
 * drawing follow the speech. Falls back to a silent timed line, so a missing or
 * stuck voice can never hang a lesson.
 */
export class Narrator {
  private voice?: SpeechSynthesisVoice;
  private ready?: Promise<void>;

  /** Lines already being turned into sound, so the next one is ready when this one ends. */
  private readonly clips = new Map<string, Promise<SpeechClip | null>>();
  private stopClip?: () => void;

  /** `makeSpeech` gives the better voice, or null to use the one Windows has. */
  constructor(
    private muted: boolean,
    private readonly makeSpeech?: (text: string) => Promise<SpeechClip | null>,
  ) {}

  /** Starts on a line that will be needed soon. */
  prefetch(text: string): void {
    if (this.muted || !this.makeSpeech || this.clips.has(text)) return;
    this.clips.set(text, this.makeSpeech(text).catch(() => null));
  }

  /** Muting cuts off the current line. The lesson carries on as captions. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.silence();
  }

  voiceName(): string {
    return this.voice?.name ?? 'none';
  }

  private prepare(): Promise<void> {
    this.ready ??= (async () => {
      const voices = await loadVoices();
      this.voice = voices.find(v => v.lang.startsWith('en') && /natural/i.test(v.name)) ?? voices.find(v => v.lang.startsWith('en')) ?? voices[0];
    })();
    return this.ready;
  }

  /** `onProgress` reports how many characters of the line have been reached. */
  async speak(text: string, onStart: () => void, onProgress: (chars: number) => void = () => {}): Promise<SpeechMode> {
    this.prefetch(text);
    const clip = await this.clips.get(text);
    this.clips.delete(text);
    if (clip && !this.muted) return this.speakClip(clip, text, onStart, onProgress);
    await this.prepare();
    if (this.muted || !this.voice) return this.speakSilently(text, onStart, onProgress);
    let shown = false;
    const show = () => {
      shown = true;
      onStart();
    };
    if (await this.speakAloud(text, show, onProgress)) return 'voice';
    // A voice that never started has not shown the line yet.
    if (shown) return 'timed';
    return this.speakSilently(text, onStart, onProgress);
  }

  stop(): void {
    this.clips.clear();
    this.silence();
  }

  private silence(): void {
    this.stopClip?.();
    this.stopClip = undefined;
    speechSynthesis.cancel();
  }

  private async speakClip(clip: SpeechClip, text: string, onStart: () => void, onProgress: (chars: number) => void): Promise<SpeechMode> {
    const playing = playClip(clip);
    this.stopClip = playing.stop;
    onStart();
    const startedAt = performance.now();
    const timer = setInterval(() => onProgress(((performance.now() - startedAt) / 1000 / playing.seconds) * text.length), SPEECH_CLOCK_TICK_MS);
    await playing.done;
    clearInterval(timer);
    return 'voice';
  }

  private async speakSilently(text: string, onStart: () => void, onProgress: (chars: number) => void): Promise<SpeechMode> {
    onStart();
    const stopClock = startSpeechClock(onProgress);
    await wait(estimateSpeechMs(text));
    stopClock();
    return 'timed';
  }

  /** Resolves true once the line has been spoken, false if it never started. */
  private speakAloud(text: string, onStart: () => void, onProgress: (chars: number) => void): Promise<boolean> {
    return new Promise(resolve => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = this.voice!;
      let started = false;
      let settled = false;
      let endGuard: ReturnType<typeof setTimeout> | undefined;
      let stopClock = () => {};

      const settle = (result: boolean) => {
        if (settled) return;
        settled = true;
        stopClock();
        clearTimeout(startGuard);
        clearTimeout(endGuard);
        resolve(result);
      };

      utterance.onstart = () => {
        started = true;
        clearTimeout(startGuard);
        onStart();
        stopClock = startSpeechClock(onProgress);
        // Some voices never report the end of a line.
        endGuard = setTimeout(() => settle(true), estimateSpeechMs(text) * 2 + 3000);
      };
      // Voices that report each word replace the estimate with the real position.
      utterance.onboundary = event => {
        stopClock();
        onProgress(event.charIndex);
      };
      utterance.onend = () => settle(started);
      utterance.onerror = () => settle(started);

      const startGuard = setTimeout(() => {
        speechSynthesis.cancel();
        settle(false);
      }, START_TIMEOUT_MS);

      speechSynthesis.speak(utterance);
    });
  }
}
