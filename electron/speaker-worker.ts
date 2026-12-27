import path from 'node:path';

/** Runs in a process of its own. Its only argument is the folder with the downloaded voice. */
const directory = process.argv[2];
const VOICE = 'af_heart';

async function load() {
  const { env } = await import('@huggingface/transformers');
  // The files were already downloaded and checked, so nothing here may go online.
  env.allowRemoteModels = false;
  env.localModelPath = path.dirname(directory) + path.sep;
  const { KokoroTTS } = await import('kokoro-js');
  return KokoroTTS.from_pretrained(path.basename(directory), { dtype: 'q8', device: 'cpu' });
}

let loading: ReturnType<typeof load> | undefined;
let queue: { id: number; text: string }[] = [];
let working = false;

async function work(): Promise<void> {
  if (working) return;
  working = true;
  for (let next = queue.shift(); next; next = queue.shift()) {
    try {
      loading ??= load();
      const audio = await (await loading).generate(next.text, { voice: VOICE });
      process.parentPort.postMessage({ id: next.id, samples: audio.audio, rate: audio.sampling_rate });
    } catch (error) {
      process.parentPort.postMessage({ id: next.id, error: String(error) });
    }
  }
  working = false;
}

process.parentPort.on('message', ({ data }) => {
  if (data.cancel) queue = [];
  else {
    queue.push(data);
    void work();
  }
});
