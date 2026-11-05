import type { AskBridge } from '../shared/overlay-bridge';

declare global {
  interface Window {
    ask: AskBridge;
  }
}

const form = document.getElementById('form') as HTMLFormElement;
const input = document.getElementById('question') as HTMLInputElement;
let allowEmpty = false;

form.addEventListener('submit', event => {
  event.preventDefault();
  const question = input.value.trim();
  if (!question && !allowEmpty) return;
  input.value = '';
  window.ask.submit(question);
});

window.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  input.value = '';
  window.ask.dismiss();
});

window.ask.onOpen(options => {
  allowEmpty = options.allowEmpty;
  input.placeholder = options.placeholder;
  input.focus();
  input.select();
});
