import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';

const TRANSCRIBE_TIMEOUT_MS = 90_000;

export interface PinnedFile {
  url: string;
  sha256: string;
}

export interface WhisperFiles {
  program: PinnedFile;
  model: PinnedFile;
}

// Nothing is run or loaded unless it matches these exact hashes.
export const WHISPER_FILES: WhisperFiles = {
  program: {
    url: 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip',
    sha256: '49dcc16de826f20bd53d44f947a1ae49dfa81f86cad67a64d80820cb192d674a',
  },
  model: {
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin',
    sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
  },
};

export interface WhisperOptions {
  directory: string;
  files?: WhisperFiles;
  fetcher?: typeof fetch;
  extract?: (zip: string, destination: string) => Promise<void>;
  run?: (program: string, args: string[], cwd: string) => ChildProcessWithoutNullStreams;
}

/** Windows ships this tar, and it unpacks zip files. */
function extractZip(zip: string, destination: string): Promise<void> {
  const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  return new Promise((resolve, reject) => {
    execFile(tar, ['-xf', zip, '-C', destination], { windowsHide: true }, error => (error ? reject(error) : resolve()));
  });
}

async function findFile(directory: string, name: string): Promise<string | undefined> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name) return full;
    if (entry.isDirectory()) {
      const found = await findFile(full, name);
      if (found) return found;
    }
  }
  return undefined;
}

/** Speech to text on this computer. Audio goes no further than a temporary file. */
export class WhisperEngine {
  private readonly directory: string;
  private readonly files: WhisperFiles;
  private readonly fetcher: typeof fetch;
  private readonly extract: (zip: string, destination: string) => Promise<void>;
  private readonly run: (program: string, args: string[], cwd: string) => ChildProcessWithoutNullStreams;
  private installing?: Promise<{ program: string; model: string }>;

  constructor(options: WhisperOptions) {
    this.directory = options.directory;
    this.files = options.files ?? WHISPER_FILES;
    this.fetcher = options.fetcher ?? fetch;
    this.extract = options.extract ?? extractZip;
    this.run = options.run ?? ((program, args, cwd) => spawn(program, args, { cwd, windowsHide: true, stdio: 'pipe' }));
  }

  /** Fetches anything missing. Calls onProgress with 0 to 100 only when downloading. */
  install(onProgress?: (percent: number) => void): Promise<{ program: string; model: string }> {
    this.installing ??= this.installNow(onProgress).catch(error => {
      // Lets the next attempt start over after a failed download.
      this.installing = undefined;
      throw error;
    });
    return this.installing;
  }

  async transcribe(wav: Uint8Array, onProgress?: (percent: number) => void): Promise<string> {
    const { program, model } = await this.install(onProgress);
    const file = path.join(tmpdir(), `aiassist-voice-${randomUUID()}.wav`);
    await writeFile(file, wav);
    try {
      const threads = String(Math.max(2, Math.floor(cpus().length / 2)));
      return await this.runProgram(program, ['-m', model, '-f', file, '-l', 'en', '-t', threads, '-nt', '-np']);
    } finally {
      await rm(file, { force: true });
    }
  }

  private async installNow(onProgress?: (percent: number) => void) {
    await mkdir(this.directory, { recursive: true });
    const modelPath = path.join(this.directory, 'ggml-base.en.bin');
    const programDirectory = path.join(this.directory, 'program');
    // Checked for the program itself, since antivirus software can remove it and leave the folder.
    const missingProgram = !existsSync(programDirectory) || !(await findFile(programDirectory, 'whisper-cli.exe'));
    const missingModel = !existsSync(modelPath);

    if (missingModel) await this.download(this.files.model, modelPath, onProgress);
    if (missingProgram) {
      const zip = path.join(this.directory, 'program.zip');
      await this.download(this.files.program, zip);
      const unpacking = `${programDirectory}.unpacking`;
      await rm(unpacking, { recursive: true, force: true });
      await mkdir(unpacking);
      await this.extract(zip, unpacking);
      await rm(programDirectory, { recursive: true, force: true });
      await rename(unpacking, programDirectory);
      await rm(zip, { force: true });
    }

    const program = await findFile(programDirectory, 'whisper-cli.exe');
    if (!program) throw new Error('The speech program download did not contain whisper-cli.exe.');
    return { program, model: modelPath };
  }

  /** Only a complete file with the right hash ever reaches its final name. */
  private async download(file: PinnedFile, destination: string, onProgress?: (percent: number) => void): Promise<void> {
    const partial = `${destination}.partial`;
    try {
      const response = await this.fetcher(file.url);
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

  private runProgram(program: string, args: string[], cwd = path.dirname(program)): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = this.run(program, args, cwd);
      let output = '';
      let settled = false;
      const settle = (action: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        action();
      };
      const timer = setTimeout(() => {
        child.kill();
        settle(() => reject(new Error('Speech recognition took too long.')));
      }, TRANSCRIBE_TIMEOUT_MS);
      timer.unref?.();
      child.stdout.on('data', chunk => {
        output += String(chunk);
      });
      child.stderr.on('data', () => undefined);
      child.on('error', error => settle(() => reject(error)));
      child.on('close', code => settle(() => (code === 0 ? resolve(output) : reject(new Error(`Speech recognition failed with code ${code}.`)))));
    });
  }
}
