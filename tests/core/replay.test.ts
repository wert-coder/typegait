import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMING, generatePlan, replayPlan, validatePlan } from '../../src/core';
import type { Plan, PlanOp } from '../../src/core';

const quietTiming = {
  ...DEFAULT_TIMING,
  mistakeRatePer100Chars: 0,
  rewriteRatePer100Words: 0,
  distractionRatePer100Words: 0,
};

function quietPlan(text = 'abc', seed = 1): Plan {
  return generatePlan({
    text,
    timing: quietTiming,
    seed,
  });
}

function withOps(plan: Plan, ops: unknown[]): Plan {
  return { ...plan, ops: ops as PlanOp[] };
}

/** A plan shell with empty declared text for hand-built op sequences. */
function emptyShell(): Plan {
  return { ...quietPlan('a'), text: '' };
}

describe('replayPlan', () => {
  it('replays a generated plan exactly', () => {
    const plan = generatePlan({
      text: 'Hello, world!\nSecond line.',
      timing: { ...DEFAULT_TIMING, mistakeRatePer100Chars: 6, rewriteRatePer100Words: 8 },
      seed: 42,
    });
    expect(replayPlan(plan)).toBe(plan.text);
    expect(replayPlan({ ops: plan.ops })).toBe(plan.text);
  });

  it('appends one atom per type and pops one grapheme cluster per backspace', () => {
    const ops: PlanOp[] = [
      { kind: 'type', id: 'a', delayMs: 10, text: 'a', role: 'target' },
      { kind: 'type', id: 'b', delayMs: 10, text: '👨‍👩‍👧‍👦', role: 'target' },
      { kind: 'pause', id: 'p', delayMs: 100, reason: 'comma' },
      { kind: 'backspace', id: 'c', delayMs: 10, role: 'correction', eventId: 'e' },
      { kind: 'type', id: 'd', delayMs: 10, text: 'b', role: 'target' },
    ];
    expect(replayPlan({ ops })).toBe('ab');
  });

  it('throws on backspace underflow', () => {
    const plan = quietPlan();
    const underflow = withOps(plan, [
      { kind: 'type', id: 'x', delayMs: 10, text: 'a', role: 'target' },
      { kind: 'backspace', id: 'y', delayMs: 10, role: 'correction', eventId: 'e' },
      { kind: 'backspace', id: 'z', delayMs: 10, role: 'correction', eventId: 'e' },
    ]);
    expect(() => replayPlan(underflow)).toThrow(/underflow/i);

    const immediate = withOps(plan, [
      { kind: 'backspace', id: 'first', delayMs: 10, role: 'rewind', eventId: 'e' },
    ]);
    expect(() => replayPlan(immediate)).toThrow(/underflow/i);
  });

  it('throws on malformed ops and unknown kinds', () => {
    const plan = quietPlan();
    expect(() => replayPlan(withOps(plan, [{ kind: 'type', id: 'x', delayMs: 1, text: '', role: 'target' }]))).toThrow();
    expect(() => replayPlan(withOps(plan, [{ kind: 'teleport', id: 'x', delayMs: 1 }]))).toThrow(/unknown/i);
    expect(() => replayPlan(withOps(plan, [null]))).toThrow();
    expect(() => replayPlan({ ops: null } as unknown as Pick<Plan, 'ops'>)).toThrow();
  });
});

describe('validatePlan', () => {
  it('accepts generated plans', () => {
    const plan = generatePlan({
      text: 'Hello, world!\nSecond line with errors.',
      timing: { ...DEFAULT_TIMING, mistakeRatePer100Chars: 7, rewriteRatePer100Words: 9 },
      seed: 5,
    });
    const result = validatePlan(plan);
    expect(result).toEqual({ ok: true, replayed: plan.text, errors: [] });
  });

  it('rejects plans with empty ops', () => {
    const plan = withOps(quietPlan(), []);
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toMatch(/no ops/i);
  });

  it('rejects duplicate, empty or missing op ids', () => {
    const plan = withOps(quietPlan(), [
      { kind: 'type', id: 'dup', delayMs: 10, text: 'a', role: 'target' },
      { kind: 'type', id: 'dup', delayMs: 10, text: 'b', role: 'target' },
      { kind: 'type', id: '', delayMs: 10, text: 'c', role: 'target' },
    ]);
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /duplicate/i.test(e))).toBe(true);
    expect(result.errors.some((e) => /id/i.test(e))).toBe(true);
    // Replay still works even when ids are bad.
    expect(result.replayed).toBe('abc');
  });

  it('rejects non-finite and negative delays', () => {
    const plan = withOps(quietPlan(), [
      { kind: 'type', id: 'neg', delayMs: -1, text: 'a', role: 'target' },
      { kind: 'type', id: 'nan', delayMs: Number.NaN, text: 'b', role: 'target' },
      { kind: 'type', id: 'inf', delayMs: Number.POSITIVE_INFINITY, text: 'c', role: 'target' },
    ]);
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.filter((e) => /delay/i.test(e)).length).toBe(3);
  });

  it('rejects empty or multi-grapheme type text', () => {
    const plan = withOps({ ...emptyShell(), text: 'abe\u0301x' }, [
      { kind: 'type', id: 'empty', delayMs: 10, text: '', role: 'target' },
      { kind: 'type', id: 'multi', delayMs: 10, text: 'ab', role: 'target' },
      { kind: 'type', id: 'combining', delayMs: 10, text: 'e\u0301x', role: 'target' },
    ]);
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.filter((e) => /one grapheme/i.test(e)).length).toBe(2);
    expect(result.errors.some((e) => /empty text/i.test(e))).toBe(true);
  });

  it('rejects backspace underflow', () => {
    const plan = withOps(emptyShell(), [
      { kind: 'backspace', id: 'bs', delayMs: 10, role: 'correction', eventId: 'e' },
    ]);
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /underflow/i.test(e))).toBe(true);
  });

  it('rejects backspaces that would delete protected atoms', () => {
    const plan = withOps(emptyShell(), [
      { kind: 'type', id: 'emoji', delayMs: 10, text: '😀', role: 'target' },
      { kind: 'backspace', id: 'bs1', delayMs: 10, role: 'correction', eventId: 'e' },
      { kind: 'type', id: 'newline', delayMs: 10, text: '\n', role: 'target' },
      { kind: 'backspace', id: 'bs2', delayMs: 10, role: 'correction', eventId: 'e' },
      { kind: 'type', id: 'tab', delayMs: 10, text: '\t', role: 'target' },
      { kind: 'backspace', id: 'bs3', delayMs: 10, role: 'correction', eventId: 'e' },
      { kind: 'type', id: 'accent', delayMs: 10, text: 'e\u0301', role: 'target' },
      { kind: 'backspace', id: 'bs4', delayMs: 10, role: 'correction', eventId: 'e' },
    ]);
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.filter((e) => /protected/i.test(e)).length).toBe(4);
    expect(result.replayed).toBe('');
  });

  it('rejects plans whose replay differs from the declared text', () => {
    const base = quietPlan('abc');
    const plan = withOps(base, [
      { kind: 'type', id: 'a', delayMs: 10, text: 'a', role: 'target' },
      { kind: 'type', id: 'b', delayMs: 10, text: 'x', role: 'target' },
      { kind: 'type', id: 'c', delayMs: 10, text: 'c', role: 'target' },
    ]);
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.replayed).toBe('axc');
    expect(result.errors.join(' ')).toMatch(/does not match/i);
  });

  it('rejects malformed plans and unknown op kinds without throwing', () => {
    expect(validatePlan(null as unknown as Plan).ok).toBe(false);
    expect(validatePlan({ ...quietPlan(), ops: 'nope' } as unknown as Plan).ok).toBe(false);
    const plan = withOps(emptyShell(), [{ kind: 'warp', id: 'w', delayMs: 1 }]);
    const result = validatePlan(plan);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /unknown/i.test(e))).toBe(true);
  });
});
