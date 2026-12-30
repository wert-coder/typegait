import type { Plan } from '../core/types';

export type SessionPhase =
  | 'picking'
  | 'countdown'
  | 'active'
  | 'paused'
  | 'completed'
  | 'aborted'
  | 'error';

export type AbortReasonCode =
  | 'user'
  | 'lock-lost'
  | 'focus-change'
  | 'target-gone'
  | 'target-readonly'
  | 'selection-moved'
  | 'navigation'
  | 'visibility-hidden'
  | 'input-detected'
  | 'unsupported-target'
  | 'verification-failed'
  | 'tab-or-window-changed'
  | 'timeout'
  | 'error'
  | 'external';

export interface SessionMetrics {
  mistakesCorrected: number;
  backspaces: number;
  typedOps: number;
}

export interface SessionState {
  sessionId: string;
  phase: SessionPhase;
  planOpCount: number;
  /** Index of the next op to execute (equals planOpCount once finished). */
  currentOpIndex: number;
  countdownRemainingMs?: number;
  targetLabel?: string;
  lockLevel?: 'exact-field';
  speedFactor: number;
  elapsedMs: number;
  message?: string;
  reasonCode?: AbortReasonCode;
  metrics?: SessionMetrics;
  updatedAt: number;
  /** True after a safety-guard abort that can be explicitly continued safely. */
  resumable?: boolean;
  /** True while physical keys are blocked for the locked field. */
  keyboardLocked?: boolean;
  /**
   * Monotonic per-controller revision for emitted states of this session.
   * Lets the panel distinguish a newer HUD-initiated Continue transition from
   * stale in-flight states after a terminal phase.
   */
  stateSeq?: number;
}

export interface ResumeMessage {
  type: 'TG_RESUME';
}

export interface StateMessage {
  type: 'TG_STATE';
  state: SessionState;
}

export interface ArmMessage {
  type: 'TG_ARM';
  plan: Plan;
  countdownMs: number;
  sessionId: string;
}

/**
 * Enter the in-page field picker. The content script highlights valid fields
 * on hover, explains invalid ones, selects on click, and enters the countdown
 * only after a valid pick. Esc cancels and returns to idle.
 */
export interface PickMessage {
  type: 'TG_PICK';
  plan: Plan;
  countdownMs: number;
  sessionId: string;
  /** Resolved side-panel theme so the in-page overlays match it. */
  theme?: 'light' | 'dark';
}

/** Cancels an active in-page field picker (side-panel Cancel button). */
export interface CancelPickMessage {
  type: 'TG_CANCEL_PICK';
}

/** Broadcast when the user presses Esc in the picker; no session started. */
export interface PickCancelledMessage {
  type: 'TG_PICK_CANCELLED';
  sessionId: string;
}

export interface TogglePauseMessage {
  type: 'TG_TOGGLE_PAUSE';
}

export interface AbortMessage {
  type: 'TG_ABORT';
  reason?: string;
  external?: boolean;
}

export interface SetSpeedMessage {
  type: 'TG_SET_SPEED';
  factor: number;
}

export interface DismissHudMessage {
  type: 'TG_DISMISS_HUD';
}

export interface PingMessage {
  type: 'TG_PING';
}

/**
 * Ask a content script or the background worker for the current session state
 * of a tab. Content scripts answer with their authoritative in-page state;
 * the background answers from its in-memory cache (ids and latest state only).
 */
export interface GetStateMessage {
  type: 'TG_GET_STATE';
  tabId?: number;
}

export interface GetStateResponse {
  ok: true;
  state: SessionState | null;
}

export interface BackgroundGetStateResponse {
  ok: true;
  session: ActiveSessionRecord | null;
  state: SessionState | null;
}

export interface ExternalAbortBroadcast {
  type: 'TG_EXTERNAL_ABORT';
  tabId: number;
  sessionId?: string;
  reason: string;
}

export type SidepanelToContentMessage =
  | ArmMessage
  | PickMessage
  | CancelPickMessage
  | TogglePauseMessage
  | ResumeMessage
  | AbortMessage
  | SetSpeedMessage
  | DismissHudMessage
  | PingMessage
  | GetStateMessage;

export type BackgroundToContentMessage =
  | TogglePauseMessage
  | AbortMessage;

export type ExtensionBroadcastMessage = StateMessage | ExternalAbortBroadcast | PickCancelledMessage;

export interface PingResponse {
  ok: true;
  ready: true;
  phase: SessionPhase | 'idle';
}

export const SESSION_STORAGE_KEY = 'typegait.activeSession';

/**
 * Ids-only record of one live session. Persisted as a JSON array of these
 * under SESSION_STORAGE_KEY in chrome.storage.session (never any text).
 */
export interface ActiveSessionRecord {
  tabId: number;
  windowId: number;
  sessionId: string;
}
