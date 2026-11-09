import type { OverlayBridge } from '../shared/overlay-bridge';
import type { LessonLine, OverlayLesson } from '../shared/lesson';
import { Narrator } from './narrator';
import { Stage } from './stage';
import { Board } from './board';
import 'katex/dist/katex.min.css';

declare global {
  interface Window {
    overlay: OverlayBridge;
  }
}

const HOLD_AFTER_LESSON_MS = 2500;
const FADE_OUT_MS = 700;
const GAP_BETWEEN_LINES_MS = 220;

const bridge = window.overlay;
const caption = document.getElementById('caption')!;
const stage = new Stage(document.getElementById('model') as HTMLCanvasElement, document.getElementById('labels')!);
const board = new Board(document.getElementById('board') as unknown as SVGSVGElement);
const narrator = new Narrator(bridge.muted);

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

let frames = 0;
let worstFrameMs = 0;
let lastFrame = 0;
let sampleStart = 0;
let frameRequest = 0;

function loop(now: number): void {
  frameRequest = requestAnimationFrame(loop);
  stage.frame(now);
  frames += 1;
  if (lastFrame) worstFrameMs = Math.max(worstFrameMs, now - lastFrame);
  lastFrame = now;
  sampleStart ||= now;
  if (now - sampleStart >= 2000) {
    bridge.report({ type: 'fps', fps: Math.round((frames * 1000) / (now - sampleStart)), worstFrameMs: Math.round(worstFrameMs) });
    frames = 0;
    worstFrameMs = 0;
    sampleStart = now;
  }
}

function startLoop(): void {
  cancelAnimationFrame(frameRequest);
  lastFrame = 0;
  sampleStart = 0;
  frames = 0;
  frameRequest = requestAnimationFrame(loop);
}

// Each play gets a number, so replaying cleanly abandons a lesson still running.
let currentPlay = 0;

// Lines can arrive faster or slower than they are spoken, so they wait here.
let queue: LessonLine[] = [];
let noMoreLines = false;
let wake: (() => void) | undefined;

function nudge(): void {
  wake?.();
  wake = undefined;
}

function begin(): number {
  currentPlay += 1;
  nudge();
  queue = [];
  noMoreLines = false;
  narrator.stop();
  stage.begin();
  board.begin();
  startLoop();
  bridge.report({ type: 'start', title: 'lesson', gpu: stage.gpuName });
  return currentPlay;
}

async function perform(thisPlay: number): Promise<void> {
  const stale = () => thisPlay !== currentPlay;
  let index = 0;
  for (;;) {
    const line = queue.shift();
    if (!line) {
      if (noMoreLines) break;
      await new Promise<void>(resolve => {
        wake = resolve;
      });
      if (stale()) return;
      continue;
    }
    const mode = await narrator.speak(line.say, () => {
      if (stale()) return;
      caption.textContent = line.say;
      caption.classList.add('visible');
      for (const step of line.steps) {
        stage.apply(step);
        board.apply(step);
      }
    });
    if (stale()) return;
    bridge.report({ type: 'line', index: index++, mode, voice: narrator.voiceName() });
    await wait(GAP_BETWEEN_LINES_MS);
    if (stale()) return;
  }

  if (index > 0) await wait(HOLD_AFTER_LESSON_MS);
  if (stale()) return;
  caption.classList.remove('visible');
  stage.fadeAll();
  board.fadeAll();
  await wait(FADE_OUT_MS);
  if (stale()) return;

  // Nothing is drawn or running between lessons.
  cancelAnimationFrame(frameRequest);
  bridge.finished();
}

function start(thisPlay: number): void {
  perform(thisPlay).catch(error => {
    bridge.report({ type: 'error', message: String(error) });
    bridge.finished();
  });
}

function play(lesson: OverlayLesson): void {
  caption.classList.remove('visible');
  const thisPlay = begin();
  for (const part of lesson.parts) stage.addPart(part);
  for (const figure of lesson.figures ?? []) board.addFigure(figure);
  if (lesson.parts.length) stage.settle();
  queue = [...lesson.lines];
  noMoreLines = true;
  start(thisPlay);
}

// Ends the lesson on the spot, leaving nothing on screen.
function stop(): void {
  currentPlay += 1;
  nudge();
  narrator.stop();
  cancelAnimationFrame(frameRequest);
  caption.classList.remove('visible');
  stage.clear();
  stage.renderEmpty();
  board.clear();
}

bridge.onStop(stop);
bridge.onMuted(muted => narrator.setMuted(muted));

bridge.onStatus(text => {
  caption.textContent = text ?? '';
  caption.classList.toggle('visible', text !== null);
});

bridge.onPlay(play);

// "Thinking" stays in the caption until the first line replaces it.
bridge.onStreamBegin(() => start(begin()));
bridge.onStreamPart(part => stage.addPart(part));
bridge.onStreamFigure(figure => board.addFigure(figure));
bridge.onStreamLine(line => {
  queue.push(line);
  nudge();
});
bridge.onStreamEnd(() => {
  noMoreLines = true;
  nudge();
});

window.addEventListener('error', event => bridge.report({ type: 'error', message: event.message }));
window.addEventListener('unhandledrejection', event => bridge.report({ type: 'error', message: String(event.reason) }));

bridge.ready();
