import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';

export interface PinnedFile {
  url: string;
  sha256: string;
}

/** Only a complete file with the right hash ever reaches its final name. Reports 0 to 100 as it goes. */
export async function downloadPinned(file: PinnedFile, destination: string, fetcher: typeof fetch = fetch, onProgress?: (percent: number) => void): Promise<void> {
  const partial = `${destination}.partial`;
  try {
    const response = await fetcher(file.url);
    if (!response.ok || !response.body) throw new Error(`Download failed with status ${response.status}.`);
    const total = Number(response.headers.get('content-length')) || 0;
    const hash = createHash('sha256');
    let received = 0;
    let lastPercent = -1;
    const body = Readable.fromWeb(response.body as ReadableStream);
    body.on('data', (chunk: Buffer) => {
      hash.update(chunk);
      received += chunk.length;
      const percent = total ? Math.floor((received / total) * 100) : 0;
      if (percent !== lastPercent) onProgress?.(percent);
      lastPercent = percent;
    });
    // Rejects on a network or disk error from either end.
    await pipeline(body, createWriteStream(partial));
    if (hash.digest('hex') !== file.sha256) throw new Error('The speech download failed its integrity check.');
    await rename(partial, destination);
  } finally {
    await rm(partial, { recursive: true, force: true });
  }
}
