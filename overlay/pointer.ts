export interface ScreenPoint {
  x: number;
  y: number;
}

const STIFFNESS = 70;
// Exactly enough damping to arrive without bouncing past the target.
const DAMPING = 2 * Math.sqrt(STIFFNESS);
const MAX_STEP_SECONDS = 0.05;
const PING_CLASS = 'ping';

/** The drawn arrow that shows what is being talked about. It never moves the real mouse. */
export class Pointer {
  private targetId?: string;
  private position: ScreenPoint = { x: 0, y: 0 };
  private velocity: ScreenPoint = { x: 0, y: 0 };
  private last = 0;

  constructor(
    private readonly element: HTMLElement,
    private readonly locate: (id: string) => ScreenPoint | undefined,
  ) {}

  aim(id: string): void {
    const point = this.locate(id);
    if (!point) return;
    if (!this.element.classList.contains('visible')) {
      // Enters from just below what it is about to point at, rather than flying across.
      this.position = { x: point.x + 40, y: point.y + 60 };
      this.velocity = { x: 0, y: 0 };
      this.element.classList.add('visible');
    }
    this.targetId = id;
    this.element.classList.remove(PING_CLASS);
    // Reading the width makes the browser notice the removal, so the ring can replay.
    void this.element.offsetWidth;
    this.element.classList.add(PING_CLASS);
  }

  hide(): void {
    this.targetId = undefined;
    this.last = 0;
    this.element.classList.remove('visible', PING_CLASS);
  }

  frame(now: number): void {
    const dt = this.last ? Math.min((now - this.last) / 1000, MAX_STEP_SECONDS) : 0;
    this.last = now;
    if (!this.targetId) return;
    // Looked up every frame, so it stays on a part that is moving.
    const target = this.locate(this.targetId);
    if (!target) return;
    this.velocity.x += ((target.x - this.position.x) * STIFFNESS - this.velocity.x * DAMPING) * dt;
    this.velocity.y += ((target.y - this.position.y) * STIFFNESS - this.velocity.y * DAMPING) * dt;
    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    this.element.style.transform = `translate(${this.position.x.toFixed(1)}px, ${this.position.y.toFixed(1)}px)`;
  }
}
