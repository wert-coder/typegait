/**
 * Abortable, pausable, speed-trimmable sequential timing primitive.
 *
 * Time model: an unpinned wait stores time in "plan milliseconds".
 * Real time = plan time / speedFactor. Pinned waits are tracked in real time
 * and never scaled by speed.
 *
 * Deadlines are absolute on a rolling timeline: each wait is due at the end
 * of the previous wait plus its own duration, not at "now" when the wait is
 * requested. If the timer wakes late (browser timer clamp or busy main
 * thread), the following waits whose deadlines already passed resolve without
 * waiting for another timer, so due operations run in that wake and the long
 * run average stays close to the configured pace. Pause/Continue and speed
 * changes re-anchor the timeline at the current instant so they never release
 * a burst of overdue operations.
 */

export const MIN_SPEED_FACTOR = 0.5;
export const MAX_SPEED_FACTOR = 2.0;

export type WaitResult = 'completed' | 'aborted';

export interface WaitOptions {
  /** Pinned waits keep their exact real duration and ignore speed changes. */
  pinned?: boolean;
}

/** Timer source; lets content scripts route deadlines through the worker. */
export interface SchedulerTimers {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const NATIVE_TIMERS: SchedulerTimers = {
  setTimeout(callback, delayMs) {
    return setTimeout(callback, delayMs);
  },
  clearTimeout(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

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
  /** Absolute real timestamp when this wait's deadline elapses. */
  dueAt: number;
  resolve: (result: WaitResult) => void;
}

export class TimingScheduler {
  private factor = 1;
  private paused = false;
  private aborted = false;
  private entry: WaitEntry | null = null;
  private timer: unknown = null;
  /** Absolute real deadline of the timeline cursor; null when re-anchored. */
  private timelineDue: number | null = null;

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly timers: SchedulerTimers = NATIVE_TIMERS,
  ) {}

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
    if (entry.running) return Math.max(0, entry.dueAt - this.now());
    return Math.max(0, this.toRealMs(entry.remainingMs, entry.pinned));
  }

  /**
   * Update the speed factor. Affects future waits and the un-elapsed portion of
   * the current unpinned wait. Pinned waits are untouched. A speed change
   * re-anchors the timeline at the current instant so it never releases a
   * burst of overdue waits. Returns the applied factor.
   */
  setSpeed(factor: number): number {
    if (typeof factor !== 'number' || !Number.isFinite(factor)) return this.factor;
    const next = clampSpeedFactor(factor);
    if (next === this.factor) return this.factor;
    const now = this.now();
    const entry = this.entry;
    if (entry && entry.running) {
      // Consume elapsed time at the OLD factor before switching.
      const remainingReal = Math.max(0, entry.dueAt - now);
      if (!entry.pinned) {
        const remainingPlan = remainingReal * this.factor;
        this.factor = next;
        entry.remainingMs = remainingPlan;
        this.scheduleDue(entry, now + this.toRealMs(remainingPlan, false));
        return this.factor;
      }
      // Pinned wait: keep its exact deadline; only future waits change.
      this.factor = next;
      return this.factor;
    }
    this.factor = next;
    // Paused or between waits: next wait starts from the current instant.
    this.timelineDue = null;
    return this.factor;
  }

  /** Freeze the current wait (or prevent the next wait from elapsing). */
  pause(): void {
    if (this.aborted || this.paused) return;
    this.paused = true;
    const entry = this.entry;
    if (entry && entry.running) {
      const remainingReal = Math.max(0, entry.dueAt - this.now());
      entry.remainingMs = entry.pinned ? remainingReal : remainingReal * this.factor;
      entry.running = false;
      this.clearTimer();
    }
    // Continue will re-anchor from that instant; a pause never accumulates
    // overdue work to release as a burst.
    this.timelineDue = null;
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
        dueAt: 0,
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
    this.timelineDue = null;
    if (entry) {
      entry.running = false;
      entry.resolve('aborted');
    }
  }

  private toRealMs(planMs: number, pinned: boolean): number {
    if (pinned) return planMs;
    return planMs / this.factor;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private arm(entry: WaitEntry): void {
    const now = this.now();
    const start = this.timelineDue === null ? now : this.timelineDue;
    const dueAt = start + this.toRealMs(entry.remainingMs, entry.pinned);
    this.scheduleDue(entry, dueAt);
  }

  private scheduleDue(entry: WaitEntry, dueAt: number): void {
    this.clearTimer();
    entry.dueAt = dueAt;
    entry.running = true;
    this.timelineDue = dueAt;
    const now = this.now();
    if (dueAt <= now) {
      // Deadline already passed (catch-up wake or zero delay): complete now.
      this.finish(entry);
      return;
    }
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      if (this.aborted || this.entry !== entry || !entry.running) return;
      this.finish(entry);
    }, dueAt - now);
  }

  private finish(entry: WaitEntry): void {
    entry.running = false;
    entry.remainingMs = 0;
    if (this.entry === entry) this.entry = null;
    entry.resolve('completed');
  }
}
