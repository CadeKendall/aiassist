import { build } from 'esbuild';
import { build as viteBuild } from 'vite';

await viteBuild({ configFile: 'vite.overlay.config.ts', logLevel: 'warn' });

const electronEntry = (entry, outfile) =>
  build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', outfile, external: ['electron', 'uiohook-napi', 'kokoro-js', '@huggingface/transformers'], target: 'node22' });

await electronEntry('electron/overlay-main.ts', 'dist-electron/overlay-main.cjs');
await electronEntry('electron/overlay-preload.ts', 'dist-electron/overlay-preload.cjs');
await electronEntry('electron/ask-preload.ts', 'dist-electron/ask-preload.cjs');
await electronEntry('electron/draw-preload.ts', 'dist-electron/draw-preload.cjs');
await electronEntry('electron/speaker-worker.ts', 'dist-electron/speaker-worker.cjs');
await electronEntry('electron/voice-preload.ts', 'dist-electron/voice-preload.cjs');
