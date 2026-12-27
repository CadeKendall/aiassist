import type { LessonFigure, LessonLine, LessonPart, OverlayLesson } from './lesson';
import type { PickedPart } from './about';
import type { Rect } from './region';

export type OverlayReport =
  | { type: 'start'; title: string; gpu: string }
  | { type: 'line'; index: number; mode: 'voice' | 'timed'; voice: string }
  | { type: 'fps'; fps: number; worstFrameMs: number }
  | { type: 'error'; message: string };

export interface OverlayBridge {
  muted: boolean;
  ready(): void;
  finished(): void;
  report(report: OverlayReport): void;
  /** Where the note is, so clicks there reach it. Null when no note is showing. */
  noteArea(area: Rect | null): void;
  /** While the note is being dragged, it keeps the mouse even if the pointer outruns it. */
  noteHeld(held: boolean): void;
  closeNote(): void;
  /** You clicked part of the lesson, to ask about it. */
  pickPart(part: PickedPart): void;
  /** The question box about a clicked part has closed. */
  onDeselect(listener: () => void): void;
  /** The mouse has moved onto or off the note. */
  onNoteHover(listener: (over: boolean) => void): void;
  onPlay(listener: (lesson: OverlayLesson) => void): void;
  onStreamTitle(listener: (title: string) => void): void;
  /** A lesson that arrives piece by piece while it is being written. */
  onStreamBegin(listener: () => void): void;
  onStreamPart(listener: (part: LessonPart) => void): void;
  onStreamFigure(listener: (figure: LessonFigure) => void): void;
  onStreamReveal(listener: (steps: LessonLine['steps']) => void): void;
  onStreamLine(listener: (line: LessonLine) => void): void;
  onStreamEnd(listener: () => void): void;
  /** A message in the caption area, such as "Thinking". Null clears it. */
  onStatus(listener: (text: string | null) => void): void;
  /** Ends any lesson immediately. */
  onStop(listener: () => void): void;
  onMuted(listener: (muted: boolean) => void): void;
}

export interface AskOptions {
  placeholder: string;
  /** Enter with nothing typed still sends, because what you circled or clicked is the question. */
  allowEmpty: boolean;
}

export interface AskBridge {
  submit(question: string): void;
  dismiss(): void;
  onOpen(listener: (options: AskOptions) => void): void;
}

export interface VoiceBridge {
  /** The microphone is open and recording. */
  listening(): void;
  audio(wav: ArrayBuffer): void;
  tooShort(): void;
  failed(message: string): void;
  onStart(listener: () => void): void;
  onStop(listener: () => void): void;
  onCancel(listener: () => void): void;
}

export interface DrawBridge {
  started(): void;
  finished(bounds: Rect): void;
  onBegin(listener: () => void): void;
  onClear(listener: () => void): void;
}
