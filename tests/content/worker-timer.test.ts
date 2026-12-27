// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TICKER_ARM,
  TICKER_CLEAR,
  TICKER_PORT_NAME,
  TICKER_TICK,
} from '../../src/shared/ticker';
import { WORKER_TIMER_FALLBACK_SLACK_MS, WorkerTimers } from '../../src/content/worker-timer';

function createFakePort() {
  const messageListeners: Array<(message: unknown) => void> = [];
  const disconnectListeners: Array<() => void> = [];
  const postMessage = vi.fn();
  const port = {
    name: TICKER_PORT_NAME,
    postMessage,
    onMessage: { addListener: vi.fn((fn: (message: unknown) => void) => messageListeners.push(fn)) },
    onDisconnect: { addListener: vi.fn((fn: () => void) => disconnectListeners.push(fn)) },
  };
  return {
    port,
    postMessage,
    tick: (id: unknown) => {
      for (const fn of messageListeners) fn({ type: TICKER_TICK, id });
    },
    disconnect: () => {
      for (const fn of [...disconnectListeners]) fn();
    },
  };
}

function installPorts() {
  const ports: ReturnType<typeof createFakePort>[] = [];
  const connect = vi.fn(() => {
    const fake = createFakePort();
    ports.push(fake);
    return fake.port;
  });
  vi.stubGlobal('chrome', { runtime: { connect } });
  return { connect, ports };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('WorkerTimers', () => {
  it('arms absolute deadlines on the worker and fires on its tick', async () => {
    const { connect, ports } = installPorts();
    const timers = new WorkerTimers();
    const callback = vi.fn();

    const id = timers.setTimeout(callback, 40);
    expect(connect).toHaveBeenCalledWith({ name: TICKER_PORT_NAME });
    expect(connect).toHaveBeenCalledTimes(1);
    const fake = ports[0]!;
    expect(fake.postMessage).toHaveBeenCalledWith({ type: TICKER_ARM, id, dueAt: Date.now() + 40 });

    await vi.advanceTimersByTimeAsync(39);
    expect(callback).not.toHaveBeenCalled();

    fake.tick(id);
    expect(callback).toHaveBeenCalledTimes(1);
    // Duplicate or stale ticks are ignored, and the local fallback is gone.
    fake.tick(id);
    fake.tick('not-a-number');
    await vi.advanceTimersByTimeAsync(WORKER_TIMER_FALLBACK_SLACK_MS + 100);
    expect(callback).toHaveBeenCalledTimes(1);

    // A second timer reuses the same port.
    timers.setTimeout(() => {}, 10);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('falls back to a local timeout when the worker tick never arrives', async () => {
    const { ports } = installPorts();
    const timers = new WorkerTimers();
    const callback = vi.fn();

    timers.setTimeout(callback, 40);
    await vi.advanceTimersByTimeAsync(40 + WORKER_TIMER_FALLBACK_SLACK_MS - 1);
    expect(callback).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(ports[0]!.postMessage).toHaveBeenCalledTimes(1);
  });

  it('uses plain local timeouts without slack when no port can be opened', async () => {
    vi.stubGlobal('chrome', undefined);
    const timers = new WorkerTimers();
    const first = vi.fn();
    timers.setTimeout(first, 25);
    await vi.advanceTimersByTimeAsync(24);
    expect(first).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(first).toHaveBeenCalledTimes(1);

    // connect() throwing is treated the same way.
    vi.stubGlobal('chrome', {
      runtime: {
        connect: vi.fn(() => {
          throw new Error('Extension context invalidated.');
        }),
      },
    });
    const second = vi.fn();
    const other = new WorkerTimers();
    other.setTimeout(second, 25);
    await vi.advanceTimersByTimeAsync(25);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('cancels armed timers and tells the worker', async () => {
    const { ports } = installPorts();
    const timers = new WorkerTimers();
    const callback = vi.fn();

    const id = timers.setTimeout(callback, 30);
    const fake = ports[0]!;
    timers.clearTimeout(id);
    expect(fake.postMessage).toHaveBeenLastCalledWith({ type: TICKER_CLEAR, id });

    fake.tick(id);
    await vi.advanceTimersByTimeAsync(500);
    expect(callback).not.toHaveBeenCalled();
    // Unknown handles are ignored.
    timers.clearTimeout(id);
    timers.clearTimeout(undefined);
  });

  it('re-arms pending timers locally when the worker port disconnects', async () => {
    const { connect, ports } = installPorts();
    const timers = new WorkerTimers();
    const callback = vi.fn();

    timers.setTimeout(callback, 100);
    await vi.advanceTimersByTimeAsync(40);
    ports[0]!.disconnect();
    expect(callback).not.toHaveBeenCalled();
    // Remaining 60ms on the absolute deadline, without worker slack.
    await vi.advanceTimersByTimeAsync(59);
    expect(callback).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(callback).toHaveBeenCalledTimes(1);

    // New timers reconnect on a fresh port; the stale port is ignored.
    const next = vi.fn();
    timers.setTimeout(next, 15);
    expect(connect).toHaveBeenCalledTimes(2);
    ports[0]!.tick(1);
    ports[1]!.tick(2);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('fires timers independently by id and ignores ticks from a replaced port', async () => {
    const { ports } = installPorts();
    const timers = new WorkerTimers();
    const first = vi.fn();
    const second = vi.fn();
    const third = vi.fn();

    const idOne = timers.setTimeout(first, 20);
    const idTwo = timers.setTimeout(second, 25);
    expect(idTwo).not.toBe(idOne);

    ports[0]!.tick(idTwo);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    ports[0]!.disconnect();
    const idThree = timers.setTimeout(third, 20);
    expect(ports).toHaveLength(2);
    // The old port still delivers a tick for the first timer, but it was
    // re-armed locally on disconnect and the replaced port is ignored.
    ports[0]!.tick(idOne);
    expect(first).not.toHaveBeenCalled();
    // The fresh port delivers the third timer's tick.
    ports[1]!.tick(idThree);
    expect(third).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20);
    expect(first).toHaveBeenCalledTimes(1);
    expect(third).toHaveBeenCalledTimes(1);
  });
});
