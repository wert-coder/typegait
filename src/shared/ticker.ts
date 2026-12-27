/**
 * Port protocol for worker-backed content timers.
 *
 * A content script opens a port named TICKER_PORT_NAME and asks the background
 * worker to reply with a tick at each absolute deadline. The worker is not a
 * hidden tab, so its timers are not clamped to ~1 second while the typed tab
 * is in the background.
 */

export const TICKER_PORT_NAME = 'typegait-ticker';
export const TICKER_ARM = 'TG_TICKER_ARM';
export const TICKER_CLEAR = 'TG_TICKER_CLEAR';
export const TICKER_TICK = 'TG_TICKER_TICK';

export interface TickerArmMessage {
  type: typeof TICKER_ARM;
  /** Monotonic per-content-script timer id. */
  id: number;
  /** Absolute wall-clock deadline (Date.now() milliseconds). */
  dueAt: number;
}

export interface TickerClearMessage {
  type: typeof TICKER_CLEAR;
  id: number;
}

export interface TickerTickMessage {
  type: typeof TICKER_TICK;
  id: number;
}

export type TickerMessage = TickerArmMessage | TickerClearMessage | TickerTickMessage;
