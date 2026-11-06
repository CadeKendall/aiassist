import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'overlay',
  base: './',
  build: {
    outDir: '../dist-overlay',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
    rolldownOptions: {
      input: {
        main: path.resolve('overlay/index.html'),
        ask: path.resolve('overlay/ask.html'),
        draw: path.resolve('overlay/draw.html'),
        voice: path.resolve('overlay/voice.html'),
      },
    },
  },
});
