const SILENCE_MS = 8000;
const RESTART_GAP_MS = 30_000;
/** Windows reports idle time in whole seconds, so this means "within about the last second". */
const RECENTLY_ACTIVE_SECONDS = 1;

/**
 * Windows can drop a keyboard hook without saying so, and then circling and talking stop
 * working. Windows' own idle timer is a second witness: if it says you are using the
 * computer while the hook has heard nothing for a while, the hook is reinstalled. It also
 * goes quiet while an elevated window is in front, so restarts are spaced out.
 */
export class HookWatchdog {
  private lastEvent: number;
  private lastRestart = -Infinity;

  constructor(
    private readonly restart: () => void,
    private readonly now: () => number = Date.now,
  ) {
    this.lastEvent = now();
  }

  noteEvent(): void {
    this.lastEvent = this.now();
  }

  /** Returns true if it restarted the hook. */
  check(idleSeconds: number): boolean {
    const now = this.now();
    if (idleSeconds > RECENTLY_ACTIVE_SECONDS) return false;
    if (now - this.lastEvent < SILENCE_MS || now - this.lastRestart < RESTART_GAP_MS) return false;
    this.lastRestart = now;
    this.restart();
    return true;
  }
}
