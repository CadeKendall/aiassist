import { contextBridge, ipcRenderer } from 'electron';
import type { OverlayLesson } from '../shared/lesson';
import type { OverlayBridge } from '../shared/overlay-bridge';

const bridge: OverlayBridge = {
  muted: process.argv.includes('--overlay-muted'),
  ready: () => ipcRenderer.send('overlay:ready'),
  finished: () => ipcRenderer.send('overlay:finished'),
  report: report => ipcRenderer.send('overlay:report', report),
  onPlay: listener => {
    ipcRenderer.on('overlay:play', (_event, lesson: OverlayLesson) => listener(lesson));
  },
  onStatus: listener => {
    ipcRenderer.on('overlay:status', (_event, text: string | null) => listener(text));
  },
  onStop: listener => {
    ipcRenderer.on('overlay:stop', () => listener());
  },
};

contextBridge.exposeInMainWorld('overlay', bridge);
