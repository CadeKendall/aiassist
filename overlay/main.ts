import type { OverlayBridge } from '../shared/overlay-bridge';
import type { OverlayLesson } from '../shared/lesson';
import { Narrator } from './narrator';
import { Stage } from './stage';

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

async function play(lesson: OverlayLesson): Promise<void> {
  const thisPlay = ++currentPlay;
  const stale = () => thisPlay !== currentPlay;
  narrator.stop();
  caption.classList.remove('visible');
  stage.load(lesson);
  startLoop();
  bridge.report({ type: 'start', title: lesson.title, gpu: stage.gpuName });
  caption.textContent = '';

  for (const [index, line] of lesson.lines.entries()) {
    const mode = await narrator.speak(line.say, () => {
      if (stale()) return;
      caption.textContent = line.say;
      caption.classList.add('visible');
      for (const step of line.steps) stage.apply(step);
    });
    if (stale()) return;
    bridge.report({ type: 'line', index, mode, voice: narrator.voiceName() });
    await wait(GAP_BETWEEN_LINES_MS);
    if (stale()) return;
  }

  await wait(HOLD_AFTER_LESSON_MS);
  if (stale()) return;
  caption.classList.remove('visible');
  stage.fadeAll();
  await wait(FADE_OUT_MS);
  if (stale()) return;

  // Nothing is drawn or running between lessons.
  cancelAnimationFrame(frameRequest);
  bridge.finished();
}

// Ends the lesson on the spot, leaving nothing on screen.
function stop(): void {
  currentPlay += 1;
  narrator.stop();
  cancelAnimationFrame(frameRequest);
  caption.classList.remove('visible');
  stage.clear();
  stage.renderEmpty();
}

bridge.onStop(stop);

bridge.onStatus(text => {
  caption.textContent = text ?? '';
  caption.classList.toggle('visible', text !== null);
});

bridge.onPlay(lesson => {
  play(lesson).catch(error => {
    bridge.report({ type: 'error', message: String(error) });
    bridge.finished();
  });
});

window.addEventListener('error', event => bridge.report({ type: 'error', message: event.message }));
window.addEventListener('unhandledrejection', event => bridge.report({ type: 'error', message: String(event.reason) }));

bridge.ready();
