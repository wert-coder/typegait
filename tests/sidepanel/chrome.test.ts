import { describe, expect, it } from 'vitest';
import { readStateMessage } from '../../src/sidepanel/lib/chrome';

function rawState(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'TG_STATE',
    state: {
      sessionId: 'session-1',
      phase: 'aborted',
      planOpCount: 4,
      currentOpIndex: 1,
      speedFactor: 1,
      elapsedMs: 120,
      updatedAt: 99,
      ...extra,
    },
  };
}

describe('readStateMessage', () => {
  it('keeps a positive stateSeq and resumable flag from content state', () => {
    const parsed = readStateMessage(rawState({ stateSeq: 7, resumable: true, keyboardLocked: true }));
    expect(parsed).not.toBeNull();
    expect(parsed!.stateSeq).toBe(7);
    expect(parsed!.resumable).toBe(true);
    expect(parsed!.keyboardLocked).toBe(true);
  });

  it('drops invalid stateSeq values and omits absent ones', () => {
    for (const bad of [0, -3, Number.NaN, Number.POSITIVE_INFINITY, '7', null, undefined]) {
      const parsed = readStateMessage(rawState({ stateSeq: bad }));
      expect(parsed, String(bad)).not.toBeNull();
      expect(parsed!.stateSeq, String(bad)).toBeUndefined();
    }
    const parsed = readStateMessage(rawState({ stateSeq: 3.9 }));
    expect(parsed!.stateSeq).toBe(3);
  });

  it('rejects malformed messages', () => {
    expect(readStateMessage(null)).toBeNull();
    expect(readStateMessage({ type: 'TG_STATE' })).toBeNull();
    expect(readStateMessage(rawState({ sessionId: '' }))).toBeNull();
    expect(readStateMessage(rawState({ phase: 'unknown-phase' }))).toBeNull();
  });
});
