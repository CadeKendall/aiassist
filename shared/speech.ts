export interface SpeechClip {
  samples: Float32Array;
  rate: number;
}

const MAX_CHUNK = 300;

/** Splits an answer into sentences, so the first is heard while the rest are still being made. */
export function sentences(text: string): string[] {
  const found = text.replaceAll('`', '').replace(/\s+/g, ' ').trim().match(/.+?(?:[.!?](?=\s|$)|$)/g) ?? [];
  return found.map(sentence => sentence.trim().slice(0, MAX_CHUNK)).filter(Boolean);
}
