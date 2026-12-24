import type { AbortReasonCode, SessionMetrics } from '../shared/messages';

/** A generic, non-sensitive edit state tracked and verified by field adapters. */
export interface FieldState {
  /** Current field value (input/textarea) or textContent (contenteditable). */
  value: string;
  /** Collapsed caret position in UTF-16 code units from the start of value. */
  caret: number;
}

/** Result of a failed guard or lock check. */
export interface GuardFailure {
  reasonCode: AbortReasonCode;
  message: string;
}

export type EditResult =
  | { ok: true; state: FieldState }
  | { ok: false; reasonCode: 'verification-failed'; message: string };

export interface RunMetrics extends SessionMetrics {}
