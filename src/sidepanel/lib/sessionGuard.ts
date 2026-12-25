import type { SessionState } from '../../shared/messages';
import type { UiPhase } from './sessionText';

export interface AcceptedStateTrack {
  sessionId: string | null;
  stateSeq: number;
  resumable: boolean;
}

export const EMPTY_STATE_TRACK: AcceptedStateTrack = {
  sessionId: null,
  stateSeq: -1,
  resumable: false,
};

function isTerminalUiPhase(phase: UiPhase): boolean {
  return phase === 'completed' || phase === 'aborted' || phase === 'error';
}

function finiteSeq(state: SessionState): number | null {
  return typeof state.stateSeq === 'number' && Number.isFinite(state.stateSeq) ? state.stateSeq : null;
}

/**
 * Decides whether an incoming TG_STATE may replace the current panel state.
 *
 * Normally a terminal phase (completed/aborted/error) is final and later
 * states for that session are ignored. The one exception is an explicit
 * Continue after a resumable safety-guard abort: the user can click the
 * in-page HUD's Continue directly (the page re-verifies and resumes, or
 * refuses and clears recovery), so the panel must accept those strictly newer
 * states. `stateSeq` ordering keeps older in-flight states from resurrecting
 * a finished or stopped session.
 */
export function shouldAcceptIncomingState(input: {
  currentPhase: UiPhase;
  resuming: boolean;
  tracked: AcceptedStateTrack;
  incoming: SessionState;
}): boolean {
  const { currentPhase, resuming, tracked, incoming } = input;
  if (!isTerminalUiPhase(currentPhase)) return true;

  const seq = finiteSeq(incoming);
  const sameSession = tracked.sessionId === incoming.sessionId;
  const staleSeq = seq !== null && sameSession && seq <= tracked.stateSeq;
  if (staleSeq) return false;

  // Panel-initiated Continue (TG_RESUME) awaiting its first state.
  if (resuming && currentPhase === 'aborted') return true;

  // HUD-initiated Continue or its refusal after a resumable abort.
  if (currentPhase === 'aborted' && tracked.resumable) {
    // Require sequence ordering when the page reports it; states without a
    // sequence only pass when they clearly differ from the abort snapshot.
    if (seq === null) {
      return incoming.phase === 'active' || incoming.phase === 'completed' || incoming.phase === 'error' ||
        (incoming.phase === 'aborted' && incoming.resumable !== true);
    }
    return sameSession && seq > tracked.stateSeq;
  }
  return false;
}

/** Advances the sequence/resumable bookkeeping after accepting a state. */
export function nextStateTrack(
  tracked: AcceptedStateTrack,
  incoming: SessionState,
): AcceptedStateTrack {
  const seq = finiteSeq(incoming);
  return {
    sessionId: incoming.sessionId,
    stateSeq: seq !== null && seq > tracked.stateSeq ? seq : tracked.stateSeq,
    resumable: incoming.phase === 'aborted' && incoming.resumable === true,
  };
}
