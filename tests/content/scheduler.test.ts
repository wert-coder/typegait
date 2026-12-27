// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SPEED_FACTOR,
  MIN_SPEED_FACTOR,
  TimingScheduler,
  clampSpeedFactor,
} from '../../src/content/scheduler';

describe('clampSpeedFactor', () => {
  it('clamps to the allowed 0.5..2.0 range and ignores non-finite values', () => {
    expect(clampSpeedFactor(1)).toBe(1);
    expect(clampSpeedFactor(0.2)).toBe(MIN_SPEED_FACTOR);
    expect(clampSpeedFactor(0.5)).toBe(0.5);
    expect(clampSpeedFactor(2)).toBe(2);
    expect(clampSpeedFactor(9)).toBe(MAX_SPEED_FACTOR);
    expect(clampSpeedFactor(Number.NaN)).toBe(1);
    expect(clampSpeedFactor(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe('TimingScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('completes a wait after its delay and resolves sequentially', async () => {
    const scheduler = new TimingScheduler();
    const order: string[] = [];
    const first = scheduler.wait(300).then((r) => {
      order.push(`first:${r}`);
      return r;
    });
    await vi.advanceTimersByTimeAsync(299);
    expect(order).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await first).toBe('completed');
    expect(order).toEqual(['first:completed']);

    const second = scheduler.wait(120).then((r) => {
      order.push(`second:${r}`);
      return r;
    });
    await vi.advanceTimersByTimeAsync(119);
    expect(order).toEqual(['first:completed']);
    await vi.advanceTimersByTimeAsync(1);
    expect(await second).toBe('completed');
    expect(order).toEqual(['first:completed', 'second:completed']);
  });

  it('pause freezes the remaining wait and resume continues it', async () => {
    const scheduler = new TimingScheduler();
    let result: string | null = null;
    void scheduler.wait(1000).then((r) => {
      result = r;
    });
    await vi.advanceTimersByTimeAsync(400);
    scheduler.pause();
    expect(scheduler.isPaused).toBe(true);
    expect(scheduler.remainingRealMs()).toBeCloseTo(600, 5);

    // A long pause must not consume any of the remaining 600ms.
    await vi.advanceTimersByTimeAsync(5000);
    expect(result).toBeNull();
    expect(scheduler.remainingRealMs()).toBeCloseTo(600, 5);

    scheduler.resume();
    expect(scheduler.isPaused).toBe(false);
    await vi.advanceTimersByTimeAsync(599);
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe('completed');
  });

  it('pause/resume starting while already paused delays the start of the next wait', async () => {
    const scheduler = new TimingScheduler();
    scheduler.pause();
    let done = false;
    void scheduler.wait(250).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(false);
    scheduler.resume();
    await vi.advanceTimersByTimeAsync(249);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('abort resolves the pending wait immediately and makes the scheduler inert', async () => {
    const scheduler = new TimingScheduler();
    let result: string | null = null;
    const pending = scheduler.wait(1000).then((r) => {
      result = r;
      return r;
    });
    await vi.advanceTimersByTimeAsync(100);
    scheduler.abort();
    expect(await pending).toBe('aborted');
    expect(result).toBe('aborted');
    expect(scheduler.isAborted).toBe(true);
    // Subsequent waits resolve aborted without scheduling timers.
    expect(await scheduler.wait(500)).toBe('aborted');
    await vi.advanceTimersByTimeAsync(2000);
    expect(result).toBe('aborted');
  });

  it('abort resolves a paused wait immediately', async () => {
    const scheduler = new TimingScheduler();
    let result: string | null = null;
    const pending = scheduler.wait(1000).then((r) => {
      result = r;
      return r;
    });
    await vi.advanceTimersByTimeAsync(200);
    scheduler.pause();
    scheduler.abort();
    expect(await pending).toBe('aborted');
    expect(result).toBe('aborted');
  });

  it('speed factor scales future unpinned waits and clamps out-of-range values', async () => {
    const scheduler = new TimingScheduler();
    expect(scheduler.setSpeed(3)).toBe(2);
    expect(scheduler.setSpeed(0.1)).toBe(0.5);
    expect(scheduler.setSpeed(Number.NaN)).toBe(0.5); // ignored, keeps current
    expect(scheduler.setSpeed(2)).toBe(2);
    let done = false;
    void scheduler.wait(400).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(199);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('speed change applies only to the remaining portion of the current unpinned wait', async () => {
    const scheduler = new TimingScheduler();
    let done = false;
    void scheduler.wait(1000).then(() => {
      done = true;
    });
    // 400ms elapsed at 1x -> 600ms of plan time left, which is 300ms real at 2x.
    await vi.advanceTimersByTimeAsync(400);
    expect(scheduler.setSpeed(2)).toBe(2);
    expect(scheduler.remainingRealMs()).toBeCloseTo(300, 5);
    await vi.advanceTimersByTimeAsync(299);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    // Total real time was 400 + 300 = 700ms instead of 500ms or 1000ms.
  });

  it('slowing down mid-wait stretches only the remaining portion', async () => {
    const scheduler = new TimingScheduler();
    let done = false;
    void scheduler.wait(1000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(500); // 500 plan ms left
    scheduler.setSpeed(0.5); // 500 plan ms now takes 1000 real ms
    expect(scheduler.remainingRealMs()).toBeCloseTo(1000, 5);
    await vi.advanceTimersByTimeAsync(999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('speed changes while paused affect the frozen remainder on resume', async () => {
    const scheduler = new TimingScheduler();
    let done = false;
    void scheduler.wait(1000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(200); // 800 plan ms left
    scheduler.pause();
    scheduler.setSpeed(2); // 800 plan ms -> 400 real ms
    await vi.advanceTimersByTimeAsync(3000);
    expect(done).toBe(false);
    expect(scheduler.remainingRealMs()).toBeCloseTo(400, 5);
    scheduler.resume();
    await vi.advanceTimersByTimeAsync(399);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('pinned waits keep their exact real duration regardless of speed changes', async () => {
    const scheduler = new TimingScheduler();
    scheduler.setSpeed(2);
    let pinnedDone = false;
    void scheduler.wait(300, { pinned: true }).then(() => {
      pinnedDone = true;
    });
    await vi.advanceTimersByTimeAsync(100);
    // Changing speed mid-pinned-wait must not alter it.
    scheduler.setSpeed(0.5);
    expect(scheduler.remainingRealMs()).toBeCloseTo(200, 5);
    await vi.advanceTimersByTimeAsync(199);
    expect(pinnedDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(pinnedDone).toBe(true);
  });

  it('applies the new factor to subsequent waits after a pinned pause', async () => {
    const scheduler = new TimingScheduler();
    scheduler.setSpeed(2);
    let pinnedDone = false;
    void scheduler.wait(100, { pinned: true }).then(() => {
      pinnedDone = true;
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(pinnedDone).toBe(true);
    let nextDone = false;
    void scheduler.wait(300).then(() => {
      nextDone = true;
    });
    await vi.advanceTimersByTimeAsync(149);
    expect(nextDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(nextDone).toBe(true);
  });

  it('handles fractional real durations produced by 1.5x with exact plan delays', async () => {
    const scheduler = new TimingScheduler();
    scheduler.setSpeed(1.5);
    let done = false;
    void scheduler.wait(150).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(99);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it('abort during pause then resume is a no-op and never completes', async () => {
    const scheduler = new TimingScheduler();
    let result: string | null = null;
    const pending = scheduler.wait(500).then((r) => {
      result = r;
      return r;
    });
    scheduler.pause();
    scheduler.abort();
    expect(await pending).toBe('aborted');
    scheduler.resume();
    await vi.advanceTimersByTimeAsync(5000);
    expect(result).toBe('aborted');
  });

  it('keeps absolute deadlines across a late wake and resolves overdue waits without extra timers', async () => {
    let now = 0;
    const scheduler = new TimingScheduler(() => now);

    const first = scheduler.wait(100);
    // The wake arrives 250ms late relative to the first deadline.
    now = 350;
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toBe('completed');

    // Deadlines 200 and 300 are already due at now=350: no timer needed.
    expect(await scheduler.wait(100)).toBe('completed');
    expect(await scheduler.wait(100)).toBe('completed');

    // Deadline 400 is still in the future: waits the remaining 50ms only.
    let fourthDone = false;
    void scheduler.wait(100).then(() => {
      fourthDone = true;
    });
    await Promise.resolve();
    expect(fourthDone).toBe(false);
    await vi.advanceTimersByTimeAsync(49);
    expect(fourthDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(fourthDone).toBe(true);
  });

  it('pause and resume re-anchor the timeline without releasing overdue waits', async () => {
    let now = 0;
    const scheduler = new TimingScheduler(() => now);
    const first = scheduler.wait(100);

    // Pause arrives after the deadline while a throttled timer is still pending.
    now = 500;
    scheduler.pause();
    expect(scheduler.remainingRealMs()).toBe(0);
    now = 5000;
    scheduler.resume();
    expect(await first).toBe('completed');

    // The next wait runs its full delay from the resume instant, not in a burst.
    let nextDone = false;
    void scheduler.wait(100).then(() => {
      nextDone = true;
    });
    await Promise.resolve();
    expect(nextDone).toBe(false);
    await vi.advanceTimersByTimeAsync(99);
    expect(nextDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(nextDone).toBe(true);
  });

  it('speed changes re-anchor the timeline without releasing overdue waits', async () => {
    let now = 0;
    const scheduler = new TimingScheduler(() => now);
    const first = scheduler.wait(100);
    now = 500;
    // The current wait was overdue: it completes, but no backlog accumulates.
    expect(scheduler.setSpeed(2)).toBe(2);
    expect(await first).toBe('completed');

    let nextDone = false;
    void scheduler.wait(100).then(() => {
      nextDone = true;
    });
    await Promise.resolve();
    expect(nextDone).toBe(false);
    await vi.advanceTimersByTimeAsync(49);
    expect(nextDone).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(nextDone).toBe(true);
  });
});

describe('TimingScheduler timer source', () => {
  it('routes deadlines through injected timers and clears them on abort', async () => {
    let now = 1000;
    let nextHandle = 1;
    const scheduled = new Map<number, { fn: () => void; ms: number }>();
    const setTimer = vi.fn((fn: () => void, ms: number) => {
      const handle = nextHandle++;
      scheduled.set(handle, { fn, ms });
      return handle;
    });
    const clearTimer = vi.fn((handle: unknown) => {
      scheduled.delete(handle as number);
    });
    const scheduler = new TimingScheduler(() => now, { setTimeout: setTimer, clearTimeout: clearTimer });

    const first = scheduler.wait(30);
    expect(setTimer).toHaveBeenCalledTimes(1);
    expect(scheduled.size).toBe(1);
    const [handle, entry] = [...scheduled.entries()][0]!;
    expect(entry.ms).toBe(30);
    expect(handle).toBe(1);
    now += 30;
    scheduled.delete(handle);
    entry.fn();
    expect(await first).toBe('completed');
    expect(scheduled.size).toBe(0);

    const second = scheduler.wait(500);
    expect(scheduled.size).toBe(1);
    const [abortHandle] = [...scheduled.keys()];
    scheduler.abort();
    expect(clearTimer).toHaveBeenCalledWith(abortHandle);
    expect(await second).toBe('aborted');

    // Timers requested after abort resolve immediately without scheduling.
    const callsBefore = setTimer.mock.calls.length;
    expect(await scheduler.wait(10)).toBe('aborted');
    expect(setTimer.mock.calls.length).toBe(callsBefore);
  });
});
