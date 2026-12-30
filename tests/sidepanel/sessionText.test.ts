import { describe, expect, it } from 'vitest';
import type { Plan } from '../../src/core/types';
import type { SessionState } from '../../src/shared/messages';
import {
  buildCompletedSummary,
  buildSessionStatus,
  computeProgress,
  describeStoppedReason,
  estimateRemainingMs,
  runningTimeLeftText,
} from '../../src/sidepanel/lib/sessionText';

function state(overrides: Partial<SessionState> = {}): SessionState {
  return {
    sessionId: 'session-1',
    phase: 'active',
    planOpCount: 12,
    currentOpIndex: 3,
    speedFactor: 1,
    elapsedMs: 500,
    updatedAt: 1,
    ...overrides,
  };
}

function planWithDelays(delays: number[]): Plan {
  return {
    stats: {
      chars: 40,
      words: 7,
      lines: 1,
      ops: delays.length,
      totalDelayMs: delays.reduce((sum, delay) => sum + delay, 0),
      etaMs: delays.reduce((sum, delay) => sum + delay, 0),
      wallWpm: 60,
      activeWpm: 62,
      feasible: true,
    },
    ops: delays.map((delayMs, index) => ({
      kind: 'char',
      char: 'a',
      index,
      delayMs,
    })),
  } as unknown as Plan;
}

const base = {
  plan: null,
  sessionState: null,
  countdownRemainingMs: 0,
  arming: false,
  stopping: false,
  sessionError: null,
} as const;

describe('running view time-left copy', () => {
  it('shows the countdown, paused countdown, and remaining estimate', () => {
    expect(runningTimeLeftText('countdown', null, null, 2_400)).toBe('Starting in 2.4s');
    expect(
      runningTimeLeftText('paused', null, state({ phase: 'paused', countdownRemainingMs: 1_700 }), 0),
    ).toBe('1.7s left');

    const plan = planWithDelays([1000, 2000, 3000, 4000]);
    expect(runningTimeLeftText('active', plan, null, 0)).toBe('0:10 left');
    expect(runningTimeLeftText('active', plan, state({ currentOpIndex: 2 }), 0)).toBe('0:07 left');
    // Live speed factor rescales the remaining delay.
    expect(runningTimeLeftText('active', plan, state({ currentOpIndex: 2, speedFactor: 2 }), 0)).toBe(
      '0:04 left',
    );
    expect(runningTimeLeftText('paused', plan, state({ phase: 'paused', currentOpIndex: 1 }), 0)).toBe(
      '0:09 left',
    );
  });

  it('clamps invalid indexes and factors', () => {
    const plan = planWithDelays([1000, 2000]);
    expect(estimateRemainingMs(plan, state({ currentOpIndex: 99 }))).toBe(0);
    expect(estimateRemainingMs(plan, state({ currentOpIndex: -4 }))).toBe(3000);
    expect(estimateRemainingMs(plan, state({ currentOpIndex: 0, speedFactor: 0 }))).toBe(3000);
    expect(estimateRemainingMs(plan, state({ currentOpIndex: 0, speedFactor: 10 }))).toBe(1500);
    expect(estimateRemainingMs(null, state())).toBe(0);
  });
});

describe('stopped reason copy', () => {
  it('uses plain language for a user stop', () => {
    expect(
      describeStoppedReason(
        'aborted',
        state({ phase: 'aborted', reasonCode: 'user', message: 'Stopped by user.' }),
        null,
      ),
    ).toBe('You stopped typing. The field was released.');
  });

  it('surfaces the content message without the terse "Stopped —" prefix', () => {
    expect(
      describeStoppedReason(
        'aborted',
        state({
          phase: 'aborted',
          reasonCode: 'focus-change',
          message: 'Stopped — Focus moved away from the locked field. Target field released.',
          resumable: true,
        }),
        null,
      ),
    ).toBe('Focus moved away from the locked field. Target field released.');
  });

  it('falls back to the reason code when no message is present', () => {
    const reason = describeStoppedReason('aborted', state({ phase: 'aborted', reasonCode: 'focus-change' }), null);
    expect(reason).toContain('focus moved away');
    expect(reason).not.toContain('undefined');
  });

  it('prefers the custom session error or content message for error views', () => {
    expect(
      describeStoppedReason(
        'error',
        state({
          phase: 'error',
          reasonCode: 'unsupported-target',
          message: 'Password fields are not supported. Typegait never types into password fields.',
        }),
        'Tab error',
      ),
    ).toBe('Password fields are not supported. Typegait never types into password fields.');
    expect(describeStoppedReason('error', null, 'The page script stopped responding.')).toBe(
      'The page script stopped responding.',
    );
    expect(describeStoppedReason('error', state({ phase: 'error', reasonCode: 'unsupported-target' }), null)).toContain(
      'not supported',
    );
  });
});

describe('completed summary', () => {
  it('reports characters, elapsed time and that the field was released', () => {
    const plan = planWithDelays([1000]);
    expect(buildCompletedSummary(plan, state({ phase: 'completed', elapsedMs: 12_400 }))).toBe(
      'Typed 40 characters in 0:12. The field was released.',
    );
    expect(buildCompletedSummary(null, state({ phase: 'completed', elapsedMs: 0 }))).toBe(
      'All done. The field was released.',
    );
    expect(buildCompletedSummary(null, null)).toBe('All done. The field was released.');
  });
});

describe('side panel session status copy', () => {
  it('names the picker phase and cancel key', () => {
    expect(buildSessionStatus({ ...base, phase: 'picking' })).toBe('Pick a field on the page. Esc cancels.');
  });

  it('describes a paused countdown and paused active typing', () => {
    const countdown = buildSessionStatus({
      ...base,
      phase: 'paused',
      sessionState: state({
        phase: 'paused',
        countdownRemainingMs: 1_700,
        message: 'Paused before start',
      }),
    });
    expect(countdown).toContain('Paused');
    expect(countdown).toContain('1.7s left before typing starts');
    expect(countdown).not.toContain('field stays locked');

    const active = buildSessionStatus({
      ...base,
      phase: 'paused',
      sessionState: state({
        phase: 'paused',
        targetLabel: 'input[type=text]',
        currentOpIndex: 4,
      }),
    });
    expect(active).toBe('Paused — click Continue to resume typing. · 4/12 ops');
  });

  it('reports countdown remaining time and idle readiness', () => {
    expect(buildSessionStatus({ ...base, phase: 'countdown', countdownRemainingMs: 2_400 })).toBe(
      'Starting in 2.4s.',
    );
    expect(buildSessionStatus({ ...base, phase: 'idle' })).toBe('Add text to begin.');
    expect(buildSessionStatus({ ...base, phase: 'idle', plan: {} as never })).toBe(
      'Ready to pick a field.',
    );
  });

  it('reports stopping state only for live phases', () => {
    expect(buildSessionStatus({ ...base, phase: 'active', stopping: true })).toContain('Stopping');
    expect(buildSessionStatus({ ...base, phase: 'picking', stopping: false })).not.toContain('Stopping');
  });

  it('delegates aborted and completed phases to the shared copy', () => {
    const aborted = buildSessionStatus({
      ...base,
      phase: 'aborted',
      sessionState: state({
        phase: 'aborted',
        reasonCode: 'focus-change',
        message: 'Focus moved away from the locked field.',
        resumable: true,
        currentOpIndex: 4,
      }),
    });
    expect(aborted).toBe('Focus moved away from the locked field.');

    const completed = buildSessionStatus({
      ...base,
      phase: 'completed',
      sessionState: state({ phase: 'completed', elapsedMs: 2000 }),
    });
    expect(completed).toContain('The field was released.');
  });

  it('derives progress from session state and clamps it to the plan bounds', () => {
    expect(computeProgress('idle', null, null)).toEqual({ current: 0, total: 0, percent: 0 });
    expect(computeProgress('completed', null, state({ planOpCount: 10, currentOpIndex: 2 }))).toEqual({
      current: 10,
      total: 10,
      percent: 100,
    });
    expect(computeProgress('active', null, state({ planOpCount: 10, currentOpIndex: 25 }))).toEqual({
      current: 10,
      total: 10,
      percent: 100,
    });
    expect(computeProgress('picking', null, state({ phase: 'picking', planOpCount: 10, currentOpIndex: 0 }))).toEqual({
      current: 0,
      total: 10,
      percent: 0,
    });
  });
});
