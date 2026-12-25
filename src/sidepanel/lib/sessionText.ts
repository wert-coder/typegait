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

/** Human status line shown under the phase pill and announced politely. */
export function buildSessionStatus(input: StatusTextInput): string {
  const { phase, plan, sessionState, countdownRemainingMs, arming, stopping, sessionError } = input;
  const state = sessionState;
  const stateMessage = state?.message?.trim() ?? '';

  if (stopping && isLivePhase(phase)) {
    return 'Stopping… waiting for the page to release the field.';
  }

  if (phase === 'countdown') {
    const seconds = formatCountdown(countdownRemainingMs);
    const remainingMs = Number.isFinite(countdownRemainingMs) ? countdownRemainingMs : 0;
    const lead = 'Click the target field on the page';
    return remainingMs > 50 ? `${lead} — typing starts in ${seconds}s.` : `${lead} — starting now.`;
  }

  if (phase === 'paused') {
    // A countdown paused before any target lock reports its frozen remainder.
    if (state && typeof state.countdownRemainingMs === 'number' && Number.isFinite(state.countdownRemainingMs)) {
      const remainingMs = state.countdownRemainingMs;
      const seconds = formatCountdown(remainingMs);
      return remainingMs > 50
        ? `Paused before start — click Continue to resume the countdown (${seconds}s left).`
        : 'Paused before start — click Continue to lock the field and start.';
    }
    const total =
      state && state.planOpCount > 0 ? state.planOpCount : plan ? plan.stats.ops : 0;
    const current = state ? Math.max(0, Math.min(total, state.currentOpIndex)) : 0;
    const base = stateMessage || 'Paused — click Continue to resume typing.';
    return total > 0 ? `${base} · ${current}/${total} ops` : base;
  }

  if (phase === 'active') {
    const total =
      state && state.planOpCount > 0 ? state.planOpCount : plan ? plan.stats.ops : 0;
    const current = state ? Math.max(0, Math.min(total, state.currentOpIndex)) : 0;
    const base = stateMessage || 'Typing into the locked field.';
    return total > 0 ? `${base} · ${current}/${total} ops` : base;
  }

  if (arming) {
    return 'Checking the page and waking the page script…';
  }

  if (phase === 'completed') {
    // The page script's completion message is generic ("Done"); compose the
    // full human summary instead when it carries no details.
    if (stateMessage && stateMessage.toLowerCase() !== 'done') return stateMessage;
    const detail =
      plan && state && state.elapsedMs > 0
        ? ` — ${plan.stats.chars} chars in ${formatEta(state.elapsedMs)}`
        : plan
          ? ` — ${plan.stats.chars} chars`
          : '';
    return `Completed${detail}. Target field released.`;
  }

  if (phase === 'aborted') {
    const released = 'Target field released.';
    const reasonCode = state?.reasonCode;
    // A safety-guard abort keeps a recovery snapshot until the user explicitly
    // chooses Continue; make that option obvious instead of sounding final.
    if (state?.resumable === true && reasonCode !== 'user' && reasonCode !== 'external') {
      const detail =
        reasonCode && reasonCode !== 'error'
          ? `Stopped — ${describeReason(reasonCode)}.`
          : stateMessage
            ? `Stopped — ${stateMessage.replace(/[.\s]+$/, '').replace(/^stopped\s*[:—-]?\s*/i, '').toLowerCase()}.`
            : 'Session stopped.';
      return `${detail} Field released. Click Continue to re-check the same field and finish.`;
    }
    if (reasonCode === 'user') return `Stopped by user. ${released}`;
    if (reasonCode === 'external') {
      // applyExternalAbort() stores a ready-made message with the concrete
      // background reason (e.g. "Stopped — active tab changed. Target field released.").
      if (stateMessage && /^Stopped\s+—/i.test(stateMessage) && /released/i.test(stateMessage)) {
        return stateMessage;
      }
      return `Stopped — ${describeReason('external')}. ${released}`;
    }
    if (reasonCode && reasonCode !== 'error') {
      return `Stopped — ${describeReason(reasonCode)}. ${released}`;
    }
    if (stateMessage) {
      const clean = stateMessage.replace(/[.\s]+$/, '');
      if (/released/i.test(clean)) return stateMessage;
      if (/^stopped\b/i.test(clean)) return `${clean}. ${released}`;
      return `Stopped — ${clean.charAt(0).toLowerCase()}${clean.slice(1)}. ${released}`;
    }
    return `Stopped — ${describeReason(state?.reasonCode ?? 'user')}. ${released}`;
  }

  if (phase === 'error') {
    if (stateMessage) return stateMessage;
    if (sessionError) return sessionError;
    return `Session error — ${describeReason(state?.reasonCode ?? 'error')}.`;
  }

  // Idle
  return plan
    ? 'Plan ready. Click Start, then click the field on the page.'
    : 'Paste text above to preview a plan.';
}
