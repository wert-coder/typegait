import type { Plan } from '../../core/types';
import type { SessionPhase, SessionState } from '../../shared/messages';
import { formatCountdown, formatEta } from './format';
import { isLivePhase } from './chrome';
import { describeReason } from './plan';

export type UiPhase = 'idle' | SessionPhase;

export interface StatusTextInput {
  phase: UiPhase;
  plan: Plan | null;
  sessionState: SessionState | null;
  countdownRemainingMs: number;
  arming: boolean;
  stopping: boolean;
  sessionError: string | null;
}

export interface ProgressInfo {
  current: number;
  total: number;
  percent: number;
}

/** Progress derived from content-script state, with plan.stats.ops as fallback. */
export function computeProgress(
  phase: UiPhase,
  plan: Plan | null,
  sessionState: SessionState | null,
): ProgressInfo {
  const total =
    sessionState && sessionState.planOpCount > 0
      ? sessionState.planOpCount
      : plan
        ? plan.stats.ops
        : 0;
  if (phase === 'completed') return { current: total, total, percent: 100 };
  const rawCurrent = sessionState ? sessionState.currentOpIndex : 0;
  const current = Math.max(0, Math.min(total, Number.isFinite(rawCurrent) ? rawCurrent : 0));
  const percent = total > 0 ? Math.max(0, Math.min(100, Math.round((current / total) * 100))) : 0;
  return { current, total, percent };
}

/** Remaining plan delay from the current op, scaled by the live speed factor. */
export function estimateRemainingMs(plan: Plan | null, sessionState: SessionState | null): number {
  if (!plan) return 0;
  if (!sessionState) return Math.max(0, plan.stats.totalDelayMs);
  const total = plan.ops.length;
  const start = Math.max(0, Math.min(total, Math.trunc(sessionState.currentOpIndex) || 0));
  let remaining = 0;
  for (let i = start; i < total; i += 1) {
    const delay = plan.ops[i]?.delayMs;
    if (typeof delay === 'number' && Number.isFinite(delay) && delay > 0) remaining += delay;
  }
  const rawFactor = sessionState.speedFactor;
  const factor =
    typeof rawFactor === 'number' && Number.isFinite(rawFactor) && rawFactor > 0
      ? Math.max(0.5, Math.min(2, rawFactor))
      : 1;
  return remaining / factor;
}

/** Time-left copy shown by the running view for countdown, active and paused. */
export function runningTimeLeftText(
  phase: 'countdown' | 'active' | 'paused',
  plan: Plan | null,
  sessionState: SessionState | null,
  countdownRemainingMs: number,
): string {
  const stateCountdown =
    sessionState && typeof sessionState.countdownRemainingMs === 'number'
      ? sessionState.countdownRemainingMs
      : null;
  if (phase === 'countdown') {
    return `Starting in ${formatCountdown(Math.max(0, countdownRemainingMs))}s`;
  }
  if (phase === 'paused' && stateCountdown !== null) {
    return `${formatCountdown(Math.max(0, stateCountdown))}s left`;
  }
  return `${formatEta(estimateRemainingMs(plan, sessionState))} left`;
}

/** Plain-language stop/error reason for the stopped view. */
export function describeStoppedReason(
  phase: 'aborted' | 'error',
  sessionState: SessionState | null,
  sessionError: string | null,
): string {
  const stateMessage = sessionState?.message?.trim() ?? '';
  const customError = sessionError?.trim() ?? '';
  if (phase === 'error') {
    if (stateMessage) return stateMessage;
    if (customError) return customError;
    return `Typegait couldn't finish because ${describeReason(sessionState?.reasonCode ?? 'error')}.`;
  }
  const reasonCode = sessionState?.reasonCode;
  if (reasonCode === 'user') {
    return 'You stopped typing. The field was released.';
  }
  if (stateMessage) {
    const stripped = stateMessage.replace(/^Stopped\s*[—:-]\s*/i, '').trim();
    if (stripped) return capitalizeFirst(stripped);
  }
  if (customError) return customError;
  return `Typing stopped because ${describeReason(reasonCode ?? 'user')}.`;
}

/** Summary sentence for the completed view. */
export function buildCompletedSummary(plan: Plan | null, sessionState: SessionState | null): string {
  const chars = plan ? plan.stats.chars : 0;
  const elapsedMs = sessionState && Number.isFinite(sessionState.elapsedMs) ? sessionState.elapsedMs : 0;
  if (chars > 0 && elapsedMs > 0) {
    return `Typed ${chars} ${chars === 1 ? 'character' : 'characters'} in ${formatEta(elapsedMs)}. The field was released.`;
  }
  if (chars > 0) {
    return `Typed ${chars} ${chars === 1 ? 'character' : 'characters'}. The field was released.`;
  }
  const message = sessionState?.message?.trim();
  if (message && message.toLowerCase() !== 'done') return message;
  return 'All done. The field was released.';
}

function capitalizeFirst(text: string): string {
  return text.length > 0 ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/**
 * Compact status line (used by tests and as a fallback):
 * picking, countdown, live progress and terminal views.
 */
export function buildSessionStatus(input: StatusTextInput): string {
  const { phase, plan, sessionState, countdownRemainingMs, arming, stopping, sessionError } = input;
  const state = sessionState;
  const stateMessage = state?.message?.trim() ?? '';

  if (stopping && isLivePhase(phase)) {
    return 'Stopping… waiting for the page to release the field.';
  }

  if (phase === 'picking') {
    return 'Pick a field on the page. Esc cancels.';
  }

  if (phase === 'countdown') {
    const seconds = formatCountdown(countdownRemainingMs);
    return `Starting in ${seconds}s.`;
  }

  if (phase === 'paused') {
    if (state && typeof state.countdownRemainingMs === 'number' && Number.isFinite(state.countdownRemainingMs)) {
      return `Paused — ${formatCountdown(state.countdownRemainingMs)}s left before typing starts.`;
    }
    const total = state && state.planOpCount > 0 ? state.planOpCount : plan ? plan.stats.ops : 0;
    const current = state ? Math.max(0, Math.min(total, state.currentOpIndex)) : 0;
    const base = stateMessage || 'Paused — click Continue to resume typing.';
    return total > 0 ? `${base} · ${current}/${total} ops` : base;
  }

  if (phase === 'active') {
    const total = state && state.planOpCount > 0 ? state.planOpCount : plan ? plan.stats.ops : 0;
    const current = state ? Math.max(0, Math.min(total, state.currentOpIndex)) : 0;
    const base = stateMessage || 'Typing into the locked field.';
    return total > 0 ? `${base} · ${current}/${total} ops` : base;
  }

  if (arming) {
    return 'Opening the field picker on the page…';
  }

  if (phase === 'completed') {
    return buildCompletedSummary(plan, state);
  }

  if (phase === 'aborted') {
    return describeStoppedReason('aborted', state, sessionError);
  }

  if (phase === 'error') {
    return describeStoppedReason('error', state, sessionError);
  }

  return plan ? 'Ready to pick a field.' : 'Add text to begin.';
}
