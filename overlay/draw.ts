import type { DrawBridge } from '../shared/overlay-bridge';

declare global {
  interface Window {
    draw: DrawBridge;
  }
}

const INK = 'rgba(255, 225, 0, 0.5)';
const INK_WIDTH = 14;

const canvas = document.getElementById('ink') as HTMLCanvasElement;
const pen = canvas.getContext('2d')!;
let points: { x: number; y: number }[] = [];
let drawing = false;

function fitCanvas(): void {
  const scale = window.devicePixelRatio;
  canvas.width = Math.round(window.innerWidth * scale);
  canvas.height = Math.round(window.innerHeight * scale);
  pen.setTransform(scale, 0, 0, scale, 0, 0);
}

// Redrawn whole as one path, so the ink stays even where the line crosses itself.
function render(): void {
  pen.clearRect(0, 0, window.innerWidth, window.innerHeight);
  if (points.length === 0) return;
  pen.strokeStyle = INK;
  pen.lineWidth = INK_WIDTH;
  pen.lineCap = 'round';
  pen.lineJoin = 'round';
  pen.beginPath();
  pen.moveTo(points[0].x, points[0].y);
  for (const point of points) pen.lineTo(point.x, point.y);
  pen.stroke();
}

function clear(): void {
  points = [];
  drawing = false;
  render();
}

function startStroke(event: PointerEvent): void {
  document.body.setPointerCapture(event.pointerId);
  drawing = true;
  points = [{ x: event.clientX, y: event.clientY }];
  window.draw.started();
  render();
}

const armed = () => document.body.classList.contains('armed');

window.addEventListener('pointerdown', event => {
  if (event.button === 0 && armed()) startStroke(event);
});

window.addEventListener('pointermove', event => {
  // The press itself never arrives if the window appeared under a mouse that has not moved.
  if (!drawing && armed() && event.buttons & 1) startStroke(event);
  if (!drawing) return;
  for (const sample of event.getCoalescedEvents()) points.push({ x: sample.clientX, y: sample.clientY });
  render();
});

window.addEventListener('pointerup', () => {
  if (!drawing) return;
  drawing = false;
  document.body.classList.remove('armed');
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  window.draw.finished({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y });
});

window.draw.onBegin(() => {
  fitCanvas();
  clear();
  document.body.classList.add('armed');
});

window.draw.onClear(() => {
  document.body.classList.remove('armed');
  clear();
});
