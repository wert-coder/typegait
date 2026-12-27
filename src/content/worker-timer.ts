import {
  TICKER_ARM,
  TICKER_CLEAR,
  TICKER_PORT_NAME,
  TICKER_TICK,
  type TickerTickMessage,
} from '../shared/ticker';

/**
 * Deadline timers for hidden tabs.
 *
 * Hidden tabs clamp setTimeout to roughly once per second, which stalls paced
 * typing as soon as the user switches to another tab. The background worker
 * is not throttled, so timers are armed there over a long-lived port and it
 * posts a tick when the deadline arrives.
 *
 * Every worker-armed timer also gets a local setTimeout fallback. If the port
 * is unavailable, disconnects, or the worker misses the deadline, the timer
 * still fires locally (browser-throttled while hidden, never stalled).
 */

/** Extra local delay before the fallback competes with a live worker tick. */
export const WORKER_TIMER_FALLBACK_SLACK_MS = 100;

interface PendingTimer {
  callback: () => void;
  dueAt: number;
  fallback: ReturnType<typeof setTimeout> | null;
}

export class WorkerTimers {
  private port: chrome.runtime.Port | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingTimer>();

  setTimeout(callback: () => void, delayMs: number): number {
    const ms = Number.isFinite(delayMs) && delayMs > 0 ? delayMs : 0;
    const id = this.nextId++;
    const entry: PendingTimer = { callback, dueAt: Date.now() + ms, fallback: null };
    this.pending.set(id, entry);

    const port = this.ensurePort();
    let armedOnPort = false;
    if (port) {
      try {
        port.postMessage({ type: TICKER_ARM, id, dueAt: entry.dueAt });
        armedOnPort = true;
      } catch {
        if (this.port === port) this.port = null;
      }
    }
    this.armFallback(id, entry, armedOnPort ? WORKER_TIMER_FALLBACK_SLACK_MS : 0);
    return id;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle !== 'number') return;
    const entry = this.pending.get(handle);
    if (!entry) return;
    this.pending.delete(handle);
    if (entry.fallback !== null) clearTimeout(entry.fallback);
    const port = this.port;
    if (!port) return;
    try {
      port.postMessage({ type: TICKER_CLEAR, id: handle });
    } catch {
      if (this.port === port) this.port = null;
    }
  }

  private armFallback(id: number, entry: PendingTimer, slackMs: number): void {
    if (entry.fallback !== null) clearTimeout(entry.fallback);
    const delay = Math.max(0, entry.dueAt - Date.now()) + slackMs;
    entry.fallback = setTimeout(() => {
      this.fire(id);
    }, delay);
  }

  private fire(id: number): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    if (entry.fallback !== null) {
      clearTimeout(entry.fallback);
      entry.fallback = null;
    }
    entry.callback();
  }

  private ensurePort(): chrome.runtime.Port | null {
    if (this.port) return this.port;
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.connect !== 'function') {
        return null;
      }
      const port = chrome.runtime.connect({ name: TICKER_PORT_NAME });
      if (!port || !port.onMessage || !port.onDisconnect) return null;
      port.onMessage.addListener((message: unknown) => this.handleMessage(port, message));
      port.onDisconnect.addListener(() => this.handleDisconnect(port));
      this.port = port;
      return port;
    } catch {
      return null;
    }
  }

  private handleMessage(port: chrome.runtime.Port, message: unknown): void {
    if (this.port !== port) return;
    if (!message || typeof message !== 'object') return;
    const record = message as Partial<TickerTickMessage>;
    if (record.type !== TICKER_TICK || typeof record.id !== 'number') return;
    this.fire(record.id);
  }

  private handleDisconnect(port: chrome.runtime.Port): void {
    if (this.port !== port) return;
    this.port = null;
    // Timers already armed on the dead port fall back to local timeouts
    // without worker slack so the session never stalls.
    for (const [id, entry] of this.pending) this.armFallback(id, entry, 0);
  }
}
