import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { WhisperEngine, type WhisperFiles } from '../electron/whisper';
import { cleanTranscript, encodeWav } from '../shared/wav';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const ZIP = 'fake zip';
const MODEL = 'fake model';
const files: WhisperFiles = {
  program: { url: 'https://example.test/program.zip', sha256: sha(ZIP) },
  model: { url: 'https://example.test/model.bin', sha256: sha(MODEL) },
};

function engine(options: { model?: string; exitCode?: number; output?: string } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'whisper-test-'));
  const fetched: string[] = [];
  const runs: { program: string; args: string[]; audio: string }[] = [];
  const fetcher = (async (url: string) => {
    fetched.push(url);
    const body = url === files.model.url ? (options.model ?? MODEL) : ZIP;
    return new Response(body, { headers: { 'content-length': String(body.length) } });
  }) as unknown as typeof fetch;
  const whisper = new WhisperEngine({
    directory,
    files,
    fetcher,
    extract: async (_zip, destination) => {
      await mkdir(path.join(destination, 'Release'));
      await writeFile(path.join(destination, 'Release', 'whisper-cli.exe'), 'exe');
    },
    run: (program, args) => {
      runs.push({ program, args, audio: readFileSync(args[args.indexOf('-f') + 1], 'latin1') });
      const child = new EventEmitter() as ChildProcessWithoutNullStreams;
      Object.assign(child, { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
      setImmediate(() => {
        child.stdout.emit('data', options.output ?? ' Hello there.\n');
        child.emit('close', options.exitCode ?? 0);
      });
      return child;
    },
  });
  return { whisper, directory, fetched, runs };
}

const audio = new Uint8Array([1, 2, 3]);

test('the first use downloads both files, and later uses download nothing', async () => {
  const { whisper, fetched } = engine();
  const progress: number[] = [];
  assert.equal(await whisper.transcribe(audio, percent => progress.push(percent)), ' Hello there.\n');
  await whisper.transcribe(audio);
  assert.deepEqual(fetched.sort(), [files.model.url, files.program.url].sort());
  assert.equal(progress.at(-1), 100);
});

test('a fresh start reuses the files already on disk', async () => {
  const first = engine();
  await first.whisper.transcribe(audio);
  const fetched: string[] = [];
  const again = new WhisperEngine({
    directory: first.directory,
    files,
    fetcher: (async (url: string) => {
      fetched.push(url);
      throw new Error('should not download');
    }) as unknown as typeof fetch,
  });
  const installed = await again.install();
  assert.deepEqual(fetched, []);
  assert.match(installed.program, /whisper-cli\.exe$/);
});

test('a download with the wrong hash is rejected, leaves nothing behind, and can be retried', async () => {
  const { whisper, directory, runs } = engine({ model: 'tampered' });
  await assert.rejects(whisper.transcribe(audio), /integrity/);
  assert.equal(runs.length, 0);
  assert.deepEqual(readdirSync(directory), []);
  await assert.rejects(whisper.transcribe(audio), /integrity/);
});

test('the program gets the audio, and the temporary file is deleted afterwards', async () => {
  const { whisper, runs } = engine();
  await whisper.transcribe(audio);
  const { args, audio: seen } = runs[0];
  assert.equal(seen, '\x01\x02\x03');
  assert.equal(args[args.indexOf('-l') + 1], 'en');
  assert.equal(existsSync(args[args.indexOf('-f') + 1]), false);
});

test('a failing program is reported, and the temporary file is still deleted', async () => {
  const { whisper, runs } = engine({ exitCode: 3 });
  await assert.rejects(whisper.transcribe(audio), /code 3/);
  assert.equal(existsSync(runs[0].args[runs[0].args.indexOf('-f') + 1]), false);
});

test('WAV files have the header Whisper expects and clipped samples stay in range', () => {
  const view = new DataView(encodeWav(new Float32Array([0, 1, -1, 2]), 16000));
  assert.equal(view.byteLength, 44 + 8);
  assert.equal(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)), 'RIFF');
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getInt16(46, true), 32767);
  assert.equal(view.getInt16(48, true), -32768);
  assert.equal(view.getInt16(50, true), 32767);
});

test('non-speech markers are removed from what Whisper heard', () => {
  assert.equal(cleanTranscript(' [BLANK_AUDIO]\n'), '');
  assert.equal(cleanTranscript('(wind blowing)'), '');
  assert.equal(cleanTranscript(' How does\n a jet engine work? [MUSIC]\n'), 'How does a jet engine work?');
});
