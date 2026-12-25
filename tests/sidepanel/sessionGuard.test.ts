import { describe, expect, it } from 'vitest';
import type { SessionState } from '../../src/shared/messages';
import {
  EMPTY_STATE_TRACK,
  nextStateTrack,
  shouldAcceptIncomingState,
  type AcceptedStateTrack,
} from '../../src/sidepanel/lib/sessionGuard';

function state(overrides: Partial<SessionState> = {}): SessionState {
  return {
    sessionId: 's1',
    phase: 'active',
    stateSeq: 1,
    planOpCount: 5,
    currentOpIndex: 1,
    speedFactor: 1,
    elapsedMs: 0,
    updatedAt: 1,
    ...overrides,
  };
}

function accept(
  currentPhase: Parameters<typeof shouldAcceptIncomingState>[0]['currentPhase'],
  tracked: AcceptedStateTrack,
  incoming: SessionState,
  resuming = false,
): boolean {
  return shouldAcceptIncomingState({ currentPhase, resuming, tracked, incoming });
}

describe('side panel incoming state guard', () => {
  it('accepts any state while the panel is not in a terminal phase', () => {
    const tracked = nextStateTrack(EMPTY_STATE_TRACK, state({ phase: 'active', stateSeq: 3 }));
    expect(accept('active', tracked, state({ phase: 'active', stateSeq: 4 }))).toBe(true);
    expect(accept('paused', tracked, state({ phase: 'paused', stateSeq: 4 }))).toBe(true);
    expect(accept('countdown', tracked, state({ phase: 'aborted', resumable: true, stateSeq: 4 }))).toBe(true);
  });

  it('ignores later states after a non-resumable abort or completion', () => {
    const stopped = nextStateTrack(
      EMPTY_STATE_TRACK,
      state({ phase: 'aborted', reasonCode: 'user', stateSeq: 5 }),
    );
    expect(stopped).toEqual({ sessionId: 's1', stateSeq: 5, resumable: false });
    // A late in-flight active or completed state can never resurrect it.
    expect(accept('aborted', stopped, state({ phase: 'active', stateSeq: 6 }))).toBe(false);
    expect(accept('aborted', stopped, state({ phase: 'completed', stateSeq: 7 }))).toBe(false);

    const done = nextStateTrack(EMPTY_STATE_TRACK, state({ phase: 'completed', stateSeq: 9 }));
    expect(accept('completed', done, state({ phase: 'active', stateSeq: 10 }))).toBe(false);
    expect(accept('completed', done, state({ phase: 'completed', stateSeq: 10 }))).toBe(false);

    const errored = nextStateTrack(EMPTY_STATE_TRACK, state({ phase: 'error', stateSeq: 2 }));
    expect(accept('error', errored, state({ phase: 'active', stateSeq: 3 }))).toBe(false);
  });

  it('accepts a strictly newer HUD-initiated Continue after a resumable abort', () => {
    const stopped = nextStateTrack(
      EMPTY_STATE_TRACK,
      state({ phase: 'aborted', reasonCode: 'focus-change', resumable: true, stateSeq: 5 }),
    );
    expect(stopped).toEqual({ sessionId: 's1', stateSeq: 5, resumable: true });

    // Stale in-flight states (older or equal sequence) stay ignored.
    expect(accept('aborted', stopped, state({ phase: 'active', stateSeq: 4 }))).toBe(false);
    expect(accept('aborted', stopped, state({ phase: 'active', stateSeq: 5 }))).toBe(false);

    // The page HUD's Continue re-verified the field and resumed typing.
    const resumed = state({ phase: 'active', stateSeq: 6, resumable: undefined });
    expect(accept('aborted', stopped, resumed)).toBe(true);
    const live = nextStateTrack(stopped, resumed);
    expect(live).toEqual({ sessionId: 's1', stateSeq: 6, resumable: false });

    // Subsequent progress (or an instant completion) is accepted normally.
    expect(accept('active', live, state({ phase: 'completed', stateSeq: 8 }))).toBe(true);
    expect(
      accept('aborted', stopped, state({ phase: 'completed', stateSeq: 8, resumable: undefined })),
    ).toBe(true);
  });

  it('accepts a HUD-initiated Continue refusal and clears resumability', () => {
    const stopped = nextStateTrack(
      EMPTY_STATE_TRACK,
      state({ phase: 'aborted', reasonCode: 'focus-change', resumable: true, stateSeq: 5 }),
    );
    const refused = state({ phase: 'aborted', reasonCode: 'focus-change', stateSeq: 6 });
    expect(accept('aborted', stopped, refused)).toBe(true);
    const cleared = nextStateTrack(stopped, refused);
    expect(cleared).toEqual({ sessionId: 's1', stateSeq: 6, resumable: false });
    // Recovery is gone: no later state may resurrect it.
    expect(accept('aborted', cleared, state({ phase: 'active', stateSeq: 7 }))).toBe(false);
  });

  it('ignores a different session id after a resumable abort', () => {
    const stopped = nextStateTrack(
      EMPTY_STATE_TRACK,
      state({ phase: 'aborted', resumable: true, stateSeq: 5 }),
    );
    // A different session id while terminal is not a continuation.
    expect(
      accept('aborted', stopped, state({ sessionId: 's2', phase: 'active', stateSeq: 6 })),
    ).toBe(false);
  });

  it('handles states without stateSeq: resuming flag and safe aborted clearing', () => {
    const stopped = nextStateTrack(
      EMPTY_STATE_TRACK,
      state({ phase: 'aborted', resumable: true, stateSeq: undefined }),
    );
    expect(stopped).toEqual({ sessionId: 's1', stateSeq: -1, resumable: true });
    // Panel-initiated resume (TG_RESUME) passes via the resuming flag.
    expect(accept('aborted', stopped, state({ phase: 'active', stateSeq: undefined }), true)).toBe(true);
    // HUD-initiated resume is recognized by phase when no sequence exists.
    expect(accept('aborted', stopped, state({ phase: 'active', stateSeq: undefined }))).toBe(true);
    // A duplicate resumable abort without a sequence cannot override anything.
    expect(
      accept(
        'aborted',
        stopped,
        state({ phase: 'aborted', resumable: true, stateSeq: undefined }),
      ),
    ).toBe(false);
    // Refusal without a sequence clears recovery.
    expect(
      accept(
        'aborted',
        stopped,
        state({ phase: 'aborted', resumable: undefined, stateSeq: undefined }),
      ),
    ).toBe(true);

    const live = nextStateTrack(EMPTY_STATE_TRACK, state({ phase: 'active', stateSeq: undefined }));
    expect(live).toEqual({ sessionId: 's1', stateSeq: -1, resumable: false });
  });

  it('ignores a stale resuming-path state whose sequence is not newer', () => {
    const stopped = nextStateTrack(
      EMPTY_STATE_TRACK,
      state({ phase: 'aborted', resumable: true, stateSeq: 5 }),
    );
    expect(accept('aborted', stopped, state({ phase: 'active', stateSeq: 5 }), true)).toBe(false);
    expect(accept('aborted', stopped, state({ phase: 'active', stateSeq: 6 }), true)).toBe(true);
  });

  it('nextStateTrack keeps the highest sequence and only marks aborted+resumable', () => {
    const built = nextStateTrack(EMPTY_STATE_TRACK, state({ phase: 'active', stateSeq: 4 }));
    expect(built).toEqual({ sessionId: 's1', stateSeq: 4, resumable: false });
    const lower = nextStateTrack(built, state({ phase: 'active', stateSeq: 2 }));
    expect(lower.stateSeq).toBe(4);
    const resumable = nextStateTrack(built, state({ phase: 'aborted', resumable: true, stateSeq: 6 }));
    expect(resumable).toEqual({ sessionId: 's1', stateSeq: 6, resumable: true });
    const completed = nextStateTrack(resumable, state({ phase: 'completed', stateSeq: 7 }));
    expect(completed).toEqual({ sessionId: 's1', stateSeq: 7, resumable: false });
  });
});
