import { contextBridge, ipcRenderer } from 'electron';
import type { VoiceBridge } from '../shared/overlay-bridge';

const bridge: VoiceBridge = {
  listening: () => ipcRenderer.send('voice:listening'),
  audio: wav => ipcRenderer.send('voice:audio', wav),
  tooShort: () => ipcRenderer.send('voice:too-short'),
  failed: message => ipcRenderer.send('voice:failed', message),
  onStart: listener => {
    ipcRenderer.on('voice:start', () => listener());
  },
  onStop: listener => {
    ipcRenderer.on('voice:stop', () => listener());
  },
  onCancel: listener => {
    ipcRenderer.on('voice:cancel', () => listener());
  },
};

contextBridge.exposeInMainWorld('voice', bridge);
