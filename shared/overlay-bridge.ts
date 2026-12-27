import type { LessonFigure, LessonLine, LessonPart, OverlayLesson } from './lesson';
import type { PickedPart } from './about';
import type { StreamItem } from './lesson-stream';
import type { Rect } from './region';
import type { SpeechClip } from './speech';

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
  /** One line as sound, or null if the better voice is not installed. */
  speech(text: string): Promise<SpeechClip | null>;
  stopSpeech(): void;
  /** Ends any lesson immediately. */
  onStop(listener: () => void): void;
  onMuted(listener: (muted: boolean) => void): void;
}

export interface AskOptions {
  /** Left out, the panel says what fits the conversation. */
  placeholder?: string;
  /** Enter with nothing typed still sends, because what you circled or clicked is the question. */
  allowEmpty: boolean;
  /** Start with an empty panel, because the last conversation is over. */
  fresh?: boolean;
  /** Opened by voice, so the panel does not take the keyboard. */
  quiet?: boolean;
}

/** The picture that will go with the next question. */
export interface AskLook {
  label: 'Screen' | 'Selection';
  url: string;
}

export interface AskBridge {
  submit(question: string): void;
  dismiss(): void;
  stop(): void;
  retry(): void;
  /** Turns the answer on screen into a full lesson. */
  expand(answer: string): void;
  newThread(): void;
  copy(text: string): void;
  dropLook(): void;
  draft(hasText: boolean): void;
  /** How tall the panel's contents are, and whether its picture is enlarged. */
  size(height: number, large: boolean): void;
  /** One sentence as sound, or null if there is no voice to say it. The first use downloads the voice. */
  speech(text: string): Promise<SpeechClip | null>;
  stopSpeech(): void;
  onOpen(listener: (options: AskOptions) => void): void;
  onClosed(listener: () => void): void;
  onLook(listener: (look: AskLook | null) => void): void;
  onQuestion(listener: (id: number, question: string) => void): void;
  onItem(listener: (id: number, item: StreamItem) => void): void;
  onDone(listener: (id: number, result: AskResult) => void): void;
  onExpanding(listener: (on: boolean) => void): void;
  onNotice(listener: (text: string) => void): void;
}

export type AskResult = { outcome: 'answer' | 'cancelled' } | { outcome: 'text'; text: string } | { outcome: 'error'; message: string };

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
