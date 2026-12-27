import { contextBridge, ipcRenderer } from 'electron';
import type { LessonFigure, LessonLine, LessonPart, OverlayLesson } from '../shared/lesson';
import type { OverlayBridge } from '../shared/overlay-bridge';

const bridge: OverlayBridge = {
  muted: process.argv.includes('--overlay-muted'),
  ready: () => ipcRenderer.send('overlay:ready'),
  finished: () => ipcRenderer.send('overlay:finished'),
  report: report => ipcRenderer.send('overlay:report', report),
  noteArea: area => ipcRenderer.send('overlay:note-area', area),
  noteHeld: held => ipcRenderer.send('overlay:note-held', held),
  closeNote: () => ipcRenderer.send('overlay:note-close'),
  pickPart: part => ipcRenderer.send('overlay:part-picked', part),
  onDeselect: listener => {
    ipcRenderer.on('overlay:deselect', () => listener());
  },
  onNoteHover: listener => {
    ipcRenderer.on('overlay:note-hover', (_event, over: boolean) => listener(over));
  },
  onStreamTitle: listener => {
    ipcRenderer.on('overlay:stream-title', (_event, title: string) => listener(title));
  },
  onPlay: listener => {
    ipcRenderer.on('overlay:play', (_event, lesson: OverlayLesson) => listener(lesson));
  },
  onStatus: listener => {
    ipcRenderer.on('overlay:status', (_event, text: string | null) => listener(text));
  },
  onStreamBegin: listener => {
    ipcRenderer.on('overlay:stream-begin', () => listener());
  },
  onStreamPart: listener => {
    ipcRenderer.on('overlay:stream-part', (_event, part: LessonPart) => listener(part));
  },
  onStreamFigure: listener => {
    ipcRenderer.on('overlay:stream-figure', (_event, figure: LessonFigure) => listener(figure));
  },
  onStreamReveal: listener => {
    ipcRenderer.on('overlay:stream-reveal', (_event, steps: LessonLine['steps']) => listener(steps));
  },
  onStreamLine: listener => {
    ipcRenderer.on('overlay:stream-line', (_event, line: LessonLine) => listener(line));
  },
  onStreamEnd: listener => {
    ipcRenderer.on('overlay:stream-end', () => listener());
  },
  onMuted: listener => {
    ipcRenderer.on('overlay:muted', (_event, muted: boolean) => listener(muted));
  },
  speech: text => ipcRenderer.invoke('overlay:speech', text),
  stopSpeech: () => ipcRenderer.send('overlay:stop-speech'),
  onStop: listener => {
    ipcRenderer.on('overlay:stop', () => listener());
  },
};

contextBridge.exposeInMainWorld('overlay', bridge);
