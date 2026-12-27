import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Speaker } from '../electron/speaker';
import { sentences } from '../shared/speech';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const CLIP = { samples: new Float32Array([0, 0.5]), rate: 24000 };

function harness(options: { hash?: string; idleMs?: number } = {}) {
  const directory = path.join(mkdtempSync(path.join(tmpdir(), 'speaker-')), 'kokoro');
  const children: (EventEmitter & { sent: any[]; killed: boolean; postMessage(m: unknown): void; kill(): void })[] = [];
  let downloads = 0;
  const speaker = new Speaker({
    directory,
    idleMs: options.idleMs,
    files: { 'config.json': { url: 'https://x/config', sha256: options.hash ?? sha('body') }, 'onnx/m.onnx': { url: 'https://x/model', sha256: sha('body') } },
    fetcher: (async () => (downloads++, new Response('body', { headers: { 'content-length': '4' } }))) as typeof fetch,
    start: () => {
      const child: any = Object.assign(new EventEmitter(), { sent: [] as any[], killed: false });
      child.postMessage = (message: unknown) => child.sent.push(message);
      child.kill = () => (child.killed = true);
      children.push(child);
      return child;
    },
  });
  return { speaker, children, directory, downloads: () => downloads };
}

test('the voice is downloaded once and checked', async () => {
  const h = harness();
  assert.equal(h.speaker.installed, false);
  const percents: number[] = [];
  await Promise.all([h.speaker.install(percent => percents.push(percent)), h.speaker.install()]);
  assert.equal(h.speaker.installed, true);
  await h.speaker.install();
  assert.equal(h.downloads(), 2);
  assert.deepEqual(percents, [100]);
});

test('a voice file with the wrong hash is never kept', async () => {
  const h = harness({ hash: sha('other') });
  await assert.rejects(h.speaker.install(), /integrity/);
  assert.equal(existsSync(path.join(h.directory, 'config.json')), false);
});

test('sentences come back to whoever asked, and cancelling frees them', async () => {
  const h = harness();
  const first = h.speaker.say('One.');
  const second = h.speaker.say('Two.');
  const [child] = h.children;
  assert.equal(h.children.length, 1);
  child.emit('message', { id: 2, ...CLIP });
  assert.deepEqual(await second, CLIP);
  h.speaker.cancel();
  assert.equal(await first, null);
  assert.deepEqual(child.sent.at(-1), { cancel: true });
  child.emit('message', { id: 1, ...CLIP });
});

test('a voice that fails or dies gives silence, and the next sentence starts a new one', async () => {
  const h = harness();
  const failed = h.speaker.say('One.');
  h.children[0].emit('message', { id: 1, error: 'broken' });
  assert.equal(await failed, null);
  const lost = h.speaker.say('Two.');
  h.children[0].emit('exit');
  assert.equal(await lost, null);
  void h.speaker.say('Three.');
  assert.equal(h.children.length, 2);
  h.speaker.stop();
});

test('the voice is unloaded once it has been idle', async () => {
  const h = harness({ idleMs: 5 });
  const said = h.speaker.say('One.');
  h.children[0].emit('message', { id: 1, ...CLIP });
  await said;
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(h.children[0].killed, true);
});

test('answers are split into sentences without breaking numbers', () => {
  assert.deepEqual(sentences('It loses about 7.8% a point. Use `B2/12` here! Done'), ['It loses about 7.8% a point.', 'Use B2/12 here!', 'Done']);
  assert.deepEqual(sentences('  '), []);
});
