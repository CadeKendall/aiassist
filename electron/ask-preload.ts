import { contextBridge, ipcRenderer } from 'electron';
import type { AskBridge } from '../shared/overlay-bridge';

const listen = <Args extends unknown[]>(channel: string, listener: (...args: Args) => void) => {
  ipcRenderer.on(channel, (_event, ...args) => listener(...(args as Args)));
};

const bridge: AskBridge = {
  submit: question => ipcRenderer.send('ask:submit', question),
  dismiss: () => ipcRenderer.send('ask:dismiss'),
  stop: () => ipcRenderer.send('ask:stop'),
  retry: () => ipcRenderer.send('ask:retry'),
  expand: answer => ipcRenderer.send('ask:expand', answer),
  newThread: () => ipcRenderer.send('ask:new'),
  copy: text => ipcRenderer.send('ask:copy', text),
  dropLook: () => ipcRenderer.send('ask:drop-look'),
  draft: hasText => ipcRenderer.send('ask:draft', hasText),
  size: (height, large) => ipcRenderer.send('ask:size', height, large),
  speech: text => ipcRenderer.invoke('ask:speech', text),
  stopSpeech: () => ipcRenderer.send('ask:stop-speech'),
  onOpen: listener => listen('ask:open', listener),
  onClosed: listener => listen('ask:closed', listener),
  onLook: listener => listen('ask:look', listener),
  onQuestion: listener => listen('ask:question', listener),
  onItem: listener => listen('ask:item', listener),
  onDone: listener => listen('ask:done', listener),
  onExpanding: listener => listen('ask:expanding', listener),
  onNotice: listener => listen('ask:notice', listener),
};

contextBridge.exposeInMainWorld('ask', bridge);
