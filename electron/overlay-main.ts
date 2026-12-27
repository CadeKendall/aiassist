import { app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, powerMonitor, screen, session, Tray, utilityProcess, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { demoLesson } from '../shared/demo-lesson';
import { aboutNote, readPick, type PickedPart } from '../shared/about';
import { contains } from '../shared/note';
import { validateOverlayLesson, type OverlayLesson } from '../shared/lesson';
import type { AskLook, AskOptions, AskResult } from '../shared/overlay-bridge';
import type { StreamItem } from '../shared/lesson-stream';
import { clampPanel, cropRect, defaultPanelPosition, isCircle, panelBeside, type Rect } from '../shared/region';
import { cleanTranscript } from '../shared/wav';
import { HoldDetector } from './hold-detector';
import { HookWatchdog } from './hook-watchdog';
import { LessonHistory } from './history';
import { loadSettings, saveSettings } from './settings';
import { Speaker } from './speaker';
import { WhisperEngine } from './whisper';
import { LessonAssistant, type AnswerMode, type Assistant, type AssistantCallbacks, type AssistantResult } from './lesson-assistant';
import { ClaudeAssistant } from './claude-assistant';

/** Claude Code unless Codex is asked for by name. */
const PROVIDER = process.env.OVERLAY_PROVIDER === 'codex' ? 'codex' : 'claude';

const OPEN_SHORTCUT = 'Alt+Space';
const ASK_SHORTCUT = 'CommandOrControl+Alt+A';
const REPLAY_SHORTCUT = 'CommandOrControl+Alt+R';
const TALK_SHORTCUT = 'CommandOrControl+Alt+V';
const MUTE_SHORTCUT = 'CommandOrControl+Alt+M';
const SCREEN_SHORTCUT = 'CommandOrControl+Alt+S';
const STOP_SHORTCUT = 'CommandOrControl+Alt+X';
const QUIT_SHORTCUT = 'CommandOrControl+Alt+Q';

const PANEL_WIDTH = 440;
/** While its picture is enlarged. */
const LARGE_PANEL_WIDTH = 760;
const MAX_LARGE_HEIGHT = 820;
/** Just the question bar. The page asks for more as the answer grows. */
const BAR_HEIGHT = 56;
/** What to leave room for when placing the panel, as it will grow to about this. */
const TYPICAL_PANEL_HEIGHT = 340;
const MAX_PANEL_HEIGHT = 640;
const MAX_PANEL_FRACTION = 0.75;
/** After this long, opening the panel starts afresh instead of showing the last conversation. */
const THREAD_MS = 10 * 60_000;
/** Time for Windows to take our windows out of the picture before it is taken. */
const HIDE_FOR_CAPTURE_MS = 60;

/** How many saved lessons the tray menu lists. */
const MENU_LESSONS = 15;
const MUTE_NOTICE_MS = 2000;
const WELCOME_MS = 5000;
const STATUS_MS = 7000;
const SLOW_ANSWER_MS = 20_000;

/** Enough detail to read text, without sending a huge picture. */
const MAX_IMAGE_SIDE = 1568;
const IMAGE_QUALITY = 85;
const CIRCLE_PLACEHOLDER = 'What do you want to know about this?';
const CIRCLE_QUESTION = 'Explain what I circled.';
const PART_QUESTION = 'Explain this in more detail.';

/** Lessons stay above a fullscreen app that comes to the front mid-lesson. */
const KEEP_ON_TOP_MS = 1500;
const HOOK_CHECK_MS = 3000;
/** Held keys repeat. If the hook cannot see them being let go, the repeats stopping is the signal. */
const TALK_REPEAT_SILENCE_MS = 1200;
const TALK_CHECK_MS = 200;

const MAX_RECORDING_MS = 60_000;
const MIN_RECORDING_MS = 400;
/** Sixteen-bit mono at Whisper's rate, for the longest recording, with some slack. */
const MAX_WAV_BYTES = 44 + 16000 * 2 * 65;

/** Choices about the AI, which are for normal use. */
const PREFERENCES = new Set(['OVERLAY_PROVIDER', 'OVERLAY_MODEL', 'OVERLAY_EFFORT']);

// Testing switches. Normal use sets none of these.
/** Any switch makes this a separate copy, so a test cannot disturb the one you are using. */
const SEPARATE_COPY = Object.keys(process.env).some(name => name.startsWith('OVERLAY_') && !PREFERENCES.has(name));
/** Reinstalls the keyboard hook shortly after starting, to prove that works. */
const RESTART_HOOK_ON_START = process.env.OVERLAY_RESTART_HOOK === '1';
/** "drag", "close" or "click:x,y" (fractions of the note): acts on the note by itself shortly after it appears. */
const NOTE_TEST = process.env.OVERLAY_NOTE_TEST;
const NOTE_TEST_DELAY_MS = 2000;
const NOTE_POLL_MS = 40;
let noteTestRan = false;
const SHOW_IN_CAPTURE = process.env.OVERLAY_SHOW_IN_CAPTURE === '1';
/** Opens the panel at startup, with nothing asked. */
const OPEN_ON_START = process.env.OVERLAY_OPEN === '1';
/** "light" or "dark", instead of following Windows. */
const THEME = process.env.OVERLAY_THEME;
const FORCE_MUTED = process.env.OVERLAY_MUTED === '1';
const LOG_REPORTS = process.env.OVERLAY_LOG === '1';
const PLAY_DEMO_ON_START = process.env.OVERLAY_DEMO === '1';
const QUESTION_ON_START = process.env.OVERLAY_QUESTION;
/** Asks the starting question as a full lesson. */
const LESSON_ON_START = process.env.OVERLAY_LESSON === '1';
const SAVE_CIRCLE_TO = process.env.OVERLAY_SAVE_CIRCLE;
/** Saves the recording here and stops, without running speech recognition. */
const SAVE_VOICE_TO = process.env.OVERLAY_SAVE_VOICE;
/** Runs this recording through speech recognition as if it had just been spoken. */
const VOICE_FILE_ON_START = process.env.OVERLAY_VOICE_FILE;
/** Plays this saved lesson at startup, with no Codex involved. */
const LESSON_FILE_ON_START = process.env.OVERLAY_LESSON_FILE;
/** Uses this picture in place of the real screen, so a test never sends your desktop anywhere. */
const SCREEN_FILE = process.env.OVERLAY_SCREEN_FILE;
/** Saves one real capture here and quits, without asking anything. */
const SAVE_SCREEN_TO = process.env.OVERLAY_SAVE_SCREEN;
const EXIT_AFTER_MS = Number(process.env.OVERLAY_EXIT_AFTER_MS) || 0;
/** Sets the startup option to 1 or 0 and quits, for the install script. */
const SET_START_WITH_WINDOWS = process.env.OVERLAY_START_WITH_WINDOWS;

/** Started by Windows at login rather than by you, so it should stay quiet. */
const STARTED_AT_LOGIN = process.argv.includes('--at-login');

let overlay: BrowserWindow | undefined;
let muted = false;
let seeScreen = true;
let settingsFile = '';
let askWindow: BrowserWindow | undefined;
let drawWindow: BrowserWindow | undefined;
/** Armed while the keys are held, drawing while the mouse is down, then capturing. */
let circleState: 'idle' | 'armed' | 'drawing' | 'capturing' = 'idle';
let circleDisplay: Electron.Display | undefined;
/** The picture waiting for you to type your request. */
let pendingImage: string | undefined;
/** The part of a lesson you clicked, waiting in the same way. */
let pendingPart: PickedPart | undefined;
/** The lesson is paused on a part you clicked, until the panel closes. */
let lessonWaiting = false;
/** The screen as it was when the panel opened: exactly what will be sent, and what the thumbnail shows. */
let pendingLook: Promise<string | undefined> | undefined;
/** The last question as it was sent, for trying again or turning into a lesson. */
let lastAsk: { question: string; image?: string; source: 'circled' | 'screen'; about?: string } | undefined;
let askMode: AnswerMode = 'quick';
/** The panel is showing a conversation, so clicking elsewhere must not close it. */
let conversation = false;
let lastAnswerAt = 0;
let hasDraft = false;
/** You clicked elsewhere and may have changed what is on screen. */
let panelLeft = false;
let expanding = false;
let altSpace = true;
let hideFromCapture = false;
let capturing = 0;
let panelSpot: { x: number; y: number } | undefined;
let speaker: Speaker | undefined;
let holdDetector: HoldDetector | undefined;
let stopHook: (() => void) | undefined;
let restartHook: (() => void) | undefined;
let lastHookKeyAt = 0;
let awaitingHookProof = false;
let talkPressedAt = 0;
let lastTalkRepeatAt = 0;
let talkWatch: ReturnType<typeof setInterval> | undefined;
let voiceWindow: BrowserWindow | undefined;
let whisper: WhisperEngine | undefined;
/** requested: waiting for the microphone. listening: recording. finishing: turning it into text. */
let voiceState: 'idle' | 'requested' | 'listening' | 'finishing' = 'idle';
let voiceStartedAt = 0;
let voiceTimer: ReturnType<typeof setTimeout> | undefined;
/** Goes up on every cancel, so a transcript that arrives afterwards is thrown away. */
let voiceAttempt = 0;
/** The screen as it was when you finished speaking, on its way while Whisper works. */
let screenLook: Promise<string | undefined> | undefined;
/** Goes up when a question is stopped or replaced, so a picture still being taken is never sent. */
let questionAttempt = 0;
let tray: Tray | undefined;
let history: LessonHistory | undefined;
let assistant: Assistant | undefined;
let rendererReady = false;
let lastLesson: OverlayLesson = demoLesson;
let lessonPlaying = false;
/** A lesson is still being written, so more pieces may arrive. */
let streamOpen = false;
let spokenFirstLine = false;
let statusShowing = false;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
let slowTimer: ReturnType<typeof setTimeout> | undefined;
let questionStartedAt = 0;
let askShortcutTaken = false;

// Speech with no click or key press in the page would otherwise be blocked.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// A muted test makes no sound at all, whichever voice it uses.
if (FORCE_MUTED) app.commandLine.appendSwitch('mute-audio');
const REAL_DATA = path.join(app.getPath('appData'), 'aiassist-overlay');
app.setPath('userData', SEPARATE_COPY ? `${REAL_DATA}-test` : REAL_DATA);
// Also the name of its entry in the Windows startup list.
app.setAppUserModelId('AIAssist.Overlay');

const log = (message: string) => {
  if (LOG_REPORTS) console.log(`[overlay ${new Date().toISOString().slice(11, 23)}] ${message}`);
};

const displayUnderMouse = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint());

/** The work area, not the full display, so the taskbar stays visible and usable. */
const overlayBounds = () => displayUnderMouse().workArea;

/**
 * Our own windows are always kept out of the pictures we take. Anyone else's screenshots and
 * screen sharing show them, unless you choose otherwise in the tray menu.
 * Click-through makes a window layered, and a layered window silently rejects capture
 * exclusion until its opacity has been set. isContentProtected() still reports true when
 * that happens, so check with scripts/check-overlay.ps1 instead.
 */
function applyCapturePolicy(window: BrowserWindow): void {
  // The panel is never click-through, and layering it could cost it the glass.
  if (window !== askWindow) window.setOpacity(1);
  window.setContentProtection((hideFromCapture || capturing > 0) && !SHOW_IN_CAPTURE);
}

function applyCapturePolicies(): void {
  for (const window of [overlay, askWindow, drawWindow]) if (window && !window.isDestroyed()) applyCapturePolicy(window);
}

const lockDown = (window: BrowserWindow) => {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
};

function createOverlay(): BrowserWindow {
  const window = new BrowserWindow({
    ...overlayBounds(),
    show: false,
    // Adds WS_EX_TOOLWINDOW, which keeps it out of Alt+Tab.
    type: 'toolbar',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    title: 'AI Assist overlay',
    webPreferences: {
      preload: path.join(__dirname, 'overlay-preload.cjs'),
      additionalArguments: muted ? ['--overlay-muted'] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  window.setAlwaysOnTop(true, 'screen-saver');
  // Every click and scroll goes to whatever is underneath.
  window.setIgnoreMouseEvents(true);
  applyCapturePolicy(window);
  lockDown(window);
  return window;
}

/** The one part you interact with, so it is its own small window that can take focus. */
function createAskWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: PANEL_WIDTH,
    height: BAR_HEIGHT,
    show: false,
    type: 'toolbar',
    frame: false,
    // Windows only draws its glass, rounded corners and shadow for a window that is not transparent.
    transparent: false,
    backgroundMaterial: 'acrylic',
    backgroundColor: '#00000000',
    roundedCorners: true,
    thickFrame: true,
    hasShadow: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    title: 'AI Assist ask',
    webPreferences: {
      preload: path.join(__dirname, 'ask-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // One level above the overlay.
  window.setAlwaysOnTop(true, 'screen-saver', 1);
  window.setContentProtection(hideFromCapture && !SHOW_IN_CAPTURE);
  lockDown(window);
  window.on('blur', () => {
    panelLeft = true;
    // Closing it by clicking elsewhere is only right when there is nothing in it to lose.
    if (!window.isVisible() || conversation || hasDraft || pendingImage || pendingPart) return;
    log('ask lost focus while empty');
    dismissAsk();
  });
  window.on('focus', () => {
    if (!panelLeft) return;
    panelLeft = false;
    if (window.isVisible() && !pendingImage && !pendingPart) startLook();
  });
  // Only after a drag, not when the app moves it.
  window.on('moved', () => {
    const { x, y } = window.getBounds();
    const area = screen.getDisplayMatching(window.getBounds()).workArea;
    panelSpot = { x: x - area.x, y: y - area.y };
    storeSettings();
  });
  return window;
}

/** Covers the display while circling. It catches the mouse but never takes keyboard focus. */
function createDrawWindow(): BrowserWindow {
  const window = new BrowserWindow({
    ...screen.getPrimaryDisplay().bounds,
    show: false,
    type: 'toolbar',
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    thickFrame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    title: 'AI Assist circle',
    webPreferences: {
      preload: path.join(__dirname, 'draw-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  window.setAlwaysOnTop(true, 'screen-saver');
  applyCapturePolicy(window);
  lockDown(window);
  return window;
}

/** Never shown. It only exists so the microphone runs in a page of its own. */
function createVoiceWindow(): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    title: 'AI Assist microphone',
    webPreferences: {
      preload: path.join(__dirname, 'voice-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  lockDown(window);
  return window;
}

function beginTalking(): void {
  // The shortcut repeats while held, so only the first press counts.
  if (voiceState !== 'idle' || !voiceWindow) return;
  voiceState = 'requested';
  voiceAttempt += 1;
  cancelCircle();
  // Otherwise the microphone would hear the lesson, and this replaces the question anyway.
  stopAnswer();
  speaker?.cancel();
  clearTimeout(slowTimer);
  setStatus(null);
  stopLesson();
  voiceTimer = setTimeout(stopTalking, MAX_RECORDING_MS);
  talkPressedAt = Date.now();
  clearInterval(talkWatch);
  talkWatch = setInterval(checkTalkRelease, TALK_CHECK_MS);
  voiceWindow.webContents.send('voice:start');
  log('voice: requested');
}

function onTalkShortcut(): void {
  lastTalkRepeatAt = Date.now();
  beginTalking();
}

/** For when the hook missed the press, as it does behind an elevated window, and so will miss the release. */
function checkTalkRelease(): void {
  if (voiceState !== 'requested' && voiceState !== 'listening') return clearInterval(talkWatch);
  // A key the hook saw around the press means it is working, and will report the release itself.
  if (lastHookKeyAt >= talkPressedAt - 500) return;
  if (Date.now() - lastTalkRepeatAt < TALK_REPEAT_SILENCE_MS) return;
  log('voice: release not seen by the hook; going by key repeat');
  stopTalking();
}

function stopTalking(): void {
  if (voiceState !== 'requested' && voiceState !== 'listening') return;
  clearTimeout(voiceTimer);
  const tooShort = voiceState === 'requested' || Date.now() - voiceStartedAt < MIN_RECORDING_MS;
  if (tooShort) {
    voiceAttempt += 1;
    voiceState = 'idle';
    voiceWindow?.webContents.send('voice:cancel');
    setStatus('Hold Ctrl+Alt+V while you speak.', STATUS_MS);
    log('voice: too short');
    return;
  }
  voiceState = 'finishing';
  screenLook = lookAtScreen();
  voiceWindow?.webContents.send('voice:stop');
  setStatus('Transcribing…');
}

function cancelTalking(): void {
  if (voiceState === 'idle') return;
  clearTimeout(voiceTimer);
  voiceState = 'idle';
  voiceAttempt += 1;
  voiceWindow?.webContents.send('voice:cancel');
  setStatus(null);
  log('voice: cancelled');
}

function voiceFailed(message: string): void {
  clearTimeout(voiceTimer);
  voiceState = 'idle';
  voiceAttempt += 1;
  setStatus(message, STATUS_MS);
  log(`voice: failed: ${message}`);
}

async function finishTalking(wav: Uint8Array): Promise<void> {
  const attempt = voiceAttempt;
  if (voiceState !== 'finishing' || !whisper) return;
  log(`voice: recorded ${wav.length} bytes`);
  if (SAVE_VOICE_TO) {
    await writeFile(SAVE_VOICE_TO, wav);
    voiceState = 'idle';
    setStatus(null);
    return;
  }
  let text: string;
  const started = Date.now();
  try {
    text = cleanTranscript(await whisper.transcribe(wav, percent => {
      if (attempt === voiceAttempt) setStatus(`Downloading the speech model: ${percent}%`);
    }));
  } catch (error) {
    if (attempt === voiceAttempt) voiceFailed(error instanceof Error ? error.message : String(error));
    return;
  }
  // Cancelled while it was being transcribed.
  if (attempt !== voiceAttempt) return;
  voiceState = 'idle';
  log(`voice: transcribed in ${Date.now() - started} ms: ${text}`);
  if (!text) {
    setStatus("I didn't catch that. Try again?", STATUS_MS);
    return;
  }
  setStatus(null);
  if (!pendingImage && !pendingPart) pendingLook = screenLook;
  openPanel({ quiet: true });
  void submitQuestion(text);
}

function beginCircle(): void {
  if (!drawWindow || circleState !== 'idle' || voiceState !== 'idle') return;
  // The box for an earlier circle is open, and you may be about to press V to speak into it.
  if ((pendingImage || pendingPart) && askWindow?.isVisible()) return;
  clearHighlight();
  circleDisplay = displayUnderMouse();
  drawWindow.setBounds(circleDisplay.bounds);
  drawWindow.setIgnoreMouseEvents(false);
  // Changing mouse handling can drop capture exclusion, so this comes after it.
  applyCapturePolicy(drawWindow);
  drawWindow.webContents.send('draw:begin');
  drawWindow.showInactive();
  // Showing alone leaves it behind any other always-on-top window.
  drawWindow.moveTop();
  circleState = 'armed';
  log('circle: armed');
}

function cancelCircle(): void {
  if (circleState === 'idle') return;
  circleState = 'idle';
  clearHighlight();
  log('circle: cancelled');
}

/** The ink stays up while you type and while Codex thinks, without blocking clicks. */
function clearHighlight(): void {
  if (!drawWindow?.isVisible()) return;
  drawWindow.webContents.send('draw:clear');
  drawWindow.hide();
}

/** For when an answer arrives: a newer circle you are still working on stays. */
function clearAnsweredHighlight(): void {
  if (circleState === 'idle' && !pendingImage) clearHighlight();
}

/** Our own windows are kept out of it. */
async function photographDisplay(display: Electron.Display): Promise<Electron.NativeImage> {
  const scale = display.scaleFactor;
  capturing += 1;
  applyCapturePolicies();
  let sources: Electron.DesktopCapturerSource[];
  try {
    await new Promise(resolve => setTimeout(resolve, HIDE_FOR_CAPTURE_MS));
    sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) },
    });
  } finally {
    capturing -= 1;
    applyCapturePolicies();
  }
  const source = sources.find(entry => entry.display_id === String(display.id)) ?? sources[0];
  if (!source || source.thumbnail.isEmpty()) throw new Error('Could not capture the screen.');
  return source.thumbnail;
}

function encodeImage(picture: Electron.NativeImage): { jpeg: Buffer; size: Electron.Size } {
  let image = picture;
  const { width, height } = image.getSize();
  const longest = Math.max(width, height);
  if (longest > MAX_IMAGE_SIDE) {
    image = image.resize({ width: Math.round((width * MAX_IMAGE_SIDE) / longest), height: Math.round((height * MAX_IMAGE_SIDE) / longest), quality: 'best' });
  }
  return { jpeg: image.toJPEG(IMAGE_QUALITY), size: image.getSize() };
}

const dataUrl = (jpeg: Buffer) => `data:image/jpeg;base64,${jpeg.toString('base64')}`;

/** Photographs the screen and returns only the circled part. */
async function captureCircle(display: Electron.Display, bounds: Rect): Promise<string> {
  const photo = await photographDisplay(display);
  const { jpeg, size } = encodeImage(photo.crop(cropRect(bounds, display.size, photo.getSize().width / display.size.width)));
  if (SAVE_CIRCLE_TO) await writeFile(SAVE_CIRCLE_TO, jpeg);
  log(`circle: captured ${size.width}x${size.height}, ${jpeg.length} bytes`);
  return dataUrl(jpeg);
}

async function captureScreen(): Promise<Buffer> {
  const started = Date.now();
  const { jpeg, size } = encodeImage(await photographDisplay(displayUnderMouse()));
  log(`screen: captured ${size.width}x${size.height}, ${jpeg.length} bytes, in ${Date.now() - started} ms`);
  return jpeg;
}

/** The screen under your mouse, unless you turned this off, or circled or clicked something instead. */
async function lookAtScreen(): Promise<string | undefined> {
  if (!seeScreen || pendingImage || pendingPart) return undefined;
  try {
    return dataUrl(SCREEN_FILE ? await readFile(SCREEN_FILE) : await captureScreen());
  } catch (error) {
    // A question without the picture is still worth answering.
    console.error('Could not capture the screen:', error);
    return undefined;
  }
}

function showLook(look: AskLook | null): void {
  askWindow?.webContents.send('ask:look', look);
}

/** Photographs the screen for the next question, and shows you the picture. */
function startLook(): void {
  const look = lookAtScreen();
  pendingLook = look;
  void look.then(url => {
    // A newer picture, or none, may have taken its place.
    if (pendingLook === look) showLook(url ? { label: 'Screen', url } : null);
  });
}

/** The next question goes without a picture. */
function dropLook(): void {
  pendingLook = undefined;
  if (pendingImage) {
    pendingImage = undefined;
    clearHighlight();
    log('circle: dropped');
  }
  showLook(null);
}

async function finishCircle(bounds: Rect): Promise<void> {
  const display = circleDisplay;
  if (circleState !== 'drawing' || !display || !drawWindow) return;
  if (!isCircle(bounds)) return cancelCircle();
  circleState = 'capturing';
  drawWindow.setIgnoreMouseEvents(true);
  applyCapturePolicy(drawWindow);
  let image: string;
  try {
    image = await captureCircle(display, bounds);
  } catch (error) {
    cancelCircle();
    setStatus(error instanceof Error ? error.message : String(error), STATUS_MS);
    return;
  }
  // Esc may have cancelled during the capture.
  if ((circleState as string) !== 'capturing') return;
  circleState = 'idle';
  pendingImage = image;
  pendingLook = undefined;
  openPanel({ near: { x: display.bounds.x + bounds.x, y: display.bounds.y + bounds.y, width: bounds.width, height: bounds.height }, placeholder: CIRCLE_PLACEHOLDER });
  showLook({ label: 'Selection', url: image });
}

/** Hooks the keyboard to notice a held key, which Electron's shortcuts cannot report. */
async function startCircleKeys(): Promise<boolean> {
  try {
    const { uIOhook, UiohookKey } = await import('uiohook-napi');
    const detector = new HoldDetector({
      onHold: beginCircle,
      // Once the mouse is down the stroke carries on, so you can let go of the keys early.
      onRelease: () => {
        if (circleState === 'armed') cancelCircle();
      },
    });
    holdDetector = detector;
    const endsTalking = (keycode: number) => keycode === UiohookKey.V || keycode === UiohookKey.Ctrl || keycode === UiohookKey.Alt;
    // Only the left keys: AltGr, used for typing on many keyboards, reports as Ctrl plus right Alt.
    const classify = (keycode: number) => (keycode === UiohookKey.Ctrl ? 'ctrl' : keycode === UiohookKey.Alt ? 'alt' : 'other');
    const watchdog = new HookWatchdog(() => restartHook?.());
    uIOhook.on('input', () => {
      watchdog.noteEvent();
      if (!awaitingHookProof) return;
      awaitingHookProof = false;
      log('keyboard hook: hearing input again');
    });
    uIOhook.on('mousedown', event => {
      if (event.button === 1) pressNote();
    });
    uIOhook.on('mousemove', moveNotePointer);
    uIOhook.on('mouseup', event => {
      if (event.button === 1) releaseNote();
    });
    uIOhook.on('keydown', event => {
      lastHookKeyAt = Date.now();
      if (event.keycode === UiohookKey.Escape) {
        cancelCircle();
        cancelTalking();
      }
      detector.keyDown(classify(event.keycode));
    });
    uIOhook.on('keyup', event => {
      detector.keyUp(classify(event.keycode));
      if (endsTalking(event.keycode)) stopTalking();
    });
    uIOhook.start();
    stopHook = () => uIOhook.stop();
    restartHook = () => {
      try {
        detector.reset();
        uIOhook.stop();
        uIOhook.start();
        awaitingHookProof = true;
        log('keyboard hook: reinstalled');
      } catch (error) {
        console.error('Could not reinstall the keyboard hook:', error);
      }
    };
    setInterval(() => watchdog.check(powerMonitor.getSystemIdleTime()), HOOK_CHECK_MS);
    return true;
  } catch (error) {
    console.error('Could not start the keyboard hook:', error);
    return false;
  }
}

// The overlay ignores the mouse except while the pointer is over the note, so the rest of the
// screen keeps working. Windows can only switch this for the whole window, hence the polling.
let noteArea: Rect | null = null;
let noteHeld = false;
let noteClickable = false;
let noteHovered = false;
let notePoll: NodeJS.Timeout | undefined;

/** Stands in for the real mouse in tests, which must never move it. */
let simulatedPointer: { x: number; y: number } | undefined;

function notePointer(): { x: number; y: number } {
  if (simulatedPointer) return simulatedPointer;
  const cursor = screen.getCursorScreenPoint();
  const bounds = overlay!.getBounds();
  return { x: cursor.x - bounds.x, y: cursor.y - bounds.y };
}

function updateNoteClicks(): void {
  if (!overlay || overlay.isDestroyed()) return;
  const point = notePointer();
  const over = noteArea !== null && overlay.isVisible() && contains(noteArea, point.x, point.y);
  if (over !== noteHovered) {
    noteHovered = over;
    overlay.webContents.send('overlay:note-hover', over);
  }
  const clickable = noteHeld || over;
  if (clickable === noteClickable) return;
  noteClickable = clickable;
  overlay.setIgnoreMouseEvents(!clickable);
}

// A window that cannot take focus has its real clicks discarded by Chromium. That is what keeps
// a click on the note from reaching the app underneath or taking focus from it, so the presses
// are read from the global hook instead and handed to the page.
let notePressed = false;

function sendNoteMouse(type: 'mouseDown' | 'mouseUp' | 'mouseMove'): void {
  const { x, y } = notePointer();
  const held = type === 'mouseDown' || (type === 'mouseMove' && notePressed);
  overlay?.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1, modifiers: held ? ['leftbuttondown'] : [] });
}

function pressNote(): void {
  if (!overlay || overlay.isDestroyed()) return;
  updateNoteClicks();
  if (!noteClickable) return;
  sendNoteMouse('mouseMove');
  notePressed = true;
  sendNoteMouse('mouseDown');
}

function moveNotePointer(): void {
  if (notePressed) sendNoteMouse('mouseMove');
}

function releaseNote(): void {
  if (!notePressed) return;
  notePressed = false;
  sendNoteMouse('mouseUp');
}

function setNoteArea(area: Rect | null): void {
  noteArea = area;
  if (!area) notePressed = false;
  if (area && !notePoll) notePoll = setInterval(updateNoteClicks, NOTE_POLL_MS);
  if (!area && notePoll) {
    clearInterval(notePoll);
    notePoll = undefined;
  }
  updateNoteClicks();
  if (area && NOTE_TEST && !noteTestRan) {
    noteTestRan = true;
    setTimeout(runNoteTest, NOTE_TEST_DELAY_MS);
  }
}

/** Drags or closes the note through the same steps as a real press, with the real mouse untouched. */
function runNoteTest(): void {
  if (!noteArea) return;
  const { x, y, width, height } = noteArea;
  const at = (pointerX: number, pointerY: number) => {
    simulatedPointer = { x: pointerX, y: pointerY };
  };
  const spot = /^click:([\d.]+),([\d.]+)$/.exec(NOTE_TEST ?? '');
  if (spot) {
    at(Math.round(x + width * Number(spot[1])), Math.round(y + height * Number(spot[2])));
    pressNote();
    releaseNote();
  } else if (NOTE_TEST === 'close') {
    at(x + width - 17, y + 16);
    pressNote();
    releaseNote();
  } else {
    log(`note at ${x},${y}`);
    at(x + 80, y + 16);
    pressNote();
    at(x - 70, y + 56);
    moveNotePointer();
    at(x - 220, y + 96);
    moveNotePointer();
    releaseNote();
    setTimeout(() => log(`note dragged to ${noteArea?.x},${noteArea?.y}`), 400);
  }
  simulatedPointer = undefined;
}

function showOverlay(): void {
  if (!overlay || overlay.isDestroyed()) return;
  // It appears on the screen you are using, then stays there for the rest of the answer.
  if (!overlay.isVisible()) {
    // Moving between screens with different scaling takes two tries to come out the right size.
    overlay.setBounds(overlayBounds());
    overlay.setBounds(overlayBounds());
  }
  applyCapturePolicy(overlay);
  overlay.showInactive();
  overlay.moveTop();
}

function hideOverlayIfIdle(): void {
  if (!lessonPlaying && !statusShowing) overlay?.hide();
}

function setStatus(text: string | null, hideAfterMs?: number): void {
  clearTimeout(statusTimer);
  statusShowing = text !== null;
  if (text !== null) showOverlay();
  overlay?.webContents.send('overlay:status', text);
  if (text === null) hideOverlayIfIdle();
  else if (hideAfterMs) statusTimer = setTimeout(() => setStatus(null), hideAfterMs);
}

function play(lesson: OverlayLesson): void {
  if (!rendererReady) return;
  // A replay replaces anything still being written.
  stopAnswer();
  dismissAsk();
  streamOpen = false;
  lastLesson = lesson;
  clearTimeout(statusTimer);
  statusShowing = false;
  lessonPlaying = true;
  showOverlay();
  overlay?.webContents.send('overlay:play', lesson);
}

function receiveItem(item: StreamItem): void {
  if (item.kind === 'problem') return log(`rejected: ${item.message}`);
  if (askMode === 'quick') {
    if (item.kind === 'answer' && !spokenFirstLine) {
      spokenFirstLine = true;
      clearAnsweredHighlight();
      log(`first answer after ${Date.now() - questionStartedAt} ms`);
    }
    log(`answer: ${item.kind === 'answer' ? `${item.block.type}: ${item.block.text}` : item.kind}`);
    askWindow?.webContents.send('ask:item', questionAttempt, item);
    return;
  }
  // A lesson has no use for quick-answer pieces.
  if (item.kind === 'answer') return;
  if (item.kind === 'title') {
    overlay?.webContents.send('overlay:stream-title', item.title);
    return log(`lesson title: ${item.title}`);
  }
  if (!streamOpen) {
    streamOpen = true;
    spokenFirstLine = false;
    clearTimeout(slowTimer);
    clearTimeout(statusTimer);
    statusShowing = false;
    lessonPlaying = true;
    showOverlay();
    overlay?.webContents.send('overlay:stream-begin');
  }
  if (item.kind === 'part') {
    overlay?.webContents.send('overlay:stream-part', item.part);
    return;
  }
  if (item.kind === 'figure') {
    log(`figure: ${item.figure.kind} ${item.figure.id}`);
    overlay?.webContents.send('overlay:stream-figure', item.figure);
    return;
  }
  if (item.kind === 'reveal') {
    overlay?.webContents.send('overlay:stream-reveal', item.steps);
    return;
  }
  overlay?.webContents.send('overlay:stream-line', item.line);
  log(`says: ${item.line.say}`);
  if (spokenFirstLine) return;
  spokenFirstLine = true;
  // The lesson takes over from the panel, which keeps the answer for when you open it again.
  if (expanding) dismissAsk();
  clearAnsweredHighlight();
  log(`first line after ${Date.now() - questionStartedAt} ms`);
}

function stopLesson(): void {
  streamOpen = false;
  if (!lessonPlaying) return;
  lessonPlaying = false;
  overlay?.webContents.send('overlay:stop');
  hideOverlayIfIdle();
}

/** Ends whatever is on screen, and any question still being answered. */
function stopEverything(): void {
  stopAnswer();
  clearTimeout(slowTimer);
  setStatus(null);
  stopLesson();
  cancelCircle();
  cancelTalking();
  dismissAsk();
  clearHighlight();
}

/** Ends the question being answered and leaves the panel open with whatever has arrived. */
function stopAnswer(): void {
  const stopped = questionAttempt;
  questionAttempt += 1;
  void assistant?.cancel();
  if (askMode === 'quick' && askWindow) finishInPanel(stopped, { outcome: 'cancelled' });
  setExpanding(false);
}

/** You clicked part of the lesson: the box opens under the note, or turns to the new part if it is open. */
function pickPart(value: unknown): void {
  const part = readPick(value);
  if (!part || !lessonPlaying || !noteArea || !overlay || pendingImage || circleState !== 'idle' || voiceState !== 'idle') {
    // Otherwise the lesson would wait for a question that is not coming.
    overlay?.webContents.send('overlay:deselect');
    return;
  }
  pendingPart = part;
  lessonWaiting = true;
  pendingLook = undefined;
  showLook(null);
  log(`picked: ${part.name}`);
  const { x, y } = overlay.getBounds();
  openPanel({ near: { ...noteArea, x: x + noteArea.x, y: y + noteArea.y }, placeholder: `Ask about “${part.name}”` });
}

/** What the shortcut does: opens the panel, brings it back to the front, or closes it. */
function toggleAsk(): void {
  if (!askWindow || askWindow.isDestroyed()) return;
  if (askWindow.isVisible() && askWindow.isFocused()) return dismissAsk();
  openPanel();
}

interface PanelOptions {
  /** Something on screen the panel must not cover. */
  near?: Rect;
  placeholder?: string;
  /** Shows it without taking the keyboard from the app you are in. */
  quiet?: boolean;
}

function openPanel({ near, placeholder, quiet = false }: PanelOptions = {}): void {
  if (!askWindow || askWindow.isDestroyed()) return;
  const wasVisible = askWindow.isVisible();
  const fresh = !wasVisible && conversation && !assistant?.busy && Date.now() - lastAnswerAt > THREAD_MS;
  if (fresh) forgetThread();
  const waiting = Boolean(pendingImage || pendingPart);
  if (!wasVisible) {
    applyCapturePolicy(askWindow);
    const area = near ? screen.getDisplayMatching(near).workArea : overlayBounds();
    const size = { width: PANEL_WIDTH, height: TYPICAL_PANEL_HEIGHT };
    const spot = near ? panelBeside(near, area, size) : defaultPanelPosition(area, size, panelSpot);
    const height = conversation && !fresh ? askWindow.getBounds().height : BAR_HEIGHT;
    placePanel({ ...spot, width: PANEL_WIDTH, height });
    panelLeft = quiet;
    if (!waiting && !quiet) startLook();
  }
  if (quiet) askWindow.showInactive();
  else {
    askWindow.show();
    askWindow.focus();
  }
  askWindow.moveTop();
  const options: AskOptions = { placeholder, allowEmpty: waiting, fresh, quiet };
  askWindow.webContents.send('ask:open', options);
  log(`ask opened; focused=${askWindow.isFocused()} near=${Boolean(near)} fresh=${fresh}`);
}

function placePanel(bounds: Rect): void {
  // Moving between screens with different scaling takes two tries to come out the right size.
  askWindow?.setBounds(bounds);
  askWindow?.setBounds(bounds);
}

/** The top edge stays put as the answer grows, unless that would run off the screen. */
function growPanel(wanted: unknown, large: unknown): void {
  if (!askWindow || typeof wanted !== 'number' || !Number.isFinite(wanted)) return;
  const bounds = askWindow.getBounds();
  const area = screen.getDisplayMatching(bounds).workArea;
  const limit = Math.min(large === true ? MAX_LARGE_HEIGHT : MAX_PANEL_HEIGHT, Math.round(area.height * (large === true ? 0.95 : MAX_PANEL_FRACTION)));
  const height = Math.max(BAR_HEIGHT, Math.min(Math.round(wanted), limit));
  const width = large === true ? LARGE_PANEL_WIDTH : PANEL_WIDTH;
  if (height === bounds.height && width === bounds.width) return;
  // It widens toward the middle of the screen, so the edge it sits by stays put.
  const onRight = bounds.x + bounds.width / 2 > area.x + area.width / 2;
  askWindow.setBounds(clampPanel({ x: onRight ? bounds.x + bounds.width - width : bounds.x, y: bounds.y, width, height }, area));
}

function forgetThread(): void {
  conversation = false;
  lastAsk = undefined;
  assistant?.forget();
}

/** Closes the panel without asking, dropping any circled area or clicked part with it. */
function dismissAsk(): void {
  closeAsk();
  setExpanding(false);
  pendingPart = undefined;
  if (lessonWaiting) {
    lessonWaiting = false;
    overlay?.webContents.send('overlay:deselect');
    log('part: released');
  }
  dropLook();
}

function closeAsk(): void {
  if (!askWindow?.isVisible()) return;
  speaker?.cancel();
  askWindow.webContents.send('ask:closed');
  // Focus is already where you clicked, and taking part in it here would move it.
  if (!askWindow.isFocused()) return askWindow.hide();
  // Hiding alone leaves the hidden window active, and your next keystrokes go nowhere.
  // Minimizing makes Windows activate the app you were in. A minimized window still sits
  // on the desktop as a stub and hide() ignores it, so un-minimize it, without taking
  // focus back, before hiding it.
  askWindow.minimize();
  askWindow.showInactive();
  askWindow.hide();
}

function setExpanding(on: boolean): void {
  if (expanding === on) return;
  expanding = on;
  askWindow?.webContents.send('ask:expanding', on);
}

function finishInPanel(id: number, result: AskResult): void {
  lastAnswerAt = Date.now();
  askWindow?.webContents.send('ask:done', id, result);
}

function rememberLesson(lesson: OverlayLesson): void {
  lastLesson = lesson;
  try {
    history?.add(lesson);
  } catch (error) {
    // The lesson still plays, and can be replayed until the app closes.
    console.error('Could not save the lesson:', error);
  }
  tray?.setContextMenu(trayMenu());
}

function forgetLessons(): void {
  history?.clear();
  lastLesson = demoLesson;
  settingChanged('Saved lessons deleted.');
}

function lessonMenu(): Electron.MenuItemConstructorOptions[] {
  const saved = history?.lessons.slice(0, MENU_LESSONS) ?? [];
  if (!saved.length) return [{ label: 'Nothing saved yet', enabled: false }];
  return [
    // A single & would underline the next letter instead of showing.
    ...saved.map(({ lesson }) => ({ label: lesson.title.replaceAll('&', '&&'), click: () => play(lesson) })),
    { type: 'separator' },
    { label: 'Delete all saved lessons', click: forgetLessons },
  ];
}

function finishQuestion(result: AssistantResult): void {
  clearTimeout(slowTimer);
  clearAnsweredHighlight();
  const lines = result.outcome === 'lesson' ? ` (${result.lesson?.lines.length ?? 'no saved'} lines)` : '';
  log(`question finished after ${Date.now() - questionStartedAt} ms: ${result.outcome}${lines}`);
  // Whoever cancelled has already dealt with the screen, and may have started something new on it.
  if (result.outcome === 'cancelled') return;
  if (askMode === 'quick') return finishInPanel(questionAttempt, result.outcome === 'lesson' ? { outcome: 'answer' } : result);
  setExpanding(false);
  if (result.outcome === 'lesson') {
    if (result.lesson) rememberLesson(result.lesson);
    // The lesson plays out whatever has arrived, then ends itself.
    if (streamOpen) overlay?.webContents.send('overlay:stream-end');
    streamOpen = false;
    return;
  }
  // Parts with no spoken line are nothing to show.
  stopLesson();
  switch (result.outcome) {
    case 'text':
      setStatus(result.text.slice(0, 400), STATUS_MS);
      break;
    case 'error':
      setStatus(result.message.slice(0, 400), STATUS_MS);
      break;
  }
}

async function submitQuestion(typed: string, mode: AnswerMode = 'quick'): Promise<void> {
  if (!assistant) return;
  const attempt = ++questionAttempt;
  const circled = pendingImage;
  const part = pendingPart;
  const look = pendingLook;
  pendingImage = undefined;
  pendingPart = undefined;
  pendingLook = undefined;
  const question = typed.trim() || (circled ? CIRCLE_QUESTION : part ? PART_QUESTION : '');
  if (!question) return;
  beginAnswer(attempt, question, mode);
  showLook(null);
  // The lesson is still there to come back to when the question is about part of it.
  if (!lessonWaiting) stopLesson();
  else if (streamOpen) {
    // Asking replaces whatever was still being written, so the lesson ends with what it has.
    streamOpen = false;
    overlay?.webContents.send('overlay:stream-end');
  }
  const image = circled ?? (await look);
  // Stopped or replaced while the picture was being taken.
  if (attempt !== questionAttempt) return;
  await send(attempt, { question, image, source: circled ? 'circled' : 'screen', about: part && aboutNote(part) }, mode);
}

function beginAnswer(attempt: number, question: string, mode: AnswerMode): void {
  askMode = mode;
  spokenFirstLine = false;
  questionStartedAt = Date.now();
  clearTimeout(slowTimer);
  if (mode === 'lesson') {
    if (!expanding) setStatus('Thinking…');
    slowTimer = setTimeout(() => {
      if (assistant?.busy && statusShowing) setStatus('Still working on it…');
    }, SLOW_ANSWER_MS);
    return;
  }
  // Opened first, as opening is what clears away a conversation that is over.
  if (!askWindow?.isVisible()) openPanel({ quiet: true });
  conversation = true;
  askWindow?.webContents.send('ask:question', attempt, question);
}

async function send(attempt: number, ask: NonNullable<typeof lastAsk>, mode: AnswerMode): Promise<void> {
  if (!assistant) return;
  if (assistant.busy) await assistant.cancel();
  if (attempt !== questionAttempt) return;
  if (mode === 'quick') lastAsk = ask;
  log(`question (${mode}): ${ask.question}${ask.image ? ` (with ${ask.source === 'circled' ? 'circled area' : 'screen'})` : ''}${ask.about ? ` ${ask.about}` : ''}`);
  try {
    await assistant.ask(ask.question, ask.image, ask.source, ask.about, mode);
  } catch (error) {
    clearHighlight();
    finishQuestion({ outcome: 'error', message: error instanceof Error ? error.message : String(error) });
  }
}

function retryQuestion(): void {
  if (!lastAsk) return;
  const attempt = ++questionAttempt;
  beginAnswer(attempt, lastAsk.question, 'quick');
  void send(attempt, lastAsk, 'quick');
}

/** Turns the short answer into a narrated lesson. The panel stays until its first line is ready. */
function expandAnswer(answer: string): void {
  if (!lastAsk || assistant?.busy) return setExpanding(false);
  const attempt = ++questionAttempt;
  expanding = true;
  beginAnswer(attempt, lastAsk.question, 'lesson');
  stopLesson();
  const about = [lastAsk.about, `(Now give me the full lesson on this. The short answer was: ${answer.slice(0, 1200)})`].filter(Boolean).join(' ');
  void send(attempt, { ...lastAsk, about }, 'lesson');
}

/** One sentence as sound for the panel, fetching the voice the first time. */
async function speakForPanel(text: string): Promise<Awaited<ReturnType<Speaker['say']>>> {
  if (!speaker) return null;
  const notice = (message: string) => askWindow?.webContents.send('ask:notice', message);
  try {
    if (!speaker.installed) {
      notice('Downloading the voice, just this once…');
      await speaker.install(percent => notice(`Downloading the voice, just this once: ${percent}%`));
      notice('');
    }
    // Closed during the download, so nobody is waiting to hear it.
    if (!askWindow?.isVisible()) return null;
    return await speaker.say(text);
  } catch (error) {
    console.error('Could not get the voice:', error);
    notice('Could not download the better voice, so this is the Windows one.');
    return null;
  }
}

function storeSettings(): void {
  saveSettings(settingsFile, { muted, seeScreen, altSpace, hidden: hideFromCapture, panel: panelSpot });
}

/** Saves a changed setting and says so. The caption area belongs to any lesson in progress. */
function settingChanged(notice: string): void {
  storeSettings();
  tray?.setContextMenu(trayMenu());
  const idle = !lessonPlaying && !assistant?.busy && voiceState === 'idle';
  if (idle) setStatus(notice, MUTE_NOTICE_MS);
}

function toggleMute(): void {
  muted = !muted;
  overlay?.webContents.send('overlay:muted', muted);
  log(`muted: ${muted}`);
  settingChanged(muted ? 'Lessons are now captions only.' : 'Lessons are now spoken.');
}

function toggleSeeScreen(): void {
  seeScreen = !seeScreen;
  log(`see screen: ${seeScreen}`);
  if (askWindow?.isVisible() && !pendingImage && !pendingPart) {
    if (seeScreen) startLook();
    else dropLook();
  }
  settingChanged(seeScreen ? 'Questions now include your screen.' : 'Screen off. Only circled areas are sent.');
}

/** False if another app already has it. */
function applyAltSpace(): boolean {
  globalShortcut.unregister(OPEN_SHORTCUT);
  return !altSpace || registerShortcut(OPEN_SHORTCUT, toggleAsk);
}

const openKeys = () => (globalShortcut.isRegistered(OPEN_SHORTCUT) ? 'Alt+Space' : 'Ctrl+Alt+A');

function toggleAltSpace(): void {
  altSpace = !altSpace;
  const worked = applyAltSpace();
  tray?.setToolTip(`AI Assist: ${openKeys()} to ask`);
  settingChanged(worked ? `Press ${openKeys()} to ask.` : 'Another app is using Alt+Space. Ctrl+Alt+A still works.');
}

function toggleHidden(): void {
  hideFromCapture = !hideFromCapture;
  applyCapturePolicies();
  settingChanged(hideFromCapture ? 'Hidden from screenshots and screen sharing.' : 'Visible in screenshots and screen sharing.');
}

const loginItem = () => ({ path: process.execPath, args: [path.join(__dirname, 'overlay-main.cjs'), '--at-login'] });
const startsWithWindows = () => app.getLoginItemSettings(loginItem()).openAtLogin;

function setStartWithWindows(on: boolean): void {
  app.setLoginItemSettings({ ...loginItem(), openAtLogin: on });
  log(`start with Windows: ${startsWithWindows()}`);
}

function toggleStartWithWindows(): void {
  setStartWithWindows(!startsWithWindows());
  settingChanged(startsWithWindows() ? 'It will start with Windows.' : 'It will no longer start with Windows.');
}

function trayMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: `Ask (${openKeys()})`, click: () => openPanel() },
    { label: 'Replay last lesson (Ctrl+Alt+R)', click: () => play(lastLesson) },
    { label: 'Saved lessons', submenu: lessonMenu() },
    { label: 'Stop (Ctrl+Alt+X)', click: stopEverything },
    { label: 'Mute lessons (Ctrl+Alt+M)', type: 'checkbox', checked: muted, click: toggleMute },
    { label: 'Include my screen with questions (Ctrl+Alt+S)', type: 'checkbox', checked: seeScreen, click: toggleSeeScreen },
    { label: 'Open with Alt+Space', type: 'checkbox', checked: altSpace, click: toggleAltSpace },
    { label: 'Hide from screenshots and screen sharing', type: 'checkbox', checked: hideFromCapture, click: toggleHidden },
    { label: 'Start with Windows', type: 'checkbox', checked: startsWithWindows(), click: toggleStartWithWindows },
    { label: 'Quit (Ctrl+Alt+Q)', click: () => app.quit() },
  ]);
}

/** A fullscreen app that comes to the front can cover a lesson, so this lifts it back up. */
function keepOverlayOnTop(): void {
  // The circling layer belongs above everything, and the panel above the overlay.
  if (drawWindow?.isVisible()) return;
  if (overlay?.isVisible()) overlay.moveTop();
  if (askWindow?.isVisible()) askWindow.moveTop();
}

function createTray(): Tray {
  // A plain dot, drawn here so there is no image file to ship yet.
  const size = 16;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.hypot(x - 7.5, y - 7.5) > 6.5) continue;
      pixels.set([0xd2, 0x8f, 0x3f, 0xff], (y * size + x) * 4); // BGRA
    }
  }
  const icon = new Tray(nativeImage.createFromBitmap(pixels, { width: size, height: size }));
  icon.setToolTip(`AI Assist: ${openKeys()} to ask`);
  icon.setContextMenu(trayMenu());
  return icon;
}

function registerShortcut(accelerator: string, action: () => void): boolean {
  const registered = globalShortcut.register(accelerator, action);
  if (!registered) console.error(`Could not register ${accelerator}; another app may be using it.`);
  return registered;
}

const isFrom = (event: IpcMainEvent | IpcMainInvokeEvent, window: BrowserWindow | undefined) =>
  Boolean(window) && event.sender === window!.webContents && event.senderFrame === window!.webContents.mainFrame;

function onOverlayReady(): void {
  rendererReady = true;
  if (RESTART_HOOK_ON_START) setTimeout(() => restartHook?.(), 1000);
  if (SET_START_WITH_WINDOWS) {
    setStartWithWindows(SET_START_WITH_WINDOWS === '1');
    app.quit();
  } else if (SAVE_SCREEN_TO) {
    void captureScreen().then(jpeg => writeFile(SAVE_SCREEN_TO, jpeg)).finally(() => app.quit());
  } else if (VOICE_FILE_ON_START) {
    voiceState = 'finishing';
    screenLook = lookAtScreen();
    setStatus('Transcribing…');
    void readFile(VOICE_FILE_ON_START).then(wav => finishTalking(new Uint8Array(wav)));
  } else if (LESSON_FILE_ON_START) {
    void readFile(LESSON_FILE_ON_START, 'utf8').then(text => play(validateOverlayLesson(JSON.parse(text)))).catch(error => setStatus(String(error), STATUS_MS));
  } else if (QUESTION_ON_START) {
    startLook();
    void submitQuestion(QUESTION_ON_START, LESSON_ON_START ? 'lesson' : 'quick');
  } else if (OPEN_ON_START) openPanel();
  else if (PLAY_DEMO_ON_START) play(validateOverlayLesson(demoLesson));
  else if (askShortcutTaken) setStatus('Other apps are using Alt+Space and Ctrl+Alt+A. Right-click the tray dot to ask.', STATUS_MS);
  else if (!STARTED_AT_LOGIN) setStatus(`Press ${openKeys()} to ask anything.`, WELCOME_MS);
}

function wireMessages(): void {
  ipcMain.on('overlay:ready', event => {
    if (isFrom(event, overlay)) onOverlayReady();
  });
  ipcMain.on('overlay:note-area', (event, area: Rect | null) => {
    if (isFrom(event, overlay)) setNoteArea(area);
  });
  ipcMain.on('overlay:note-held', (event, held: unknown) => {
    if (!isFrom(event, overlay)) return;
    noteHeld = held === true;
    updateNoteClicks();
  });
  ipcMain.on('overlay:note-close', event => {
    if (!isFrom(event, overlay)) return;
    log('note closed');
    stopEverything();
  });
  ipcMain.on('overlay:part-picked', (event, part: unknown) => {
    if (isFrom(event, overlay)) pickPart(part);
  });
  ipcMain.on('overlay:finished', event => {
    if (!isFrom(event, overlay)) return;
    lessonPlaying = false;
    hideOverlayIfIdle();
    log('finished; overlay idle');
  });
  ipcMain.on('overlay:report', (event, report: unknown) => {
    if (isFrom(event, overlay)) log(JSON.stringify(report));
  });
  ipcMain.on('ask:submit', (event, question: unknown) => {
    if (isFrom(event, askWindow) && typeof question === 'string') void submitQuestion(question);
  });
  ipcMain.on('ask:dismiss', event => {
    if (isFrom(event, askWindow)) dismissAsk();
  });
  const fromPanel = (channel: string, action: (value: unknown) => void) =>
    ipcMain.on(channel, (event, value: unknown) => {
      if (isFrom(event, askWindow)) action(value);
    });
  fromPanel('ask:stop', stopAnswer);
  fromPanel('ask:retry', retryQuestion);
  fromPanel('ask:expand', answer => typeof answer === 'string' && expandAnswer(answer));
  fromPanel('ask:new', () => {
    stopAnswer();
    forgetThread();
    if (!pendingLook && !pendingImage && !pendingPart) startLook();
  });
  fromPanel('ask:copy', text => typeof text === 'string' && clipboard.writeText(text));
  fromPanel('ask:drop-look', dropLook);
  fromPanel('ask:draft', draft => {
    hasDraft = draft === true;
  });
  ipcMain.on('ask:size', (event, height: unknown, large: unknown) => {
    if (isFrom(event, askWindow)) growPanel(height, large);
  });
  fromPanel('ask:stop-speech', () => speaker?.cancel());
  ipcMain.handle('ask:speech', (event, text: unknown) => (isFrom(event, askWindow) && typeof text === 'string' ? speakForPanel(text.slice(0, 400)) : null));
  ipcMain.handle('overlay:speech', (event, text: unknown) => {
    if (!isFrom(event, overlay) || typeof text !== 'string' || muted || !speaker?.installed) return null;
    return speaker.say(text.slice(0, 400));
  });
  ipcMain.on('overlay:stop-speech', event => {
    if (isFrom(event, overlay)) speaker?.cancel();
  });
  ipcMain.on('voice:listening', event => {
    if (!isFrom(event, voiceWindow) || voiceState !== 'requested') return;
    voiceState = 'listening';
    voiceStartedAt = Date.now();
    setStatus('Listening…');
    log('voice: listening');
  });
  ipcMain.on('voice:audio', (event, wav: unknown) => {
    if (!isFrom(event, voiceWindow) || !(wav instanceof ArrayBuffer) || wav.byteLength > MAX_WAV_BYTES) return;
    void finishTalking(new Uint8Array(wav));
  });
  ipcMain.on('voice:too-short', event => {
    if (isFrom(event, voiceWindow) && voiceState === 'finishing') voiceFailed('Hold Ctrl+Alt+V while you speak.');
  });
  ipcMain.on('voice:failed', (event, message: unknown) => {
    if (!isFrom(event, voiceWindow) || typeof message !== 'string' || voiceState === 'idle') return;
    voiceFailed(message === 'blocked' ? 'The microphone is blocked. Allow desktop apps in Windows microphone privacy settings.' : `Could not record: ${message.slice(0, 200)}`);
  });
  ipcMain.on('draw:started', event => {
    if (isFrom(event, drawWindow) && circleState === 'armed') circleState = 'drawing';
  });
  ipcMain.on('draw:finished', (event, bounds: Rect) => {
    if (isFrom(event, drawWindow)) void finishCircle(bounds);
  });
}

if (!SEPARATE_COPY && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Launching it again while it is running opens the question box.
  app.on('second-instance', () => openPanel());

  app.whenReady().then(async () => {
    // The hidden microphone page is the only thing allowed to ask for anything.
    const isVoiceMic = (contents: Electron.WebContents | null, permission: string) => permission === 'media' && contents === voiceWindow?.webContents;
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      const mediaTypes = (details as Electron.MediaAccessPermissionRequest).mediaTypes ?? [];
      callback(isVoiceMic(contents, permission) && mediaTypes.every(type => type === 'audio'));
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission) => permission !== 'media' || isVoiceMic(contents, permission));

    if (THEME === 'light' || THEME === 'dark') nativeTheme.themeSource = THEME;
    settingsFile = path.join(app.getPath('userData'), 'settings.json');
    const settings = loadSettings(settingsFile);
    muted = FORCE_MUTED || settings.muted;
    ({ seeScreen, altSpace } = settings);
    hideFromCapture = settings.hidden;
    panelSpot = settings.panel;
    history = new LessonHistory(path.join(app.getPath('userData'), 'lessons'));
    lastLesson = history.lessons[0]?.lesson ?? demoLesson;

    const workspace = path.join(app.getPath('userData'), 'workspace');
    await mkdir(workspace, { recursive: true });
    const callbacks: AssistantCallbacks = { onItem: receiveItem, onFinished: finishQuestion };
    assistant = PROVIDER === 'codex' ? new LessonAssistant(workspace, callbacks) : new ClaudeAssistant(workspace, callbacks);
    log(`provider ${PROVIDER}`);

    whisper = new WhisperEngine({ directory: path.join(REAL_DATA, 'whisper') });
    speaker = new Speaker({
      directory: path.join(REAL_DATA, 'voice', 'kokoro'),
      start: directory => utilityProcess.fork(path.join(__dirname, 'speaker-worker.cjs'), [directory], { serviceName: 'AI Assist voice' }),
    });
    assistant.warmUp();
    wireMessages();
    overlay = createOverlay();
    askWindow = createAskWindow();
    drawWindow = createDrawWindow();
    voiceWindow = createVoiceWindow();
    tray = createTray();
    const altSpaceWorks = !SEPARATE_COPY && applyAltSpace() && altSpace;
    askShortcutTaken = !registerShortcut(ASK_SHORTCUT, toggleAsk) && !altSpaceWorks;
    tray.setToolTip(`AI Assist: ${openKeys()} to ask`);
    tray.setContextMenu(trayMenu());
    // Letting go is only visible through the hook, so talking needs it as well.
    if (await startCircleKeys()) registerShortcut(TALK_SHORTCUT, onTalkShortcut);
    else setStatus('Circling and talking are unavailable: the keyboard hook could not start.', STATUS_MS);
    registerShortcut(REPLAY_SHORTCUT, () => play(lastLesson));
    registerShortcut(STOP_SHORTCUT, stopEverything);
    registerShortcut(MUTE_SHORTCUT, toggleMute);
    registerShortcut(SCREEN_SHORTCUT, toggleSeeScreen);
    registerShortcut(QUIT_SHORTCUT, () => app.quit());
    screen.on('display-metrics-changed', () => {
      if (overlay) overlay.setBounds(screen.getDisplayMatching(overlay.getBounds()).workArea);
    });
    setInterval(keepOverlayOnTop, KEEP_ON_TOP_MS);
    powerMonitor.on('resume', () => {
      applyCapturePolicies();
      restartHook?.();
    });
    powerMonitor.on('unlock-screen', () => restartHook?.());
    powerMonitor.on('lock-screen', () => {
      holdDetector?.reset();
      cancelCircle();
    });

    log(`hwnd ${overlay.getNativeWindowHandle().readBigUInt64LE()} pid ${process.pid}`);
    log(`tray ${JSON.stringify(tray.getBounds())}`);
    if (EXIT_AFTER_MS) setTimeout(() => app.quit(), EXIT_AFTER_MS);

    await voiceWindow.loadFile(path.join(__dirname, '../dist-overlay/voice.html'));
    await drawWindow.loadFile(path.join(__dirname, '../dist-overlay/draw.html'));
    await askWindow.loadFile(path.join(__dirname, '../dist-overlay/ask.html'));
    await overlay.loadFile(path.join(__dirname, '../dist-overlay/index.html'));
  }).catch(error => {
    console.error('Overlay startup failed:', error);
    app.quit();
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    tray?.destroy();
    assistant?.stop();
    speaker?.stop();
    stopHook?.();
  });
  // Hiding the overlay between lessons must not end the app.
  app.on('window-all-closed', () => undefined);
}
