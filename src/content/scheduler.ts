/**
 * Abortable, pausable, speed-trimmable sequential timing primitive.
 *
 * Time model: an unpinned wait stores `remainingBaseMs` in "plan time".
 * Real time = base time / speedFactor. While running, elapsed real time is
 * converted back to base time using the factor that was active. Changing the
 * factor therefore only affects the remaining portion of the current wait,
 * and pinned waits (op.pinned === true) are tracked in real time and never
 * scaled.
 */

export const MIN_SPEED_FACTOR = 0.5;
export const MAX_SPEED_FACTOR = 2.0;

export type WaitResult = 'completed' | 'aborted';

export interface WaitOptions {
  /** Pinned waits keep their exact real duration and ignore speed changes. */
  pinned?: boolean;
}

export function clampSpeedFactor(factor: number): number {
  if (typeof factor !== 'number' || !Number.isFinite(factor)) return 1;
  if (factor < MIN_SPEED_FACTOR) return MIN_SPEED_FACTOR;
  if (factor > MAX_SPEED_FACTOR) return MAX_SPEED_FACTOR;
  return factor;
}

interface WaitEntry {
  /** Remaining plan time for unpinned waits, remaining real time for pinned waits. */
  remainingMs: number;
  pinned: boolean;
  running: boolean;
  startedAt: number;
  resolve: (result: WaitResult) => void;
}

export class TimingScheduler {
  private factor = 1;
  private paused = false;
  private aborted = false;
  private entry: WaitEntry | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly now: () => number = () => Date.now()) {}

  get speedFactor(): number {
    return this.factor;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get isAborted(): boolean {
    return this.aborted;
  }

  get isWaiting(): boolean {
    return this.entry !== null;
  }

  /** Remaining real milliseconds of the current wait (0 when idle). */
  remainingRealMs(): number {
    const entry = this.entry;
    if (!entry) return 0;
    const remaining = entry.running ? this.remainingAfterElapsed(entry) : entry.remainingMs;
    return Math.max(0, this.toRealMs(remaining, entry.pinned));
  }

  /**
   * Update the speed factor. Affects future waits and the un-elapsed portion of
   * the current unpinned wait. Pinned waits are untouched. Returns applied factor.
   */
  setSpeed(factor: number): number {
    if (typeof factor !== 'number' || !Number.isFinite(factor)) return this.factor;
    const next = clampSpeedFactor(factor);
    const entry = this.entry;
    if (entry && entry.running) {
      // Consume elapsed time at the OLD factor before switching.
      entry.remainingMs = this.remainingAfterElapsed(entry);
      entry.startedAt = this.now();
    }
    this.factor = next;
    if (entry && entry.running) {
      this.arm(entry);
    }
    return this.factor;
  }

  /** Freeze the current wait (or prevent the next wait from elapsing). */
  pause(): void {
    if (this.aborted || this.paused) return;
    this.paused = true;
    const entry = this.entry;
    if (entry && entry.running) {
      entry.remainingMs = this.remainingAfterElapsed(entry);
      entry.running = false;
      this.clearTimer();
    }
  }

  /** Resume a frozen wait. */
  resume(): void {
    if (this.aborted || !this.paused) return;
    this.paused = false;
    const entry = this.entry;
    if (entry && !entry.running) {
      this.arm(entry);
    }
  }

  /**
   * Wait `ms` of plan time (or exact real time when pinned) before resolving.
   * Resolves 'completed' when the wait elapses, or 'aborted' immediately on abort().
   */
  wait(ms: number, options: WaitOptions = {}): Promise<WaitResult> {
    if (this.aborted) return Promise.resolve('aborted');
    const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
    const pinned = options.pinned === true;
    return new Promise<WaitResult>((resolve) => {
      const entry: WaitEntry = {
        remainingMs: safeMs,
        pinned,
        running: false,
        startedAt: 0,
        resolve,
      };
      this.entry = entry;
      if (!this.paused) {
        this.arm(entry);
      }
    });
  }

  /** Abort immediately: the pending wait resolves 'aborted' and the scheduler is inert. */
  abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    this.paused = false;
    this.clearTimer();
    const entry = this.entry;
    this.entry = null;
    if (entry) {
      entry.running = false;
      entry.resolve('aborted');
    }
  }

  private toRealMs(planMs: number, pinned: boolean): number {
    if (pinned) return planMs;
    return planMs / this.factor;
  }

  private remainingAfterElapsed(entry: WaitEntry): number {
    const elapsedReal = Math.max(0, this.now() - entry.startedAt);
    if (entry.pinned) return Math.max(0, entry.remainingMs - elapsedReal);
    return Math.max(0, entry.remainingMs - elapsedReal * this.factor);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private arm(entry: WaitEntry): void {
    this.clearTimer();
    entry.running = true;
    entry.startedAt = this.now();
    const realMs = Math.max(0, this.toRealMs(entry.remainingMs, entry.pinned));
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.aborted || this.entry !== entry || !entry.running) return;
      // Consume any remaining plan time at completion; timer firing means elapsed.
      entry.remainingMs = 0;
      entry.running = false;
      this.entry = null;
      entry.resolve('completed');
    }, realMs);
  }
}
