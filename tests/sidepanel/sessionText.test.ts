import { describe, expect, it } from 'vitest';
import type { SessionState } from '../../src/shared/messages';
import { buildSessionStatus, computeProgress } from '../../src/sidepanel/lib/sessionText';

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

const base = {
  plan: null,
  sessionState: null,
  countdownRemainingMs: 0,
  arming: false,
  stopping: false,
  sessionError: null,
} as const;

describe('side panel session status copy', () => {
  it('names Continue when a countdown was paused before any target lock', () => {
    const text = buildSessionStatus({
      ...base,
      phase: 'paused',
      sessionState: state({
        phase: 'paused',
        countdownRemainingMs: 1_700,
        message: 'Paused before start',
      }),
    });
    expect(text).toContain('Paused before start');
    expect(text).toContain('Continue');
    expect(text).toContain('1.7s');
    expect(text).not.toContain('field stays locked');
  });

  it('names Continue when active typing is paused over a locked field', () => {
    const text = buildSessionStatus({
      ...base,
      phase: 'paused',
      sessionState: state({
        phase: 'paused',
        targetLabel: 'input[type=text]',
        currentOpIndex: 4,
      }),
    });
    expect(text).toBe('Paused — click Continue to resume typing. · 4/12 ops');
  });

  it('tells the user to click the field during the countdown and Start when idle', () => {
    expect(
      buildSessionStatus({ ...base, phase: 'countdown', countdownRemainingMs: 2_400 }),
    ).toBe('Click the target field on the page — typing starts in 2.4s.');
    expect(buildSessionStatus({ ...base, phase: 'idle' })).toBe(
      'Paste text above to preview a plan.',
    );
    expect(buildSessionStatus({ ...base, phase: 'idle', plan: {} as never })).toBe(
      'Plan ready. Click Start, then click the field on the page.',
    );
    expect(buildSessionStatus({ ...base, phase: 'idle' })).not.toContain('Arm');
  });

  it('offers Continue after a resumable safety-guard abort but not after a normal stop', () => {
    const resumable = buildSessionStatus({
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
    expect(resumable).toContain('Continue');
    expect(resumable).toContain('re-check');
    expect(resumable).toContain('focus moved away');

    const plain = buildSessionStatus({
      ...base,
      phase: 'aborted',
      sessionState: state({
        phase: 'aborted',
        reasonCode: 'focus-change',
        message: 'Focus moved away from the locked field.',
        currentOpIndex: 4,
      }),
    });
    expect(plain).not.toContain('Continue');
    expect(plain).toContain('Target field released.');

    const stopped = buildSessionStatus({
      ...base,
      phase: 'aborted',
      sessionState: state({ phase: 'aborted', reasonCode: 'user', message: 'Stopped by user.' }),
    });
    expect(stopped).toBe('Stopped by user. Target field released.');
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
  });
});
