import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { INSTRUCTIONS, LESSON_EXAMPLE } from '../electron/lesson-assistant';
import { loadSettings, saveSettings } from '../electron/settings';
import { partSchema } from '../shared/lesson';
import { Narrator } from '../overlay/narrator';

test('the instructions contain the example', () => {
  assert.ok(INSTRUCTIONS.includes(LESSON_EXAMPLE));
});

test('the instructions name every shape and step the format accepts', () => {
  for (const option of partSchema.options) {
    const shape = option.shape.shape.value;
    assert.ok(INSTRUCTIONS.includes(`"${shape}"`), shape);
  }
  for (const op of ['show', 'hide', 'spin', 'highlight', 'unhighlight', 'label', 'unlabel']) assert.ok(INSTRUCTIONS.includes(`"${op}"`), op);
});

test('settings survive a restart, and a damaged file means the defaults', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'settings-')), 'nested', 'settings.json');
  const defaults = { muted: false, seeScreen: true, altSpace: true, hidden: false };
  const chosen = { muted: true, seeScreen: false, altSpace: false, hidden: true, panel: { x: 12, y: 40 } };
  assert.deepEqual(loadSettings(file), defaults);
  saveSettings(file, chosen);
  assert.deepEqual(loadSettings(file), chosen);
  writeFileSync(file, '{"panel":{"x":"left"}}');
  assert.equal(loadSettings(file).panel, undefined);
  writeFileSync(file, '{ not json');
  assert.deepEqual(loadSettings(file), defaults);
  writeFileSync(file, '{"muted":"yes"}');
  assert.deepEqual(loadSettings(file), defaults);
});

test('a settings file from before screen sharing keeps its choice and gets the default', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'settings-')), 'settings.json');
  writeFileSync(file, '{"muted":true}');
  assert.deepEqual(loadSettings(file), { muted: true, seeScreen: true, altSpace: true, hidden: false });
});

function fakeSpeech() {
  const spoken: string[] = [];
  let current: any;
  let cancels = 0;
  Object.assign(globalThis, {
    speechSynthesis: {
      getVoices: () => [{ lang: 'en-US', name: 'Test Natural' }],
      addEventListener: () => undefined,
      speak: (utterance: any) => {
        spoken.push(utterance.text);
        current = utterance;
        utterance.onstart?.();
      },
      cancel: () => {
        cancels += 1;
        current?.onend?.();
        current = undefined;
      },
    },
    SpeechSynthesisUtterance: class {
      voice: unknown;
      onstart?: () => void;
      onend?: () => void;
      onerror?: () => void;
      constructor(public text: string) {}
    },
  });
  return { spoken, finish: () => current?.onend?.(), cancels: () => cancels };
}

test('muted lines make no sound but still show on screen', async () => {
  const speech = fakeSpeech();
  const narrator = new Narrator(true);
  let shown = 0;
  assert.equal(await narrator.speak('Hi', () => shown++), 'timed');
  assert.deepEqual(speech.spoken, []);
  assert.equal(shown, 1);
});

test('muting cuts off the current line, unmuting speaks again', async () => {
  const speech = fakeSpeech();
  const narrator = new Narrator(false);
  const line = narrator.speak('First', () => undefined);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(speech.spoken, ['First']);

  narrator.setMuted(true);
  assert.equal(speech.cancels(), 1);
  await line;

  assert.equal(await narrator.speak('Second', () => undefined), 'timed');
  assert.deepEqual(speech.spoken, ['First']);

  narrator.setMuted(false);
  const third = narrator.speak('Third', () => undefined);
  await new Promise(resolve => setImmediate(resolve));
  speech.finish();
  assert.equal(await third, 'voice');
  assert.deepEqual(speech.spoken, ['First', 'Third']);
});
