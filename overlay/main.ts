import { BACKDROP_ID } from '../shared/lesson';
import type { OverlayBridge } from '../shared/overlay-bridge';
import type { LessonLine, OverlayLesson } from '../shared/lesson';
import { Narrator } from './narrator';
import { Stage } from './stage';
import { Board } from './board';
import { Pointer } from './pointer';
import { planPointer, readableName, type PointerStop, type PointerTarget } from '../shared/pointer-plan';
import type { LessonFigure, LessonPart } from '../shared/lesson';
import { clampNote, defaultNotePosition } from '../shared/note';
import 'katex/dist/katex.min.css';

declare global {
  interface Window {
    overlay: OverlayBridge;
  }
}

const HOLD_AFTER_LESSON_MS = 2500;
const FADE_OUT_MS = 700;
const GAP_BETWEEN_LINES_MS = 220;
/** A finished lesson stays while the mouse is on it, but not forever if the mouse was left there. */
const HOVER_HOLD_MS = 60_000;
const HOLD_CHECK_MS = 100;
const HOVER_CHECK_MS = 60;

const bridge = window.overlay;
const caption = document.getElementById('caption')!;
const status = document.getElementById('status')!;
const note = document.getElementById('note')!;
const noteBar = document.getElementById('note-bar')!;
const noteTitle = document.getElementById('note-title')!;
const noteClose = document.getElementById('note-close')!;
const stage = new Stage(document.getElementById('model') as HTMLCanvasElement, document.getElementById('labels')!);
const board = new Board(document.getElementById('board') as unknown as SVGSVGElement);
const narrator = new Narrator(bridge.muted, text => bridge.speech(text));
const pointer = new Pointer(document.getElementById('pointer')!, id => stage.pointOf(id) ?? board.pointOf(id));
const pointerTargets = new Map<string, PointerTarget>();

function addPart(part: LessonPart): void {
  stage.addPart(part);
  pointerTargets.set(part.id, { name: readableName(part.id), arrow: false });
}

function addFigure(figure: LessonFigure): void {
  board.addFigure(figure);
  if (figure.id === BACKDROP_ID) return;
  const text = 'text' in figure ? figure.text : undefined;
  if (figure.kind === 'codeline') return void pointerTargets.set(figure.id, { name: figure.id, arrow: false });
  pointerTargets.set(figure.id, { name: text ?? readableName(figure.id), arrow: figure.kind === 'link' });
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// Remembered between lessons, so a note stays where you dragged it.
let notePosition: { x: number; y: number } | undefined;
const noteVisible = () => note.classList.contains('visible');

function placeNote(x: number, y: number): void {
  const { x: left, y: top } = clampNote({ x, y, width: note.offsetWidth, height: note.offsetHeight }, window.innerWidth, window.innerHeight);
  notePosition = { x: left, y: top };
  note.style.transform = `translate(${left}px, ${top}px)`;
}

function reportNoteArea(): void {
  if (noteVisible() && notePosition) bridge.noteArea({ ...notePosition, width: note.offsetWidth, height: note.offsetHeight });
}

function showNote(): void {
  if (noteVisible()) return;
  const start = notePosition ?? defaultNotePosition(note.offsetWidth, note.offsetHeight, window.innerWidth, window.innerHeight);
  placeNote(start.x, start.y);
  note.classList.add('visible');
  reportNoteArea();
}

function hideNote(): void {
  note.classList.remove('visible', 'dragging');
  bridge.noteHeld(false);
  bridge.noteArea(null);
}

// A caption of a different length changes the note's height.
new ResizeObserver(reportNoteArea).observe(note);

noteClose.addEventListener('click', () => bridge.closeNote());
noteClose.addEventListener('pointerdown', event => event.stopPropagation());

noteBar.addEventListener('pointerdown', downEvent => {
  if (!notePosition) return;
  const offsetX = downEvent.clientX - notePosition.x;
  const offsetY = downEvent.clientY - notePosition.y;
  noteBar.setPointerCapture(downEvent.pointerId);
  note.classList.add('dragging');
  bridge.noteHeld(true);
  const move = (event: PointerEvent) => placeNote(event.clientX - offsetX, event.clientY - offsetY);
  const end = () => {
    noteBar.removeEventListener('pointermove', move);
    noteBar.removeEventListener('pointerup', end);
    noteBar.removeEventListener('pointercancel', end);
    note.classList.remove('dragging');
    bridge.noteHeld(false);
    reportNoteArea();
  };
  noteBar.addEventListener('pointermove', move);
  noteBar.addEventListener('pointerup', end);
  noteBar.addEventListener('pointercancel', end);
});

// Clicking part of a lesson selects it and opens the question box about it.
const noteBody = document.getElementById('note-body')!;
let selected: string | undefined;
let noteHovered = false;
let lastHoverCheck = 0;
/** What the lesson has said so far, sent along with a question about one of its parts. */
let said: string[] = [];

function partAt(event: MouseEvent): string | undefined {
  const label = event.target instanceof Element ? event.target.closest('.label') : null;
  if (label) return stage.labelled(label);
  const box = noteBody.getBoundingClientRect();
  return board.pick(event.clientX, event.clientY) ?? stage.pick(event.clientX - box.left, event.clientY - box.top);
}

function mark(state: 'hovered' | 'selected', id: string | undefined): void {
  if (state === 'selected') selected = id;
  else noteBody.classList.toggle('pickable', id !== undefined);
  stage.mark(state, id);
  board.mark(state, id);
}

noteBody.addEventListener('click', event => {
  const id = partAt(event);
  if (!id) return;
  mark('selected', id);
  bridge.pickPart({ name: stage.labelOf(id) ?? pointerTargets.get(id)?.name ?? readableName(id), title: noteTitle.textContent ?? '', said });
});

noteBody.addEventListener('pointermove', event => {
  if (event.timeStamp - lastHoverCheck < HOVER_CHECK_MS) return;
  lastHoverCheck = event.timeStamp;
  mark('hovered', partAt(event));
});

bridge.onDeselect(() => mark('selected', undefined));
bridge.onNoteHover(over => {
  noteHovered = over;
  if (!over) mark('hovered', undefined);
});

let frames = 0;
let worstFrameMs = 0;
let lastFrame = 0;
let sampleStart = 0;
let frameRequest = 0;

function loop(now: number): void {
  frameRequest = requestAnimationFrame(loop);
  stage.frame(now);
  pointer.frame(now);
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
  bridge.stopSpeech();
  pointer.hide();
  mark('selected', undefined);
  said = [];
  pointerTargets.clear();
  stage.begin();
  board.begin();
  startLoop();
  bridge.report({ type: 'start', title: 'lesson', gpu: stage.gpuName });
  return currentPlay;
}

async function perform(thisPlay: number): Promise<void> {
  const stale = () => thisPlay !== currentPlay;
  // A replay has all its lines already, so each one is made while the last is spoken.
  const prepareNext = () => queue[0] && narrator.prefetch(queue[0].say);
  let index = 0;
  const holdWhile = async (held: () => boolean) => {
    while (held() && !stale()) await wait(HOLD_CHECK_MS);
  };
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
    let stops: PointerStop[] = [];
    const mode = await narrator.speak(line.say, () => {
      if (stale()) return;
      status.classList.remove('visible');
      showNote();
      prepareNext();
      caption.textContent = line.say;
      said.push(line.say);
      caption.classList.add('visible');
      for (const step of line.steps) {
        stage.apply(step);
        board.apply(step);
      }
      stops = planPointer(line.say, line.steps, pointerTargets);
      // Better gone than resting on something the sentence has moved on from.
      if (!stops.length) pointer.hide();
    }, chars => {
      if (stale()) return;
      while (stops.length && stops[0].at <= chars) pointer.aim(stops.shift()!.part);
    });
    if (stale()) return;
    bridge.report({ type: 'line', index: index++, mode, voice: narrator.voiceName() });
    await wait(GAP_BETWEEN_LINES_MS);
    // The lesson waits while you ask about a part of it.
    await holdWhile(() => selected !== undefined);
    if (stale()) return;
  }

  if (index > 0) await wait(HOLD_AFTER_LESSON_MS);
  const endedAt = performance.now();
  await holdWhile(() => selected !== undefined || (noteHovered && performance.now() - endedAt < HOVER_HOLD_MS));
  if (stale()) return;
  caption.classList.remove('visible');
  hideNote();
  pointer.hide();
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
    // A newer lesson may already be playing, and it owns the screen now.
    if (thisPlay !== currentPlay) return;
    stop();
    bridge.finished();
  });
}

function play(lesson: OverlayLesson): void {
  caption.classList.remove('visible');
  status.classList.remove('visible');
  noteTitle.textContent = lesson.title;
  const thisPlay = begin();
  for (const part of lesson.parts) addPart(part);
  for (const figure of lesson.figures ?? []) addFigure(figure);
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
  bridge.stopSpeech();
  mark('selected', undefined);
  mark('hovered', undefined);
  cancelAnimationFrame(frameRequest);
  caption.classList.remove('visible');
  hideNote();
  pointer.hide();
  stage.clear();
  stage.renderEmpty();
  board.clear();
}

bridge.onStop(stop);
bridge.onMuted(muted => narrator.setMuted(muted));

bridge.onStatus(text => {
  status.textContent = text ?? '';
  status.classList.toggle('visible', text !== null);
});

bridge.onStreamTitle(title => {
  noteTitle.textContent = title;
});

bridge.onPlay(play);

// "Thinking" stays in the caption until the first line replaces it.
bridge.onStreamBegin(() => start(begin()));
bridge.onStreamPart(part => {
  addPart(part);
  showNote();
});
bridge.onStreamReveal(steps => {
  for (const step of steps) {
    stage.apply(step);
    board.apply(step);
  }
});
bridge.onStreamFigure(figure => {
  addFigure(figure);
  showNote();
});
bridge.onStreamLine(line => {
  narrator.prefetch(line.say);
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
