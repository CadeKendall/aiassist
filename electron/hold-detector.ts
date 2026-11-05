export type HoldKey = 'ctrl' | 'alt' | 'other';

export interface HoldCallbacks {
  /** Both keys have been held, with nothing else pressed. */
  onHold(): void;
  /** The hold is over: a key was released, or another key was pressed. */
  onRelease(): void;
}

/**
 * Turns raw key events into "held Ctrl+Alt". The short delay and the other-key check
 * keep ordinary shortcuts such as Ctrl+Alt+A from counting as a hold.
 */
export class HoldDetector {
  private ctrl = false;
  private alt = false;
  private holding = false;
  /** Another key joined in, so this press is a shortcut until both keys are released. */
  private spoiled = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly callbacks: HoldCallbacks,
    private readonly holdMs = 200,
  ) {}

  keyDown(key: HoldKey): void {
    if (key === 'other') {
      if (this.ctrl || this.alt) this.spoiled = true;
      this.endHold();
      return;
    }
    // Key repeat sends these again while held; only the first press counts.
    if (this[key]) return;
    this[key] = true;
    if (this.ctrl && this.alt && !this.spoiled) {
      this.timer = setTimeout(() => {
        this.holding = true;
        this.callbacks.onHold();
      }, this.holdMs);
    }
  }

  keyUp(key: HoldKey): void {
    if (key === 'other') return;
    this[key] = false;
    this.endHold();
    if (!this.ctrl && !this.alt) this.spoiled = false;
  }

  /** Forgets everything, for when key-up events may have been missed, as at the lock screen. */
  reset(): void {
    this.ctrl = false;
    this.alt = false;
    this.spoiled = false;
    this.endHold();
  }

  private endHold(): void {
    clearTimeout(this.timer);
    if (!this.holding) return;
    this.holding = false;
    this.callbacks.onRelease();
  }
}
