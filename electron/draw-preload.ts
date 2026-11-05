import { contextBridge, ipcRenderer } from 'electron';
import type { DrawBridge } from '../shared/overlay-bridge';

const bridge: DrawBridge = {
  started: () => ipcRenderer.send('draw:started'),
  finished: bounds => ipcRenderer.send('draw:finished', bounds),
  onBegin: listener => {
    ipcRenderer.on('draw:begin', () => listener());
  },
  onClear: listener => {
    ipcRenderer.on('draw:clear', () => listener());
  },
};

contextBridge.exposeInMainWorld('draw', bridge);
