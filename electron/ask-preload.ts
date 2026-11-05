import { contextBridge, ipcRenderer } from 'electron';
import type { AskBridge, AskOptions } from '../shared/overlay-bridge';

const bridge: AskBridge = {
  submit: question => ipcRenderer.send('ask:submit', question),
  dismiss: () => ipcRenderer.send('ask:dismiss'),
  onOpen: listener => {
    ipcRenderer.on('ask:open', (_event, options: AskOptions) => listener(options));
  },
};

contextBridge.exposeInMainWorld('ask', bridge);
