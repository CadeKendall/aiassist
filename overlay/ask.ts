import katex from 'katex';
import 'katex/dist/katex.min.css';
import type { AnswerBlock, StreamItem } from '../shared/lesson-stream';
import type { AskBridge, AskLook } from '../shared/overlay-bridge';
import { sentences } from '../shared/speech';
import { playClip } from './clip';
import { setGlyph } from './glyphs';
import type { Picture } from './picture';

declare global {
  interface Window {
    ask: AskBridge;
  }
}

const SLOW_MS = 8000;
const COPIED_MS = 1500;
const NOTICE_MS = 6000;

const bridge = window.ask;
const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const bar = element('bar');
const scroller = element('scroller');
const thread = element('thread');
const earlier = element<HTMLDetailsElement>('earlier');
const earlierList = element('earlier-list');
const asked = element('asked');
const answer = element('answer');
const waiting = element('waiting');
const waitingText = element('waiting-text');
const pictureBox = element('picture');
const problem = element('problem');
const actions = element('actions');
const listenButton = element('listen');
const expandButton = element('expand');
const notice = element('notice');
const preview = element('preview');
const form = element<HTMLFormElement>('form');
const look = element('look');
const input = element<HTMLInputElement>('question');
const send = element('send');

setGlyph(element('new'), 'plus');
setGlyph(element('close'), 'close');
setGlyph(element('copy'), 'copy');
setGlyph(element('look-drop'), 'close');
setGlyph(listenButton, 'listen');
setGlyph(send, 'send');

let allowEmpty = false;
/** The question on screen. Pieces of any other are ignored. */
let current = 0;
let answering = false;
let blocks: AnswerBlock[] = [];
let slowTimer = 0;
let noticeTimer = 0;
let picture: Picture | undefined;
let pictureWork: Promise<void> = Promise.resolve();
let speaking = 0;
/** The picture is enlarged, which widens the whole panel. */
let large = false;
let stopClip: (() => void) | undefined;

// The window is exactly as tall as what is in it, up to a limit the main process sets.
function reportHeight(): void {
  let height = form.offsetHeight;
  for (const part of [bar, notice, preview]) height += part.offsetHeight;
  if (!scroller.hidden) height += thread.offsetHeight;
  // Rounding on a scaled display can lose a pixel, which would bring up a scrollbar.
  bridge.size(Math.ceil(height) + 2, large);
}
const sizes = new ResizeObserver(reportHeight);
for (const part of [thread, form, bar, notice, preview]) sizes.observe(part);

function setAnswering(on: boolean): void {
  answering = on;
  clearTimeout(slowTimer);
  waiting.hidden = !on || blocks.length > 0;
  waitingText.textContent = 'Thinking…';
  setGlyph(send, on ? 'stop' : 'send');
  send.setAttribute('aria-label', on ? 'Stop' : 'Send');
  send.title = on ? 'Stop' : 'Send (Enter)';
  if (on) slowTimer = window.setTimeout(() => (waitingText.textContent = 'Still working on it…'), SLOW_MS);
}

/** Backticks mark code. Everything else is plain text, and never markup. */
function writeText(target: HTMLElement, text: string): void {
  text.split('`').forEach((piece, index) => {
    if (!piece) return;
    if (index % 2) target.appendChild(document.createElement('code')).textContent = piece;
    else target.append(piece);
  });
}

function copyTo(button: HTMLElement, text: string): void {
  bridge.copy(text);
  setGlyph(button, 'check');
  setTimeout(() => setGlyph(button, 'copy'), COPIED_MS);
}

function draw(block: AnswerBlock, first: boolean): HTMLElement {
  const box = document.createElement(block.type === 'text' || block.type === 'read' ? 'p' : 'div');
  if (block.type === 'text') {
    box.className = first ? 'text lead' : 'text';
    writeText(box, block.text);
  } else if (block.type === 'read') {
    box.className = 'read';
    box.textContent = `Read from your screen: ${block.text}`;
  } else if (block.type === 'formula') {
    box.className = 'block formula';
    katex.render(block.text, box, { displayMode: true, throwOnError: false, trust: false });
  } else {
    box.className = 'block';
    box.appendChild(document.createElement('pre')).textContent = block.text;
    const copy = box.appendChild(document.createElement('button'));
    copy.type = 'button';
    copy.className = 'icon';
    copy.title = 'Copy this';
    copy.setAttribute('aria-label', 'Copy this code');
    setGlyph(copy, 'copy');
    copy.addEventListener('click', () => copyTo(copy, block.text));
  }
  return box;
}

function addBlock(block: AnswerBlock): void {
  waiting.hidden = true;
  answer.appendChild(draw(block, blocks.length === 0));
  blocks.push(block);
}

function drawPicture(work: (picture: Picture) => void): void {
  const question = current;
  pictureWork = pictureWork.then(async () => {
    if (!picture) {
      const { Picture } = await import('./picture');
      picture = new Picture();
    }
    if (question !== current) return;
    pictureBox.hidden = false;
    work(picture);
  }).catch(error => console.error(error));
}

function enlarge(on: boolean): void {
  large = on;
  pictureBox.classList.toggle('large', on);
  const label = on ? 'Shrink the picture' : 'Enlarge the picture';
  pictureBox.setAttribute('aria-label', label);
  pictureBox.title = on ? 'Click to shrink' : 'Click to enlarge';
  reportHeight();
}

function clearPicture(): void {
  enlarge(false);
  pictureBox.hidden = true;
  pictureWork = pictureWork.then(() => picture?.clear());
}

/** Folds the finished exchange into one line above the new question. */
function fold(): void {
  if (!blocks.length) return;
  const old = document.createElement('details');
  old.className = 'old';
  old.appendChild(document.createElement('summary')).textContent = asked.textContent;
  old.append(...answer.childNodes);
  earlierList.appendChild(old);
  const count = earlierList.children.length;
  element('earlier-count').textContent = count === 1 ? '1 earlier question' : `${count} earlier questions`;
  earlier.hidden = false;
  earlier.open = false;
}

function clearThread(): void {
  current = 0;
  blocks = [];
  stopListening();
  clearPicture();
  setAnswering(false);
  earlierList.replaceChildren();
  earlier.hidden = true;
  answer.replaceChildren();
  bar.hidden = true;
  scroller.hidden = true;
}

function startQuestion(id: number, question: string): void {
  stopListening();
  fold();
  current = id;
  blocks = [];
  answer.replaceChildren();
  clearPicture();
  problem.hidden = true;
  actions.hidden = true;
  notice.hidden = true;
  asked.textContent = question;
  bar.hidden = false;
  scroller.hidden = false;
  setAnswering(true);
  setExpanding(false);
  input.placeholder = 'Ask a follow-up';
  allowEmpty = false;
  requestAnimationFrame(() => asked.scrollIntoView({ block: 'start' }));
}

function receive(item: StreamItem): void {
  if (item.kind === 'answer') addBlock(item.block);
  // Written as a lesson by mistake: the words are still the answer.
  if (item.kind === 'line') addBlock({ type: 'text', text: item.line.say });
  if (item.kind === 'part') drawPicture(to => to.addPart(item.part));
  if (item.kind === 'figure') drawPicture(to => to.addFigure(item.figure));
  if (item.kind === 'reveal' || item.kind === 'line') {
    const steps = item.kind === 'line' ? item.line.steps : item.steps;
    if (steps.length) drawPicture(to => to.apply(steps));
  }
}

function setExpanding(on: boolean): void {
  element('expand-text').textContent = on ? 'Building lesson…' : 'Full lesson';
  expandButton.setAttribute('aria-busy', String(on));
}

function showLook(value: AskLook | null): void {
  look.hidden = !value;
  if (!value) {
    preview.hidden = true;
    element('look-open').setAttribute('aria-expanded', 'false');
    return;
  }
  for (const id of ['look-image', 'preview-image']) element<HTMLImageElement>(id).src = value.url;
  element('look-label').textContent = value.label;
  element('look-open').title = 'This picture goes with your question. Click to see it larger.';
  element('look-drop').title = `Don't send this picture`;
  element('look-drop').setAttribute('aria-label', `Don't send this picture`);
}

function showNotice(text: string): void {
  clearTimeout(noticeTimer);
  notice.textContent = text;
  notice.hidden = !text;
  if (text) noticeTimer = window.setTimeout(() => (notice.hidden = true), NOTICE_MS);
}

function stopListening(): void {
  speaking += 1;
  stopClip?.();
  stopClip = undefined;
  speechSynthesis.cancel();
  listenButton.classList.remove('on');
  setGlyph(listenButton, 'listen');
  listenButton.setAttribute('aria-label', 'Listen');
  bridge.stopSpeech();
}

async function listen(): Promise<void> {
  if (listenButton.classList.contains('on')) return stopListening();
  const mine = ++speaking;
  listenButton.classList.add('on');
  setGlyph(listenButton, 'stop');
  listenButton.setAttribute('aria-label', 'Stop listening');
  const parts = sentences(blocks.filter(block => block.type === 'text').map(block => block.text).join(' '));
  // The next sentence is made while this one plays.
  let next = parts.length ? bridge.speech(parts[0]) : undefined;
  for (let i = 0; i < parts.length && next; i++) {
    const clip = await next;
    if (mine !== speaking) return;
    if (!clip) {
      const rest = new SpeechSynthesisUtterance(parts.slice(i).join(' '));
      await new Promise(resolve => {
        rest.onend = rest.onerror = resolve;
        speechSynthesis.speak(rest);
      });
      break;
    }
    showNotice('');
    next = i + 1 < parts.length ? bridge.speech(parts[i + 1]) : undefined;
    const playing = playClip(clip);
    stopClip = playing.stop;
    await playing.done;
    if (mine !== speaking) return;
  }
  if (mine === speaking) stopListening();
}

const answerText = () => blocks.filter(block => block.type !== 'read').map(block => (block.type === 'text' ? block.text.replaceAll('`', '') : block.text)).join('\n');

form.addEventListener('submit', event => {
  event.preventDefault();
  const question = input.value.trim();
  if (!question && !allowEmpty) {
    if (answering) bridge.stop();
    return;
  }
  input.value = '';
  bridge.draft(false);
  bridge.submit(question);
});
send.addEventListener('click', event => {
  if (!answering) return;
  event.preventDefault();
  bridge.stop();
});
input.addEventListener('input', () => bridge.draft(input.value.trim() !== ''));
element('close').addEventListener('click', () => bridge.dismiss());
element('new').addEventListener('click', () => {
  clearThread();
  input.placeholder = 'Ask anything';
  bridge.newThread();
  input.focus();
});
element('copy').addEventListener('click', () => copyTo(element('copy'), answerText()));
listenButton.addEventListener('click', () => void listen());
expandButton.addEventListener('click', () => {
  if (expandButton.getAttribute('aria-busy') === 'true') return;
  stopListening();
  setExpanding(true);
  bridge.expand(answerText());
});
pictureBox.addEventListener('click', () => enlarge(!large));
pictureBox.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  enlarge(!large);
});
element('retry').addEventListener('click', () => bridge.retry());
element('look-drop').addEventListener('click', () => {
  bridge.dropLook();
  input.focus();
});
element('look-open').addEventListener('click', () => {
  preview.hidden = !preview.hidden;
  element('look-open').setAttribute('aria-expanded', String(!preview.hidden));
  input.focus();
});
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') bridge.dismiss();
});
const showFocus = () => document.body.classList.toggle('unfocused', !document.hasFocus());
window.addEventListener('focus', showFocus);
window.addEventListener('blur', showFocus);

bridge.onOpen(options => {
  if (options.fresh) clearThread();
  allowEmpty = options.allowEmpty;
  input.placeholder = options.placeholder ?? (current ? 'Ask a follow-up' : 'Ask anything');
  showFocus();
  reportHeight();
  if (!options.quiet) {
    input.focus();
    input.select();
  }
});
bridge.onClosed(stopListening);
bridge.onLook(showLook);
bridge.onQuestion(startQuestion);
bridge.onItem((id, item) => {
  if (id === current) receive(item);
});
bridge.onDone((id, result) => {
  if (id !== current) return;
  if (result.outcome === 'text') addBlock({ type: 'text', text: result.text.slice(0, 2000) });
  setAnswering(false);
  waiting.hidden = true;
  if (result.outcome === 'error' || (result.outcome === 'cancelled' && !blocks.length)) {
    element('problem-text').textContent = result.outcome === 'error' ? result.message.slice(0, 400) : 'Stopped.';
    problem.hidden = false;
  }
  actions.hidden = !blocks.length;
});
bridge.onExpanding(setExpanding);
bridge.onNotice(showNotice);
reportHeight();
