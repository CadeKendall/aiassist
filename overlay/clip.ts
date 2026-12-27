import type { SpeechClip } from '../shared/speech';

let context: AudioContext | undefined;

/** Plays one piece of speech. `done` resolves when it ends or is stopped. */
export function playClip({ samples, rate }: SpeechClip): { done: Promise<void>; stop: () => void; seconds: number } {
  context ??= new AudioContext();
  void context.resume();
  const buffer = context.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(new Float32Array(samples), 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  const done = new Promise<void>(resolve => {
    source.onended = () => resolve();
  });
  source.start();
  return { done, stop: () => source.stop(), seconds: buffer.duration };
}
