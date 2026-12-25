import { describe, expect, it } from 'vitest';
import {
  ALGORITHM_VERSION,
  DEFAULT_TIMING,
  ENGINE_VERSION,
  MAX_INPUT_CHARS,
  PROFILE_PRESETS,
  countTextStats,
  generatePlan,
  getTimingIssues,
  normalizeInput,
  replayPlan,
  validatePlan,
} from '../../src/core';
import type {
  BackspaceOp,
  HumanEvent,
  PauseOp,
  Plan,
  PlanOp,
  TimingConfig,
  TypeOp,
} from '../../src/core';

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function graphemeCount(text: string): number {
  let n = 0;
  for (const _ of graphemeSegmenter.segment(text)) n++;
  return n;
}

function cloneTiming(overrides: Partial<TimingConfig> = {}): TimingConfig {
  return {
    ...DEFAULT_TIMING,
    ...overrides,
    activeDelayBoundsMs: { ...(overrides.activeDelayBoundsMs ?? DEFAULT_TIMING.activeDelayBoundsMs) },
    backspaceIntervalMs: { ...(overrides.backspaceIntervalMs ?? DEFAULT_TIMING.backspaceIntervalMs) },
    detectionDelayMs: { ...(overrides.detectionDelayMs ?? DEFAULT_TIMING.detectionDelayMs) },
    commaPauseMs: { ...(overrides.commaPauseMs ?? DEFAULT_TIMING.commaPauseMs) },
    sentencePauseMs: { ...(overrides.sentencePauseMs ?? DEFAULT_TIMING.sentencePauseMs) },
    paragraphPauseMs: { ...(overrides.paragraphPauseMs ?? DEFAULT_TIMING.paragraphPauseMs) },
    distractionPauseMs: { ...(overrides.distractionPauseMs ?? DEFAULT_TIMING.distractionPauseMs) },
  };
}

function quietTiming(overrides: Partial<TimingConfig> = {}): TimingConfig {
  return cloneTiming({
    mistakeRatePer100Chars: 0,
    rewriteRatePer100Words: 0,
    distractionRatePer100Words: 0,
    ...overrides,
  });
}

function eventfulTiming(overrides: Partial<TimingConfig> = {}): TimingConfig {
  return cloneTiming({
    mistakeRatePer100Chars: 4,
    rewriteRatePer100Words: 5,
    ...overrides,
  });
}

/** Assert every invariant the engine promises for a generated plan. */
function assertPlanInvariants(plan: Plan, expectedText?: string): void {
  if (expectedText !== undefined) expect(plan.text).toBe(expectedText);
  expect(plan.engineVersion).toBe(ENGINE_VERSION);
  expect(plan.algorithmVersion).toBe(ALGORITHM_VERSION);
  expect(Array.isArray(plan.warnings)).toBe(true);
  expect(Array.isArray(plan.ops)).toBe(true);
  expect(plan.ops.length).toBeGreaterThan(0);
  expect(Array.isArray(plan.disabledEventIds)).toBe(true);

  const validation = validatePlan(plan);
  expect(validation.errors).toEqual([]);
  expect(validation.ok).toBe(true);
  expect(validation.replayed).toBe(plan.text);
  expect(replayPlan(plan)).toBe(plan.text);

  const ids = new Set<string>();
  const stack: string[] = [];
  let typeOps = 0;
  let backspaceOps = 0;
  let pauseOps = 0;
  let activeSum = 0;
  let pauseSum = 0;

  for (const op of plan.ops) {
    expect(typeof op.id).toBe('string');
    expect(op.id.length).toBeGreaterThan(0);
    expect(ids.has(op.id)).toBe(false);
    ids.add(op.id);
    expect(Number.isFinite(op.delayMs)).toBe(true);
    expect(op.delayMs).toBeGreaterThanOrEqual(0);
    if (op.pinned === true) {
      expect(Object.prototype.hasOwnProperty.call(plan.pins, op.id)).toBe(true);
      expect(plan.pins[op.id]).toBe(op.delayMs);
    }

    if (op.kind === 'type') {
      typeOps++;
      activeSum += op.delayMs;
      expect(typeof op.text).toBe('string');
      expect(op.text.length).toBeGreaterThan(0);
      expect(graphemeCount(op.text)).toBe(1);
      if (op.role === 'target') {
        expect(op.eventId).toBeUndefined();
        expect(op.id).toMatch(/^t:\d+$/);
      } else {
        expect(op.eventId).toBeDefined();
        expect(op.id.startsWith(`${op.eventId}:`)).toBe(true);
      }
      stack.push(op.text);
    } else if (op.kind === 'backspace') {
      backspaceOps++;
      activeSum += op.delayMs;
      expect(op.role === 'correction' || op.role === 'rewind').toBe(true);
      expect(typeof op.eventId).toBe('string');
      expect(op.id.startsWith(`${op.eventId}:`)).toBe(true);
      expect(stack.length).toBeGreaterThan(0);
      const removed = stack.pop()!;
      // Backspaces only ever delete safe, single printable ASCII atoms.
      expect(removed.length).toBe(1);
      const code = removed.charCodeAt(0);
      expect(code).toBeGreaterThanOrEqual(0x20);
      expect(code).toBeLessThanOrEqual(0x7e);
    } else {
      pauseOps++;
      pauseSum += op.delayMs;
      if (op.eventId !== undefined) {
        expect(op.reason).toBe('notice');
        expect(op.id).toBe(`${op.eventId}:notice`);
      } else {
        expect(op.reason).not.toBe('notice');
        expect(op.id).toMatch(/^p:(comma|sentence|paragraph|distraction):\d+$/);
      }
    }
  }
  expect(stack.join('')).toBe(plan.text);

  // Event metadata stays in sync with emitted ops.
  const opById = new Map<string, PlanOp>(plan.ops.map((o) => [o.id, o] as const));
  const eventById = new Map<string, HumanEvent>(plan.events.map((e) => [e.id, e] as const));
  const seenEventIds = new Set<string>();
  for (const event of plan.events) {
    expect(seenEventIds.has(event.id)).toBe(false);
    seenEventIds.add(event.id);
    expect(event.enabled).toBe(!plan.disabledEventIds.includes(event.id));
    if (event.kind === 'mistake') {
      expect(event.label).toMatch(/^typo ".*" -> ".*" \((immediate|word-end) fix\)$/);
    } else {
      expect(event.label).toMatch(/^rewind ".*" \(\d+ chars backspaced, retyped\)$/);
    }
    if (event.enabled) {
      expect(event.opIds.length).toBeGreaterThan(0);
    } else {
      expect(event.opIds).toEqual([]);
    }
    for (const opId of event.opIds) {
      const op = opById.get(opId);
      expect(op).toBeDefined();
      expect(op!.eventId).toBe(event.id);
    }
  }
  for (const op of plan.ops) {
    if ('eventId' in op && op.eventId !== undefined) {
      const event = eventById.get(op.eventId);
      expect(event).toBeDefined();
      expect(event!.enabled).toBe(true);
      expect(event!.opIds).toContain(op.id);
      if (op.kind === 'backspace') {
        expect(op.role).toBe(event!.kind === 'mistake' ? 'correction' : 'rewind');
      }
    }
  }

  // Stats agree with the ops and the normalized text.
  const stats = plan.stats;
  expect(stats.ops).toBe(plan.ops.length);
  expect(stats.typeOps).toBe(typeOps);
  expect(stats.backspaceOps).toBe(backspaceOps);
  expect(stats.pauseOps).toBe(pauseOps);
  expect(stats.mistakes).toBe(plan.events.filter((e) => e.enabled && e.kind === 'mistake').length);
  expect(stats.rewinds).toBe(plan.events.filter((e) => e.enabled && e.kind === 'rewind').length);
  const textStats = countTextStats(plan.text);
  expect(stats.chars).toBe(plan.text.length);
  expect(stats.graphemes).toBe(textStats.graphemes);
  expect(stats.words).toBe(textStats.words);
  expect(stats.activeDelayMs).toBeCloseTo(activeSum, 4);
  expect(stats.pauseDelayMs).toBeCloseTo(pauseSum, 4);
  expect(stats.totalDelayMs).toBeCloseTo(stats.activeDelayMs + stats.pauseDelayMs, 6);
  if (plan.timing.instant === true) {
    // Instant collapses every delay; zero-delay plans report 0 WPM rather than Infinity.
    expect(stats.activeDelayMs).toBe(0);
    expect(stats.pauseDelayMs).toBe(0);
    expect(stats.totalDelayMs).toBe(0);
    expect(stats.activeWpm).toBe(0);
    expect(stats.wallWpm).toBe(0);
  } else {
    expect(stats.activeWpm).toBeCloseTo((stats.chars / 5) / (stats.activeDelayMs / 60000), 6);
    expect(stats.wallWpm).toBeCloseTo((stats.chars / 5) / (stats.totalDelayMs / 60000), 6);
  }
  expect(stats.feasibleMinMs).toBeLessThanOrEqual(stats.feasibleMaxMs + 1e-9);
  const tolerance = 1e-6 * Math.max(1, stats.feasibleMaxMs);
  if (stats.feasible) {
    expect(stats.infeasibleReason).toBeUndefined();
    expect(stats.totalDelayMs).toBeGreaterThanOrEqual(stats.feasibleMinMs - tolerance);
    expect(stats.totalDelayMs).toBeLessThanOrEqual(stats.feasibleMaxMs + tolerance);
  } else {
    expect(typeof stats.infeasibleReason).toBe('string');
    expect(stats.infeasibleReason!.length).toBeGreaterThan(0);
  }
}

const MIXED_TEXT =
  "The quick brown fox jumps over the lazy dog, again and again. It doesn't stop!\n\nSecond paragraph: café naïve 你好 👋🏽 e\u0301, ok?\n\tTabbed line ends here.";

const TRICKY_TEXTS: Array<{ name: string; input: string }> = [
  {
    name: 'ascii paragraph',
    input:
      'The quick brown fox jumps over the lazy dog. It was a bright cold day in April, and the clocks were striking thirteen.',
  },
  {
    name: 'multi paragraph prose',
    input:
      'First paragraph with a comma, a clause; and more.\n\nSecond paragraph! Does it work? Yes: it does.\nThird line without a blank line.',
  },
  { name: 'tabs and newlines', input: 'col1\tcol2\tcol3\nrow1\trow2\trow3\n' },
  { name: 'trailing newline', input: 'Final line ends here.\n' },
  { name: 'crlf and cr input', input: 'line one\r\nline two\rline three\r\n\r\nend' },
  { name: 'accents precomposed', input: 'Café naïve résumé façade élève — déjà vu!' },
  { name: 'combining marks', input: 'e\u0301cole a\u0308\u0323 fin\u0301al' },
  { name: 'cjk with ascii', input: '你好，世界！这是一个测试。\n第二行：中文与 ASCII mixed。' },
  { name: 'emoji zwj flag skin tone', input: 'Family 👨‍👩‍👧‍👦 flag 🇺🇸 wave 👋🏽 and 👍🏿 done.' },
  { name: 'all whitespace', input: '   \n\t  \n ' },
  { name: 'single character', input: 'x' },
  { name: 'protected atoms only', input: '😀\n\t😀' },
  { name: 'ascii mixed with unicode', input: 'The café is closed; élan vital, 你好! OK?' },
  { name: 'weird punctuation', input: '"Quoted," she said—(really)! Done...?\n\n\n\nAfter gaps.' },
  { name: 'mixed line endings', input: 'A\r\nB\rC\nD\r\n\r\nE' },
  { name: 'leading newlines and tabs', input: '\n\n\t  Start after gaps.\n\n' },
];

describe('generatePlan: input handling, snapshots and validation', () => {
  it('snapshots timing, text, warnings and versions in the plan', () => {
    const timing = eventfulTiming({ targetWpm: 55, countdownSec: 5 });
    const input = 'Line one\twith tab\r\nLine two\r\n';
    const plan = generatePlan({ text: input, timing, seed: 9 });
    const normalized = normalizeInput(input);

    expect(plan.text).toBe(normalized.text);
    expect(plan.text).not.toContain('\r');
    expect(plan.warnings).toEqual(normalized.warnings);
    expect(plan.warnings.some((w) => /tab/i.test(w))).toBe(true);
    expect(plan.warnings.some((w) => /trailing newline/i.test(w))).toBe(true);
    expect(plan.seed).toBe(9);
    expect(plan.timing).toEqual(timing);
    expect(plan.timing).not.toBe(timing);
    expect(plan.timing.activeDelayBoundsMs).not.toBe(timing.activeDelayBoundsMs);
    expect(plan.disabledEventIds).toEqual([]);
    expect(plan.pins).toEqual({});
    assertPlanInvariants(plan, normalized.text);
  });

  it('throws clear errors for invalid input', () => {
    expect(() => generatePlan({ text: '', timing: DEFAULT_TIMING, seed: 1 })).toThrow(/empty/i);
    expect(() => generatePlan({ text: 'a\u0000b', timing: DEFAULT_TIMING, seed: 1 })).toThrow(/NUL/i);
    expect(() =>
      generatePlan({ text: 'a'.repeat(MAX_INPUT_CHARS + 1), timing: DEFAULT_TIMING, seed: 1 }),
    ).toThrow(/too long|maximum/i);
  });

  it('throws clear errors for invalid timing, seeds, disabled ids and pins', () => {
    expect(() =>
      generatePlan({ text: 'hello', timing: cloneTiming({ targetWpm: 5 }), seed: 1 }),
    ).toThrow(/Invalid timing/i);
    expect(() =>
      generatePlan({ text: 'hello', timing: cloneTiming({ mode: 'nope' as TimingConfig['mode'] }), seed: 1 }),
    ).toThrow(/Invalid timing/i);
    expect(() =>
      generatePlan({ text: 'hello', timing: cloneTiming({ activeDelayBoundsMs: { minMs: 200, maxMs: 100 } }), seed: 1 }),
    ).toThrow(/Invalid timing/i);

    for (const badSeed of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => generatePlan({ text: 'hello', timing: DEFAULT_TIMING, seed: badSeed })).toThrow(/seed/i);
    }
    expect(() =>
      generatePlan({ text: 'hello', timing: DEFAULT_TIMING, seed: 1, disabledEventIds: 'nope' as unknown as string[] }),
    ).toThrow(/disabledEventIds/i);
    expect(() =>
      generatePlan({ text: 'hello', timing: DEFAULT_TIMING, seed: 1, disabledEventIds: [1 as unknown as string] }),
    ).toThrow(/disabledEventIds/i);

    for (const badPin of [-1, Number.NaN, Number.POSITIVE_INFINITY, '12' as unknown as number]) {
      expect(() =>
        generatePlan({ text: 'hello', timing: DEFAULT_TIMING, seed: 1, pins: { 'p:comma:1': badPin } }),
      ).toThrow(/Pin/i);
    }
    expect(() =>
      generatePlan({ text: 'hello', timing: DEFAULT_TIMING, seed: 1, pins: [] as unknown as Record<string, number> }),
    ).toThrow(/pins/i);
  });

  it('accepts boundary lengths and all-whitespace input', () => {
    const maxText = 'a'.repeat(MAX_INPUT_CHARS);
    const plan = generatePlan({ text: maxText, timing: quietTiming(), seed: 3 });
    expect(plan.text.length).toBe(MAX_INPUT_CHARS);
    expect(replayPlan(plan)).toBe(plan.text);
    expect(validatePlan(plan).ok).toBe(true);

    const whitespace = generatePlan({ text: ' \t \n ', timing: quietTiming(), seed: 3 });
    expect(whitespace.text).toBe(' \t \n ');
    expect(whitespace.warnings.some((w) => /whitespace/i.test(w))).toBe(true);
    expect(replayPlan(whitespace)).toBe(' \t \n ');
    expect(whitespace.stats.mistakes).toBe(0);
    expect(whitespace.stats.rewinds).toBe(0);
    expect(whitespace.ops.every((o) => o.kind !== 'backspace')).toBe(true);
  });

  it('does not mutate the request', () => {
    const timing = eventfulTiming();
    const timingSnapshot = JSON.parse(JSON.stringify(timing));
    const pins = { 'p:comma:3': 250 };
    const disabledEventIds = ['mistake-1'];
    const request = { text: MIXED_TEXT, timing, seed: 42, pins, disabledEventIds };
    generatePlan(request);
    expect(timing).toEqual(timingSnapshot);
    expect(pins).toEqual({ 'p:comma:3': 250 });
    expect(disabledEventIds).toEqual(['mistake-1']);
    expect(request.text).toBe(MIXED_TEXT);
  });
});

describe('determinism', () => {
  it('returns deep-equal plans (and JSON) for identical requests', () => {
    const request = { text: MIXED_TEXT, timing: eventfulTiming(), seed: 123, pins: { 'p:comma:3': 400 } };
    const a = generatePlan(request);
    const b = generatePlan(request);
    expect(b).toEqual(a);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it('produces different delays/events for different seeds', () => {
    const a = generatePlan({ text: MIXED_TEXT, timing: eventfulTiming(), seed: 1 });
    const b = generatePlan({ text: MIXED_TEXT, timing: eventfulTiming(), seed: 2 });
    expect(a.text).toBe(b.text);
    expect(b).not.toEqual(a);
    expect(b.ops.map((o) => o.delayMs)).not.toEqual(a.ops.map((o) => o.delayMs));

    // Even with all randomness-prone events disabled, sampled delays still differ.
    const c = generatePlan({ text: 'Simple ascii text.', timing: quietTiming(), seed: 1 });
    const d = generatePlan({ text: 'Simple ascii text.', timing: quietTiming(), seed: 2 });
    expect(c).not.toEqual(d);
  });

  it('keeps the event plan stable for the same seed regardless of disabled events', () => {
    const base = generatePlan({ text: MIXED_TEXT, timing: eventfulTiming(), seed: 42 });
    expect(base.events.some((e) => e.kind === 'mistake')).toBe(true);
    expect(base.events.some((e) => e.kind === 'rewind')).toBe(true);
    const disabled = base.events.map((e) => e.id);
    const allOff = generatePlan({ text: MIXED_TEXT, timing: eventfulTiming(), seed: 42, disabledEventIds: disabled });
    expect(allOff.events.map((e) => [e.id, e.kind, e.label])).toEqual(
      base.events.map((e) => [e.id, e.kind, e.label]),
    );
    expect(allOff.events.every((e) => e.enabled === false && e.opIds.length === 0)).toBe(true);

    // Selection depends only on text, rates, correction mix and seed: not on bounds or mode.
    const otherTiming = eventfulTiming({
      activeDelayBoundsMs: { minMs: 30, maxMs: 300 },
      pauseScale: 1.7,
      rhythmVariation: 0.9,
    });
    const other = generatePlan({ text: MIXED_TEXT, timing: otherTiming, seed: 42 });
    expect(other.events.map((e) => [e.id, e.kind, e.label])).toEqual(
      base.events.map((e) => [e.id, e.kind, e.label]),
    );
  });
});

describe('exact replay across tricky texts, profiles and seeds', () => {
  it('replays every tricky text exactly for every built-in profile', () => {
    const seeds = [0, 1, 7, 42, 2024];
    for (const entry of TRICKY_TEXTS) {
      const expectedText = normalizeInput(entry.input).text;
      for (const preset of PROFILE_PRESETS) {
        for (const seed of seeds) {
          const plan = generatePlan({ text: entry.input, timing: preset.timing, seed });
          assertPlanInvariants(plan, expectedText);
        }
      }
    }
  });

  it('replays protected-only and whitespace texts without ever deleting protected atoms', () => {
    const emojiOnly = generatePlan({
      text: '😀\n\t😀',
      timing: eventfulTiming({ mistakeRatePer100Chars: 10, rewriteRatePer100Words: 20 }),
      seed: 5,
    });
    expect(emojiOnly.ops.some((o) => o.kind === 'backspace')).toBe(false);
    expect(emojiOnly.events).toEqual([]);
    expect(
      emojiOnly.ops.every(
        (o) =>
          o.kind === 'type' ||
          (o.kind === 'pause' && (o.reason === 'paragraph' || o.reason === 'distraction')),
      ),
    ).toBe(true);
    expect(emojiOnly.ops.filter((o) => o.kind === 'type').map((o) => (o as TypeOp).text)).toEqual([
      '😀',
      '\n',
      '\t',
      '😀',
    ]);
    assertPlanInvariants(emojiOnly, '😀\n\t😀');

    const spaces = generatePlan({
      text: '   ',
      timing: eventfulTiming({ mistakeRatePer100Chars: 10, rewriteRatePer100Words: 20 }),
      seed: 5,
    });
    expect(spaces.ops.every((o) => o.kind === 'type')).toBe(true);
    assertPlanInvariants(spaces, '   ');
  });

  it('replays exactly under high mistake/rewrite/distraction rates, all seeds, enabled and disabled', () => {
    const stressTiming = cloneTiming({
      mistakeRatePer100Chars: 10,
      rewriteRatePer100Words: 20,
      immediateCorrectionRatio: 0.5,
      distractionRatePer100Words: 40,
      pauseScale: 1.75,
      punctuationSlowdown: 2.5,
      rhythmVariation: 0.85,
    });
    const seeds = [0, 3, 11, 42, 99, 2718];
    for (const entry of TRICKY_TEXTS) {
      const expectedText = normalizeInput(entry.input).text;
      for (const seed of seeds) {
        const plan = generatePlan({ text: entry.input, timing: stressTiming, seed });
        assertPlanInvariants(plan, expectedText);

        const allDisabled = generatePlan({
          text: entry.input,
          timing: stressTiming,
          seed,
          disabledEventIds: plan.events.map((e) => e.id),
        });
        assertPlanInvariants(allDisabled, expectedText);
        expect(allDisabled.stats.mistakes).toBe(0);
        expect(allDisabled.stats.rewinds).toBe(0);
        expect(allDisabled.ops.every((o) => o.kind !== 'backspace')).toBe(true);
        expect(allDisabled.ops.every((o) => !(o.kind === 'type' && (o.role === 'typo' || o.role === 'retype')))).toBe(true);
        expect(allDisabled.ops.every((o) => !(o.kind === 'pause' && o.reason === 'notice'))).toBe(true);
      }
    }
  });

  it('only emits backspaces and retypes inside ASCII words when unicode is adjacent', () => {
    const plan = generatePlan({
      text: 'café naïve 你好 résumé e\u0301lan 👨‍👩‍👧‍👦 ok',
      timing: cloneTiming({
        mistakeRatePer100Chars: 10,
        rewriteRatePer100Words: 20,
        immediateCorrectionRatio: 0,
        distractionRatePer100Words: 0,
      }),
      seed: 17,
    });
    assertPlanInvariants(plan);
    // cafe/naive/resume/elan are not ASCII words except "ok"; only "ok" may carry rewinds.
    for (const event of plan.events) {
      if (event.kind === 'rewind') expect(event.label).toContain('"ok"');
    }
  });
});

describe('human events', () => {
  const timing = eventfulTiming({ mistakeRatePer100Chars: 5, rewriteRatePer100Words: 6 });
  const plan = generatePlan({ text: MIXED_TEXT, timing, seed: 42 });
  const mistakes = plan.events.filter((e) => e.kind === 'mistake');
  const rewinds = plan.events.filter((e) => e.kind === 'rewind');

  it('plans both mistakes and phrase rewinds', () => {
    expect(mistakes.length).toBeGreaterThan(0);
    expect(rewinds.length).toBeGreaterThan(0);
    expect(plan.stats.mistakes).toBe(mistakes.length);
    expect(plan.stats.rewinds).toBe(rewinds.length);
    expect(plan.stats.backspaceOps).toBeGreaterThan(0);
  });

  it('gives every enabled event its ops with consistent roles and labels', () => {
    for (const event of plan.events) {
      expect(event.enabled).toBe(true);
      const ops = event.opIds.map((id) => plan.ops.find((o) => o.id === id)!);
      expect(ops.every(Boolean)).toBe(true);
      expect(ops.every((o) => o.eventId === event.id)).toBe(true);
      if (event.kind === 'mistake') {
        const typoOps = ops.filter((o): o is TypeOp => o.kind === 'type' && o.role === 'typo');
        const retypeOps = ops.filter((o): o is TypeOp => o.kind === 'type' && o.role === 'retype');
        const backspaces = ops.filter((o): o is BackspaceOp => o.kind === 'backspace');
        const notices = ops.filter((o): o is PauseOp => o.kind === 'pause');
        expect(typoOps.length).toBeGreaterThan(0);
        expect(retypeOps.length).toBeGreaterThan(0);
        expect(backspaces.length).toBeGreaterThan(0);
        expect(backspaces.every((o) => o.role === 'correction')).toBe(true);
        expect(notices.length).toBe(1);
        expect(notices[0]!.reason).toBe('notice');
        expect(notices[0]!.id).toBe(`${event.id}:notice`);
        // Typo text differs from the clean target slice named in the label.
        const match = /^typo "((?:[^"\\]|\\.)*)" -> "((?:[^"\\]|\\.)*)" \((immediate|word-end) fix\)$/.exec(
          event.label,
        );
        expect(match).not.toBeNull();
        const wrong = JSON.parse(`"${match![1]!}"`) as string;
        const clean = JSON.parse(`"${match![2]!}"`) as string;
        expect(typoOps.map((o) => o.text).join('')).toBe(wrong);
        expect(retypeOps.map((o) => o.text).join('')).toContain(clean);
        expect(wrong).not.toBe(clean);
      } else {
        const retypeOps = ops.filter((o): o is TypeOp => o.kind === 'type' && o.role === 'retype');
        const backspaces = ops.filter((o): o is BackspaceOp => o.kind === 'backspace');
        const notices = ops.filter((o): o is PauseOp => o.kind === 'pause');
        expect(notices.length).toBe(1);
        expect(notices[0]!.reason).toBe('notice');
        expect(backspaces.length).toBe(retypeOps.length);
        expect(backspaces.every((o) => o.role === 'rewind')).toBe(true);
        expect(backspaces.length).toBeGreaterThanOrEqual(4);
        expect(backspaces.length).toBeLessThanOrEqual(24);
        expect(retypeOps.map((o) => o.text).join('').length).toBe(backspaces.length);
        expect(event.label).toContain(`(${backspaces.length} chars backspaced, retyped)`);
        // Rewinds only include safe printable ASCII atoms (words and single spaces).
        for (const op of retypeOps) {
          expect(op.text.length).toBe(1);
          const code = op.text.charCodeAt(0);
          expect(code).toBeGreaterThanOrEqual(0x20);
          expect(code).toBeLessThanOrEqual(0x7e);
        }
      }
    }
  });

  it('honours the immediate correction mix (1 = all immediate, 0 = all word-end)', () => {
    const allImmediate = generatePlan({
      text: MIXED_TEXT,
      timing: eventfulTiming({ immediateCorrectionRatio: 1, mistakeRatePer100Chars: 6, rewriteRatePer100Words: 0 }),
      seed: 3,
    });
    const immediateMistakes = allImmediate.events.filter((e) => e.kind === 'mistake');
    expect(immediateMistakes.length).toBeGreaterThan(0);
    expect(immediateMistakes.every((e) => e.label.endsWith('(immediate fix)'))).toBe(true);

    const allDelayed = generatePlan({
      text: MIXED_TEXT,
      timing: eventfulTiming({ immediateCorrectionRatio: 0, mistakeRatePer100Chars: 6, rewriteRatePer100Words: 0 }),
      seed: 3,
    });
    const delayedMistakes = allDelayed.events.filter((e) => e.kind === 'mistake');
    expect(delayedMistakes.length).toBeGreaterThan(0);
    expect(delayedMistakes.every((e) => e.label.endsWith('(word-end fix)'))).toBe(true);

    // Delayed corrections backspace at least the typo plus the tail of the word.
    const delayedPlan = allDelayed;
    for (const event of delayedMistakes) {
      const bs = event.opIds
        .map((id) => delayedPlan.ops.find((o) => o.id === id)!)
        .filter((o): o is BackspaceOp => o.kind === 'backspace');
      const typoCount = event.opIds
        .map((id) => delayedPlan.ops.find((o) => o.id === id)!)
        .filter((o) => o.kind === 'type' && o.role === 'typo').length;
      expect(bs.length).toBeGreaterThanOrEqual(typoCount);
    }
    assertPlanInvariants(allImmediate);
    assertPlanInvariants(allDelayed);
  });

  it('uses neighbor keys or random letters for substitutions, staying printable ASCII', () => {
    const substitutionPlan = generatePlan({
      text: 'the quick brown fox jumps over the lazy dog and keeps typing many words here',
      timing: cloneTiming({
        mistakeRatePer100Chars: 10,
        rewriteRatePer100Words: 0,
        immediateCorrectionRatio: 1,
        distractionRatePer100Words: 0,
      }),
      seed: 8,
    });
    assertPlanInvariants(substitutionPlan);
    const typoOps = substitutionPlan.ops.filter((o): o is TypeOp => o.kind === 'type' && o.role === 'typo');
    expect(typoOps.length).toBeGreaterThan(0);
    for (const op of typoOps) {
      expect(op.text.length).toBe(1);
      expect(op.text).toMatch(/^[A-Za-z0-9;',.lkx]$/);
      expect(op.text).not.toBe(' ');
    }
  });

  it('emits nothing for events when mistake and rewrite rates are zero', () => {
    const zero = generatePlan({
      text: MIXED_TEXT,
      timing: quietTiming(),
      seed: 42,
    });
    expect(zero.events).toEqual([]);
    expect(zero.stats.mistakes).toBe(0);
    expect(zero.stats.rewinds).toBe(0);
    expect(zero.ops.every((o) => o.kind !== 'backspace')).toBe(true);
    expect(zero.ops.every((o) => o.kind !== 'type' || o.role === 'target')).toBe(true);
    expect(zero.ops.every((o) => o.kind !== 'pause' || o.reason !== 'notice')).toBe(true);
    assertPlanInvariants(zero);
  });
});

describe('rates and statistical behaviour', () => {
  const SENTENCE = 'The quick brown fox jumps over the lazy dog, and then it runs into the forest. ';
  const CORPUS = (SENTENCE.repeat(80) + 'A second line with another sentence; and more words to count.\n\n').slice(
    0,
    4800,
  );

  it('uses a corpus of 4000+ ASCII characters', () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(4000);
  });

  it('tracks the configured mistake rate per 100 chars within generous bounds', () => {
    const seeds = [3, 17, 29, 42, 77];
    for (const rate of [2.5, 5, 8]) {
      let totalMistakes = 0;
      let totalChars = 0;
      for (const seed of seeds) {
        const plan = generatePlan({
          text: CORPUS,
          timing: quietTiming({ mistakeRatePer100Chars: rate }),
          seed,
        });
        const validation = validatePlan(plan);
        expect(validation.errors).toEqual([]);
        expect(replayPlan(plan)).toBe(plan.text);
        expect(plan.stats.rewinds).toBe(0);
        expect(plan.stats.mistakes).toBeGreaterThan(0);
        const per100 = (plan.stats.mistakes / plan.stats.chars) * 100;
        expect(per100).toBeGreaterThan(rate * 0.45);
        expect(per100).toBeLessThan(rate * 1.6);
        totalMistakes += plan.stats.mistakes;
        totalChars += plan.stats.chars;
      }
      const meanPer100 = (totalMistakes / totalChars) * 100;
      expect(meanPer100).toBeGreaterThan(rate * 0.75);
      expect(meanPer100).toBeLessThan(rate * 1.3);
    }
    // Full structural invariants on one representative corpus plan.
    assertPlanInvariants(
      generatePlan({ text: CORPUS, timing: quietTiming({ mistakeRatePer100Chars: 5 }), seed: 17 }),
    );
  });

  it('produces zero mistakes, rewinds and backspaces at rate 0', () => {
    for (const seed of [3, 17, 42]) {
      const plan = generatePlan({
        text: CORPUS,
        timing: quietTiming(),
        seed,
      });
      assertPlanInvariants(plan);
      expect(plan.stats.mistakes).toBe(0);
      expect(plan.stats.rewinds).toBe(0);
      expect(plan.stats.backspaceOps).toBe(0);
      expect(plan.events).toEqual([]);
    }
  });

  it('produces rewinds at high rewrite rates and none at rate 0', () => {
    const zero = generatePlan({
      text: CORPUS,
      timing: quietTiming({ mistakeRatePer100Chars: 9, rewriteRatePer100Words: 0 }),
      seed: 11,
    });
    assertPlanInvariants(zero);
    expect(zero.stats.rewinds).toBe(0);
    expect(zero.stats.mistakes).toBeGreaterThan(0);

    for (const seed of [3, 11, 42]) {
      const plan = generatePlan({
        text: CORPUS,
        timing: quietTiming({ rewriteRatePer100Words: 15 }),
        seed,
      });
      expect(validatePlan(plan).errors).toEqual([]);
      expect(replayPlan(plan)).toBe(plan.text);
      expect(plan.stats.mistakes).toBe(0);
      expect(plan.stats.rewinds).toBeGreaterThan(0);
      const per100Words = (plan.stats.rewinds / plan.stats.words) * 100;
      expect(per100Words).toBeGreaterThan(15 * 0.3);
      expect(per100Words).toBeLessThan(15 * 1.3);
      expect(plan.stats.backspaceOps).toBeGreaterThanOrEqual(4 * plan.stats.rewinds);
    }
  });

  it('adds occasional distraction pauses based on rate', () => {
    const countDistractions = (plan: Plan): number =>
      plan.ops.filter((o) => o.kind === 'pause' && o.reason === 'distraction').length;

    const none = generatePlan({
      text: CORPUS,
      timing: quietTiming({ distractionRatePer100Words: 0 }),
      seed: 5,
    });
    expect(countDistractions(none)).toBe(0);

    for (const seed of [3, 11, 42]) {
      const busy = generatePlan({
        text: CORPUS,
        timing: quietTiming({ distractionRatePer100Words: 25 }),
        seed,
      });
      expect(validatePlan(busy).errors).toEqual([]);
      expect(replayPlan(busy)).toBe(busy.text);
      const count = countDistractions(busy);
      const expected = (busy.stats.words * 25) / 100;
      expect(count).toBeGreaterThan(expected * 0.4);
      expect(count).toBeLessThan(expected * 1.5);
    }
  });
});

describe('event toggling', () => {
  const timing = eventfulTiming({ mistakeRatePer100Chars: 5, rewriteRatePer100Words: 6 });
  const base = generatePlan({ text: MIXED_TEXT, timing, seed: 42 });

  it('contains both kinds of events to toggle', () => {
    expect(base.events.some((e) => e.kind === 'mistake')).toBe(true);
    expect(base.events.some((e) => e.kind === 'rewind')).toBe(true);
    assertPlanInvariants(base);
  });

  it('omits a disabled event\'s ops, keeps its listing, and updates stats', () => {
    for (const targetEvent of base.events) {
      const toggled = generatePlan({
        text: MIXED_TEXT,
        timing,
        seed: 42,
        disabledEventIds: [targetEvent.id],
      });
      assertPlanInvariants(toggled);

      expect(toggled.events.map((e) => e.id)).toEqual(base.events.map((e) => e.id));
      expect(toggled.events.map((e) => e.label)).toEqual(base.events.map((e) => e.label));
      expect(toggled.events.map((e) => e.kind)).toEqual(base.events.map((e) => e.kind));

      const entry = toggled.events.find((e) => e.id === targetEvent.id)!;
      expect(entry.enabled).toBe(false);
      expect(entry.opIds).toEqual([]);
      expect(toggled.disabledEventIds).toEqual([targetEvent.id]);

      const others = toggled.events.filter((e) => e.id !== targetEvent.id);
      expect(others.every((e) => e.enabled === true)).toBe(true);
      expect(others.every((e) => e.opIds.length > 0)).toBe(true);

      // The event's injected ops disappear; clean target typing replaces a
      // mistake's target slice (rewind phrases are already typed as targets).
      const baseIds = new Set(base.ops.map((o) => o.id));
      const addedTargets = toggled.ops.filter(
        (o) => o.kind === 'type' && o.role === 'target' && !baseIds.has(o.id),
      );
      if (targetEvent.kind === 'rewind') {
        expect(addedTargets).toEqual([]);
        expect(toggled.ops.length).toBe(base.ops.length - targetEvent.opIds.length);
      } else {
        expect(addedTargets.length).toBeGreaterThanOrEqual(1);
        expect(addedTargets.length).toBeLessThanOrEqual(2);
        expect(toggled.ops.length).toBe(
          base.ops.length - targetEvent.opIds.length + addedTargets.length,
        );
      }
      expect(toggled.ops.length).toBeLessThan(base.ops.length);
      expect(toggled.ops.some((o) => o.eventId === targetEvent.id)).toBe(false);
      expect(toggled.ops.some((o) => o.id.startsWith(`${targetEvent.id}:`))).toBe(false);
      expect(toggled.stats.mistakes).toBe(
        base.stats.mistakes - (targetEvent.kind === 'mistake' ? 1 : 0),
      );
      expect(toggled.stats.rewinds).toBe(base.stats.rewinds - (targetEvent.kind === 'rewind' ? 1 : 0));

      // Unrelated structural pauses keep their ids and sampled delays (wpm mode).
      const structural = (plan: Plan): Array<[string, number]> =>
        plan.ops.filter((o) => o.kind === 'pause' && !o.eventId).map((o) => [o.id, o.delayMs]);
      expect(structural(toggled)).toEqual(structural(base));

      // Ops of other events keep their ids and kinds. Pause delays stay fixed;
      // active op delays re-solve to keep the wpm target after the toggle.
      const baseOpById = new Map(base.ops.map((o) => [o.id, o] as const));
      const toggledOpById = new Map(toggled.ops.map((o) => [o.id, o] as const));
      for (const other of others) {
        for (const opId of other.opIds) {
          const before = baseOpById.get(opId)!;
          const after = toggledOpById.get(opId);
          expect(after).toBeDefined();
          expect(after!.kind).toBe(before.kind);
          if (before.kind === 'pause') {
            expect(after!.delayMs).toBe(before.delayMs);
          }
        }
      }
    }
  });

  it('disabling all events yields clean target typing with fewer ops, and re-enabling restores the plan', () => {
    const allIds = base.events.map((e) => e.id);
    const allOff = generatePlan({ text: MIXED_TEXT, timing, seed: 42, disabledEventIds: allIds });
    assertPlanInvariants(allOff);
    expect(allOff.ops.length).toBeLessThan(base.ops.length);
    const structuralPauseCount = base.ops.filter((o) => o.kind === 'pause' && !o.eventId).length;
    const graphemes = countTextStats(MIXED_TEXT).graphemes;
    // Clean target typing: every grapheme typed exactly once, plus structural pauses.
    expect(allOff.ops.filter((o) => o.kind === 'type')).toHaveLength(graphemes);
    expect(allOff.ops.filter((o) => o.kind === 'type').every((o) => o.kind === 'type' && o.role === 'target')).toBe(
      true,
    );
    expect(allOff.ops).toHaveLength(graphemes + structuralPauseCount);
    expect(allOff.events.every((e) => !e.enabled && e.opIds.length === 0)).toBe(true);
    expect(allOff.stats.mistakes).toBe(0);
    expect(allOff.stats.rewinds).toBe(0);
    expect(allOff.stats.backspaceOps).toBe(0);
    expect(allOff.events.map((e) => e.id)).toEqual(allIds);

    const reenabled = generatePlan({ text: MIXED_TEXT, timing, seed: 42, disabledEventIds: [] });
    expect(reenabled).toEqual(base);
    const noField = generatePlan({ text: MIXED_TEXT, timing, seed: 42 });
    expect(noField).toEqual(base);
  });

  it('ignores unknown disabled ids and de-duplicates the list', () => {
    const unknown = generatePlan({
      text: MIXED_TEXT,
      timing,
      seed: 42,
      disabledEventIds: ['not-an-event', 'not-an-event', base.events[0]!.id, base.events[0]!.id],
    });
    assertPlanInvariants(unknown);
    expect(unknown.disabledEventIds).toEqual(['not-an-event', base.events[0]!.id]);
    const onlyFirst = generatePlan({
      text: MIXED_TEXT,
      timing,
      seed: 42,
      disabledEventIds: [base.events[0]!.id],
    });
    expect(unknown.ops).toEqual(onlyFirst.ops);
    expect(unknown.events).toEqual(onlyFirst.events);
    expect(unknown.stats).toEqual(onlyFirst.stats);
    expect(unknown.ops.length).toBeLessThan(base.ops.length);
    const onlyUnknown = generatePlan({
      text: MIXED_TEXT,
      timing,
      seed: 42,
      disabledEventIds: ['not-an-event'],
    });
    expect(onlyUnknown.ops).toEqual(base.ops);
    expect(onlyUnknown.events).toEqual(base.events);
    expect(onlyUnknown.stats).toEqual(base.stats);
  });
});

describe('pause anchoring and pins', () => {
  const timing = eventfulTiming({ mistakeRatePer100Chars: 5, rewriteRatePer100Words: 6 });
  const base = generatePlan({ text: MIXED_TEXT, timing, seed: 42 });

  it('anchors structural pause ids to target atoms and emits them at the right boundary', () => {
    const simple = generatePlan({
      text: 'One, two. Three!\n\nFour',
      timing: quietTiming(),
      seed: 1,
    });
    assertPlanInvariants(simple);
    const pauses = simple.ops.filter((o): o is PauseOp => o.kind === 'pause');
    expect(pauses.map((p) => [p.id, p.reason])).toEqual([
      ['p:comma:3', 'comma'],
      ['p:sentence:8', 'sentence'],
      ['p:paragraph:16', 'paragraph'],
    ]);
    expect(pauses.every((p) => p.eventId === undefined)).toBe(true);

    // Each pause is emitted immediately before the anchored atom (first typing op for that atom).
    const indexOfOp = (id: string): number => simple.ops.findIndex((o) => o.id === id);
    expect(indexOfOp('p:comma:3')).toBe(indexOfOp('t:4') - 1);
    expect(indexOfOp('p:sentence:8')).toBe(indexOfOp('t:9') - 1);
    expect(indexOfOp('p:paragraph:16')).toBe(indexOfOp('t:16') - 1);
    // No pause at the very start or after the final atom.
    expect(simple.ops[0]!.kind).toBe('type');
    expect(simple.ops[simple.ops.length - 1]!.kind).toBe('type');

    // Delays come from the configured ranges * pauseScale.
    const comma = pauses.find((p) => p.reason === 'comma')!;
    const sentence = pauses.find((p) => p.reason === 'sentence')!;
    const paragraph = pauses.find((p) => p.reason === 'paragraph')!;
    expect(comma.delayMs).toBeGreaterThanOrEqual(timing.commaPauseMs.minMs);
    expect(comma.delayMs).toBeLessThanOrEqual(timing.commaPauseMs.maxMs);
    expect(sentence.delayMs).toBeGreaterThanOrEqual(timing.sentencePauseMs.minMs);
    expect(sentence.delayMs).toBeLessThanOrEqual(timing.sentencePauseMs.maxMs);
    expect(paragraph.delayMs).toBeGreaterThanOrEqual(timing.paragraphPauseMs.minMs);
    expect(paragraph.delayMs).toBeLessThanOrEqual(timing.paragraphPauseMs.maxMs);
  });

  it('does not stack sentence and paragraph pauses at a punctuation+newline boundary', () => {
    const plan = generatePlan({
      text: 'First sentence.\nSecond sentence!\n\nThird?',
      timing: quietTiming(),
      seed: 1,
    });
    assertPlanInvariants(plan);
    const pauses = plan.ops.filter((o): o is PauseOp => o.kind === 'pause');
    expect(pauses.map((p) => p.id)).toEqual(['p:paragraph:15', 'p:paragraph:32']);
    // Pause ids never repeat and adjacent pause ops never occur.
    expect(new Set(pauses.map((p) => p.id)).size).toBe(pauses.length);
    for (let i = 1; i < plan.ops.length; i++) {
      expect(plan.ops[i]!.kind === 'pause' && plan.ops[i - 1]!.kind === 'pause').toBe(false);
    }
  });

  it('keeps pause ids (and pinned pause values) stable when an unrelated event is toggled', () => {
    const structural = base.ops.filter((o): o is PauseOp => o.kind === 'pause' && !o.eventId);
    expect(structural.length).toBeGreaterThan(1);
    const rewind = base.events.find((e) => e.kind === 'rewind')!;
    const rewindPositions = rewind.opIds.map((id) => base.ops.findIndex((o) => o.id === id));
    const lastRewindPos = Math.max(...rewindPositions);
    // Choose a pause after the event (and one before it) to pin.
    const pauseAfter = structural.find((p) => base.ops.findIndex((o) => o.id === p.id) > lastRewindPos)!;
    const pauseBefore = structural.find((p) => base.ops.findIndex((o) => o.id === p.id) < Math.min(...rewindPositions))!;
    expect(pauseAfter).toBeDefined();
    expect(pauseBefore).toBeDefined();
    const pinValue = 777.25;

    const pinnedBase = generatePlan({
      text: MIXED_TEXT,
      timing,
      seed: 42,
      pins: { [pauseAfter.id]: pinValue, [pauseBefore.id]: 111 },
    });
    const pinnedToggled = generatePlan({
      text: MIXED_TEXT,
      timing,
      seed: 42,
      disabledEventIds: [rewind.id],
      pins: { [pauseAfter.id]: pinValue, [pauseBefore.id]: 111 },
    });
    assertPlanInvariants(pinnedBase);
    assertPlanInvariants(pinnedToggled);

    const structuralIds = (plan: Plan): string[] =>
      plan.ops.filter((o) => o.kind === 'pause' && !o.eventId).map((o) => o.id);
    expect(structuralIds(pinnedToggled)).toEqual(structuralIds(pinnedBase));

    for (const plan of [pinnedBase, pinnedToggled]) {
      const after = plan.ops.find((o) => o.id === pauseAfter.id) as PauseOp;
      const before = plan.ops.find((o) => o.id === pauseBefore.id) as PauseOp;
      expect(after.delayMs).toBe(pinValue);
      expect(after.pinned).toBe(true);
      expect(before.delayMs).toBe(111);
      expect(before.pinned).toBe(true);
    }

    // Notice pauses of unaffected events keep their ids as well.
    const other = base.events.find((e) => e.kind === 'rewind' && e.id !== rewind.id) ??
      base.events.find((e) => e.id !== rewind.id)!;
    expect(pinnedToggled.ops.some((o) => o.id === `${other.id}:notice` && o.kind === 'pause')).toBe(true);

    // In duration mode too, pins survive the toggle even though other delays re-solve.
    const durationTiming = cloneTiming({ ...timing, mode: 'duration', targetDurationMs: 30_000 });
    const dBase = generatePlan({
      text: MIXED_TEXT,
      timing: durationTiming,
      seed: 42,
      pins: { [pauseAfter.id]: pinValue },
    });
    const dToggled = generatePlan({
      text: MIXED_TEXT,
      timing: durationTiming,
      seed: 42,
      disabledEventIds: [rewind.id],
      pins: { [pauseAfter.id]: pinValue },
    });
    assertPlanInvariants(dBase);
    assertPlanInvariants(dToggled);
    for (const plan of [dBase, dToggled]) {
      const op = plan.ops.find((o) => o.id === pauseAfter.id) as PauseOp;
      expect(op.delayMs).toBe(pinValue);
      expect(op.pinned).toBe(true);
    }
  });

  it('applies pins exactly in wpm mode, excludes them from solving, and keeps them across retiming', () => {
    const structural = base.ops.filter((o): o is PauseOp => o.kind === 'pause' && !o.eventId);
    const target = structural[0]!;
    const pinValue = 1500.5;
    const pinned = generatePlan({
      text: MIXED_TEXT,
      timing,
      seed: 42,
      pins: { [target.id]: pinValue },
    });
    assertPlanInvariants(pinned);

    const pinnedOp = pinned.ops.find((o) => o.id === target.id) as PauseOp;
    expect(pinnedOp.delayMs).toBe(pinValue);
    expect(pinnedOp.pinned).toBe(true);
    expect(pinned.pins).toEqual({ [target.id]: pinValue });

    // Active ops are unaffected by a pause pin; the active target is still met.
    const activeOps = (plan: Plan): PlanOp[] => plan.ops.filter((o) => o.kind !== 'pause');
    expect(activeOps(pinned).map((o) => [o.id, o.delayMs])).toEqual(activeOps(base).map((o) => [o.id, o.delayMs]));
    expect(pinned.stats.activeWpm).toBeCloseTo(timing.targetWpm, 6);
    expect(pinned.stats.feasible).toBe(true);
    expect(pinned.stats.totalDelayMs - base.stats.totalDelayMs).toBeCloseTo(
      pinValue - target.delayMs,
      6,
    );
    expect(pinned.stats.feasibleMinMs - base.stats.feasibleMinMs).toBeCloseTo(
      pinValue - target.delayMs,
      6,
    );
    expect(pinned.stats.feasibleMaxMs - base.stats.feasibleMaxMs).toBeCloseTo(
      pinValue - target.delayMs,
      6,
    );

    // Pin other pauses to their base values: everything else stays identical.
    const otherPauses = structural.filter((p) => p.id !== target.id);
    const noopPins: Record<string, number> = { [target.id]: pinValue };
    for (const p of otherPauses) noopPins[p.id] = p.delayMs;
    const pinnedOthers = generatePlan({ text: MIXED_TEXT, timing, seed: 42, pins: noopPins });
    expect(activeOps(pinnedOthers).map((o) => [o.id, o.delayMs])).toEqual(
      activeOps(base).map((o) => [o.id, o.delayMs]),
    );

    // Survives retiming in wpm mode.
    const faster = generatePlan({
      text: MIXED_TEXT,
      timing: { ...timing, targetWpm: 100 },
      seed: 42,
      pins: { [target.id]: pinValue },
    });
    assertPlanInvariants(faster);
    expect((faster.ops.find((o) => o.id === target.id) as PauseOp).delayMs).toBe(pinValue);
    expect(faster.stats.activeWpm).toBeCloseTo(100, 6);

    // Survives retiming in duration mode, even though pauses normally rescale.
    for (const targetDurationMs of [25_000, 60_000, 110_000]) {
      const dPlan = generatePlan({
        text: MIXED_TEXT,
        timing: { ...timing, mode: 'duration', targetDurationMs },
        seed: 42,
        pins: { [target.id]: pinValue },
      });
      assertPlanInvariants(dPlan);
      const op = dPlan.ops.find((o) => o.id === target.id) as PauseOp;
      expect(op.delayMs).toBe(pinValue);
      expect(op.pinned).toBe(true);
      expect(dPlan.stats.feasible).toBe(true);
      expect(dPlan.stats.totalDelayMs).toBeCloseTo(targetDurationMs, 3);
    }
  });

  it('supports pinning type ops and flags infeasibility when pins alone break the target', () => {
    const typeOp = base.ops.find((o): o is TypeOp => o.kind === 'type' && o.role === 'target')!;
    const pinned = generatePlan({
      text: MIXED_TEXT,
      timing,
      seed: 42,
      pins: { [typeOp.id]: 900 },
    });
    assertPlanInvariants(pinned);
    const pinnedType = pinned.ops.find((o) => o.id === typeOp.id) as TypeOp;
    expect(pinnedType.delayMs).toBe(900);
    expect(pinnedType.pinned).toBe(true);
    expect(pinned.stats.feasible).toBe(true);
    expect(pinned.stats.activeWpm).toBeCloseTo(timing.targetWpm, 6);
    expect(pinned.stats.feasibleMinMs).toBeGreaterThan(base.stats.feasibleMinMs);

    // A pinned type op that alone exceeds the wpm active target makes wpm infeasible.
    const hugePin = generatePlan({
      text: MIXED_TEXT,
      timing,
      seed: 42,
      pins: { [typeOp.id]: 10_000_000 },
    });
    assertPlanInvariants(hugePin);
    expect((hugePin.ops.find((o) => o.id === typeOp.id) as TypeOp).delayMs).toBe(10_000_000);
    expect(hugePin.stats.feasible).toBe(false);
    expect(hugePin.stats.infeasibleReason).toMatch(/feasible minimum/i);
    expect(hugePin.stats.activeDelayMs).toBeGreaterThanOrEqual(10_000_000);
    expect(hugePin.stats.activeWpm).toBeLessThan(timing.targetWpm);
    const targetActiveMs = (hugePin.stats.chars * 12000) / timing.targetWpm;
    expect(hugePin.stats.feasibleMinMs - hugePin.stats.pauseDelayMs).toBeGreaterThan(targetActiveMs);
    expect(hugePin.stats.totalDelayMs).toBeCloseTo(hugePin.stats.feasibleMinMs, 3);
  });

  it('ignores pins for unknown op ids in the solve but snapshots them', () => {
    const plan = generatePlan({
      text: MIXED_TEXT,
      timing,
      seed: 42,
      pins: { 'ghost-op': 1234 },
    });
    assertPlanInvariants(plan);
    expect(plan.pins).toEqual({ 'ghost-op': 1234 });
    expect(plan.ops).toEqual(base.ops);
    expect(plan.events).toEqual(base.events);
    expect(plan.stats).toEqual(base.stats);
  });

  it('flags an infeasible duration target when pinned pauses alone exceed the target', () => {
    const durationTiming = cloneTiming({
      ...timing,
      mode: 'duration',
      targetDurationMs: 30_000,
    });
    const dBase = generatePlan({ text: MIXED_TEXT, timing: durationTiming, seed: 42 });
    assertPlanInvariants(dBase);
    expect(dBase.stats.feasible).toBe(true);
    const pause = dBase.ops.find((o): o is PauseOp => o.kind === 'pause')!;

    const pinValue = 40_000;
    const conflicted = generatePlan({
      text: MIXED_TEXT,
      timing: durationTiming,
      seed: 42,
      pins: { [pause.id]: pinValue },
    });
    assertPlanInvariants(conflicted);
    const pinnedOp = conflicted.ops.find((o) => o.id === pause.id) as PauseOp;
    expect(pinnedOp.delayMs).toBe(pinValue);
    expect(pinnedOp.pinned).toBe(true);
    expect(conflicted.stats.feasible).toBe(false);
    expect(conflicted.stats.infeasibleReason).toMatch(/shorter than the feasible minimum/i);
    expect(conflicted.stats.feasibleMinMs).toBeGreaterThanOrEqual(pinValue);
    expect(conflicted.stats.feasibleMaxMs).toBeGreaterThanOrEqual(conflicted.stats.feasibleMinMs);
    expect(conflicted.stats.totalDelayMs).toBeCloseTo(conflicted.stats.feasibleMinMs, 3);
    expect(conflicted.stats.totalDelayMs).toBeGreaterThan(durationTiming.targetDurationMs);
    // The pinned pause is excluded from scaling; all other delays stay at their minimum.
    for (const op of conflicted.ops) {
      if (op.id === pause.id) continue;
      if (op.kind === 'type') expect(op.delayMs).toBeCloseTo(durationTiming.activeDelayBoundsMs.minMs, 9);
      else if (op.kind === 'backspace') expect(op.delayMs).toBeCloseTo(durationTiming.backspaceIntervalMs.minMs, 9);
      else expect(op.delayMs).toBeCloseTo(0, 9);
    }
  });
});

describe('structural pause sampling', () => {
  it('scales every pause by pauseScale and samples from its configured range', () => {
    const text = 'One, two; three: four. Five! Six?\n\nSeven eight nine ten eleven twelve.';
    const timing = quietTiming({ pauseScale: 1, commaPauseMs: { minMs: 100, maxMs: 200 } });
    const base = generatePlan({ text, timing, seed: 4 });
    const doubled = generatePlan({
      text,
      timing: { ...timing, pauseScale: 2 },
      seed: 4,
    });
    assertPlanInvariants(base);
    assertPlanInvariants(doubled);

    const pauses = (plan: Plan): PauseOp[] =>
      plan.ops.filter((o): o is PauseOp => o.kind === 'pause');
    expect(pauses(base).length).toBeGreaterThan(3);
    expect(pauses(doubled).map((p) => p.id)).toEqual(pauses(base).map((p) => p.id));
    for (let i = 0; i < pauses(base).length; i++) {
      expect(pauses(doubled)[i]!.delayMs).toBeCloseTo(pauses(base)[i]!.delayMs * 2, 9);
    }
    for (const p of pauses(base)) {
      if (p.reason === 'comma') {
        expect(p.delayMs).toBeGreaterThanOrEqual(100);
        expect(p.delayMs).toBeLessThanOrEqual(200);
      }
    }
    expect(pauses(base).some((p) => p.reason === 'comma')).toBe(true);
    expect(pauses(base).some((p) => p.reason === 'sentence')).toBe(true);
    expect(pauses(base).some((p) => p.reason === 'paragraph')).toBe(true);

    // Notice pauses sample detectionDelayMs * pauseScale.
    const withEvents = generatePlan({
      text: MIXED_TEXT,
      timing: eventfulTiming({ pauseScale: 1.5 }),
      seed: 42,
    });
    const notices = withEvents.ops.filter(
      (o): o is PauseOp => o.kind === 'pause' && o.reason === 'notice',
    );
    expect(notices.length).toBeGreaterThan(0);
    for (const n of notices) {
      expect(n.delayMs).toBeGreaterThanOrEqual(withEvents.timing.detectionDelayMs.minMs * 1.5);
      expect(n.delayMs).toBeLessThanOrEqual(withEvents.timing.detectionDelayMs.maxMs * 1.5);
    }
  });
});

describe('timing modes and solvers', () => {
  const TEXT = ('The quick brown fox jumps over the lazy dog. ' + 'Pack my box with five dozen liquor jugs! ').repeat(6);
  const baseQuiet = quietTiming();

  it('wpm mode hits feasible active speed targets and reports consistent stats', () => {
    for (const targetWpm of [36, 62, 100]) {
      const timing = cloneTiming({ ...baseQuiet, targetWpm });
      const plan = generatePlan({ text: TEXT, timing, seed: 7 });
      assertPlanInvariants(plan);
      expect(plan.stats.feasible).toBe(true);
      expect(plan.stats.infeasibleReason).toBeUndefined();
      expect(Math.abs(plan.stats.activeWpm - targetWpm) / targetWpm).toBeLessThan(1e-6);
      expect(plan.stats.wallWpm).toBeLessThan(plan.stats.activeWpm);
      expect(plan.stats.feasibleMinMs).toBeLessThan(plan.stats.totalDelayMs);
      expect(plan.stats.feasibleMaxMs).toBeGreaterThan(plan.stats.totalDelayMs);
      // Pauses keep their sampled raw delays in wpm mode, independent of target speed.
      const slow = generatePlan({ text: TEXT, timing: cloneTiming({ ...baseQuiet, targetWpm: 30 }), seed: 7 });
      const pausesOf = (p: Plan): Array<[string, number]> =>
        p.ops.filter((o) => o.kind === 'pause').map((o) => [o.id, o.delayMs]);
      expect(pausesOf(plan)).toEqual(pausesOf(slow));
    }
  });

  it('wpm mode supports very fast targets up to 2,000 WPM', () => {
    for (const targetWpm of [350, 1000, 2000]) {
      const timing = cloneTiming({ ...baseQuiet, targetWpm });
      const plan = generatePlan({ text: TEXT, timing, seed: 7 });
      assertPlanInvariants(plan);
      expect(plan.stats.feasible).toBe(true);
      expect(plan.stats.infeasibleReason).toBeUndefined();
      expect(Math.abs(plan.stats.activeWpm - targetWpm) / targetWpm).toBeLessThan(1e-6);
      for (const op of plan.ops) {
        if (op.kind === 'type') {
          expect(op.delayMs).toBeGreaterThanOrEqual(timing.activeDelayBoundsMs.minMs - 1e-9);
          expect(op.delayMs).toBeLessThanOrEqual(timing.activeDelayBoundsMs.maxMs + 1e-9);
        } else if (op.kind === 'backspace') {
          expect(op.delayMs).toBeGreaterThanOrEqual(timing.backspaceIntervalMs.minMs - 1e-9);
        }
      }
    }
  });

  it('turbo and warp presets produce feasible, fast plans with events enabled', () => {
    const sample = 'Pack my box with five dozen liquor jugs and then let Typegait type every word back exactly as planned.';
    const byId = Object.fromEntries(PROFILE_PRESETS.map((preset) => [preset.id, preset.timing]));
    for (const id of ['fast', 'turbo', 'warp'] as const) {
      const timing = byId[id]!;
      const plan = generatePlan({ text: sample, timing, seed: 42 });
      assertPlanInvariants(plan, sample);
      expect(plan.stats.feasible).toBe(true);
      expect(Math.abs(plan.stats.activeWpm - timing.targetWpm) / timing.targetWpm).toBeLessThan(1e-6);
    }
    expect(byId.warp!.targetWpm).toBeGreaterThanOrEqual(1000);
  });

  it('wpm mode respects bounds and includes pins in feasibility bounds', () => {
    const timing = cloneTiming({ ...baseQuiet, targetWpm: 60 });
    const plan = generatePlan({ text: TEXT, timing, seed: 2 });
    assertPlanInvariants(plan);
    for (const op of plan.ops) {
      if (op.kind === 'type') {
        expect(op.delayMs).toBeGreaterThanOrEqual(timing.activeDelayBoundsMs.minMs - 1e-9);
        expect(op.delayMs).toBeLessThanOrEqual(timing.activeDelayBoundsMs.maxMs + 1e-9);
      } else if (op.kind === 'backspace') {
        expect(op.delayMs).toBeGreaterThanOrEqual(timing.backspaceIntervalMs.minMs - 1e-9);
        expect(op.delayMs).toBeLessThanOrEqual(timing.backspaceIntervalMs.maxMs + 1e-9);
      }
    }
    const typeCount = plan.ops.filter((o) => o.kind === 'type').length;
    const bsCount = plan.ops.filter((o) => o.kind === 'backspace').length;
    expect(plan.stats.feasibleMinMs).toBeCloseTo(
      typeCount * timing.activeDelayBoundsMs.minMs +
        bsCount * timing.backspaceIntervalMs.minMs +
        plan.stats.pauseDelayMs,
      6,
    );
    expect(plan.stats.feasibleMaxMs).toBeCloseTo(
      typeCount * timing.activeDelayBoundsMs.maxMs +
        bsCount * timing.backspaceIntervalMs.maxMs +
        plan.stats.pauseDelayMs,
      6,
    );
  });

  it('duration mode hits the total delay target by scaling all unpinned ops with one factor', () => {
    for (const targetDurationMs of [30_000, 90_000]) {
      const timing = cloneTiming({ ...baseQuiet, mode: 'duration', targetDurationMs });
      const plan = generatePlan({ text: TEXT, timing, seed: 7 });
      assertPlanInvariants(plan);
      expect(plan.stats.feasible).toBe(true);
      expect(plan.stats.infeasibleReason).toBeUndefined();
      expect(Math.abs(plan.stats.totalDelayMs - targetDurationMs) / targetDurationMs).toBeLessThan(1e-6);
      expect(plan.stats.wallWpm).toBeCloseTo((plan.stats.chars / 5) / (targetDurationMs / 60000), 6);
      expect(plan.stats.activeWpm).toBeCloseTo(
        (plan.stats.chars / 5) / (plan.stats.activeDelayMs / 60000),
        6,
      );
      for (const op of plan.ops) {
        if (op.kind === 'type') {
          expect(op.delayMs).toBeGreaterThanOrEqual(timing.activeDelayBoundsMs.minMs - 1e-9);
          expect(op.delayMs).toBeLessThanOrEqual(timing.activeDelayBoundsMs.maxMs + 1e-9);
        } else if (op.kind === 'backspace') {
          expect(op.delayMs).toBeGreaterThanOrEqual(timing.backspaceIntervalMs.minMs - 1e-9);
          expect(op.delayMs).toBeLessThanOrEqual(timing.backspaceIntervalMs.maxMs + 1e-9);
        } else {
          expect(op.delayMs).toBeGreaterThanOrEqual(-1e-9);
        }
      }
    }
  });

  it('duration mode can shrink pauses toward zero near the feasible minimum', () => {
    const probe = generatePlan({
      text: TEXT,
      timing: cloneTiming({ ...baseQuiet, mode: 'duration', targetDurationMs: 5000 }),
      seed: 11,
    });
    const target = probe.stats.feasibleMinMs + 0.5;
    const plan = generatePlan({
      text: TEXT,
      timing: cloneTiming({ ...baseQuiet, mode: 'duration', targetDurationMs: target }),
      seed: 11,
    });
    assertPlanInvariants(plan);
    expect(plan.stats.feasible).toBe(true);
    expect(plan.stats.totalDelayMs).toBeCloseTo(target, 4);
    // Near the minimum, pauses are almost fully collapsed.
    expect(plan.stats.pauseDelayMs).toBeGreaterThanOrEqual(0);
    expect(plan.stats.pauseDelayMs).toBeLessThanOrEqual(1);
    for (const op of plan.ops) {
      if (op.kind === 'pause') expect(op.delayMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('wpm mode flags too-fast targets as infeasible and returns the closest feasible plan', () => {
    const timing = cloneTiming({
      ...baseQuiet,
      targetWpm: 160,
      activeDelayBoundsMs: { minMs: 80, maxMs: 150 },
    });
    const plan = generatePlan({ text: TEXT, timing, seed: 4 });
    assertPlanInvariants(plan);
    expect(plan.stats.feasible).toBe(false);
    expect(plan.stats.infeasibleReason).toMatch(/feasible minimum/i);
    expect(plan.stats.infeasibleReason).toMatch(/active/i);
    expect(plan.stats.activeWpm).toBeLessThan(160);
    expect(plan.stats.totalDelayMs).toBeCloseTo(plan.stats.feasibleMinMs, 3);
    for (const op of plan.ops) {
      if (op.kind === 'type') expect(op.delayMs).toBeCloseTo(80, 9);
      else if (op.kind === 'backspace') {
        expect(op.delayMs).toBeCloseTo(timing.backspaceIntervalMs.minMs, 9);
      }
    }
    const targetActiveMs = (plan.stats.chars * 12000) / 160;
    expect(plan.stats.feasibleMinMs).toBeGreaterThan(targetActiveMs);
  });

  it('wpm mode flags too-slow targets as infeasible and returns the closest feasible plan', () => {
    const timing = cloneTiming({
      ...baseQuiet,
      targetWpm: 10,
    });
    const plan = generatePlan({ text: TEXT, timing, seed: 4 });
    assertPlanInvariants(plan);
    expect(plan.stats.feasible).toBe(false);
    expect(plan.stats.infeasibleReason).toMatch(/feasible maximum/i);
    expect(plan.stats.activeWpm).toBeGreaterThan(10);
    expect(plan.stats.totalDelayMs).toBeCloseTo(plan.stats.feasibleMaxMs, 3);
    for (const op of plan.ops) {
      if (op.kind === 'type') {
        expect(op.delayMs).toBeCloseTo(timing.activeDelayBoundsMs.maxMs, 9);
      } else if (op.kind === 'backspace') {
        expect(op.delayMs).toBeCloseTo(timing.backspaceIntervalMs.maxMs, 9);
      }
    }
    const targetActiveMs = (plan.stats.chars * 12000) / 10;
    expect(plan.stats.feasibleMaxMs).toBeLessThan(targetActiveMs);
  });

  it('duration mode clamps below the feasible minimum and flags infeasible', () => {
    const timing = cloneTiming({ ...baseQuiet, mode: 'duration', targetDurationMs: 500 });
    const plan = generatePlan({ text: TEXT, timing, seed: 4 });
    assertPlanInvariants(plan);
    expect(plan.stats.feasible).toBe(false);
    expect(plan.stats.infeasibleReason).toMatch(/shorter than the feasible minimum/i);
    expect(plan.stats.totalDelayMs).toBeCloseTo(plan.stats.feasibleMinMs, 3);
    expect(plan.stats.feasibleMinMs).toBeGreaterThan(500);
    expect(plan.stats.feasibleMinMs).toBeLessThan(plan.stats.feasibleMaxMs);
    for (const op of plan.ops) {
      if (op.kind === 'type') expect(op.delayMs).toBeCloseTo(timing.activeDelayBoundsMs.minMs, 9);
      else if (op.kind === 'pause') expect(op.delayMs).toBeCloseTo(0, 9);
    }
  });

  it('duration mode clamps above the feasible maximum and flags infeasible', () => {
    const timing = cloneTiming({ ...baseQuiet, mode: 'duration', targetDurationMs: 3_600_000 });
    const plan = generatePlan({ text: TEXT, timing, seed: 4 });
    assertPlanInvariants(plan);
    expect(plan.stats.feasible).toBe(false);
    expect(plan.stats.infeasibleReason).toMatch(/longer than the feasible maximum/i);
    expect(plan.stats.totalDelayMs).toBeCloseTo(plan.stats.feasibleMaxMs, 3);
    expect(plan.stats.feasibleMaxMs).toBeLessThan(3_600_000);
    for (const op of plan.ops) {
      if (op.kind === 'type') expect(op.delayMs).toBeCloseTo(timing.activeDelayBoundsMs.maxMs, 9);
      else if (op.kind === 'backspace') {
        expect(op.delayMs).toBeCloseTo(timing.backspaceIntervalMs.maxMs, 9);
      }
    }
  });

  it('feasible bounds bracket the target and every feasible target inside them is reachable', () => {
    const timing = cloneTiming({ ...baseQuiet, mode: 'duration', targetDurationMs: 50_000 });
    const probe = generatePlan({ text: TEXT, timing, seed: 9 });
    assertPlanInvariants(probe);
    expect(probe.stats.feasible).toBe(true);
    expect(probe.stats.feasibleMinMs).toBeLessThan(50_000);
    expect(probe.stats.feasibleMaxMs).toBeGreaterThan(50_000);
    expect(probe.stats.totalDelayMs).toBeCloseTo(50_000, 3);

    for (const fraction of [0, 0.1, 0.5, 0.9, 1]) {
      const target = probe.stats.feasibleMinMs + fraction * (probe.stats.feasibleMaxMs - probe.stats.feasibleMinMs);
      const plan = generatePlan({
        text: TEXT,
        timing: { ...timing, targetDurationMs: target },
        seed: 9,
      });
      assertPlanInvariants(plan);
      expect(plan.stats.feasible).toBe(true);
      expect(plan.stats.feasibleMinMs).toBeCloseTo(probe.stats.feasibleMinMs, 6);
      expect(plan.stats.feasibleMaxMs).toBeCloseTo(probe.stats.feasibleMaxMs, 6);
      expect(plan.stats.totalDelayMs).toBeCloseTo(target, 3);
    }
  });

  it('extends the duration feasible maximum for pauses beyond raw (up to 5x) when slowing down', () => {
    const timing = cloneTiming({
      ...baseQuiet,
      mode: 'duration',
      targetDurationMs: 10_000,
      pauseScale: 1,
      commaPauseMs: { minMs: 100, maxMs: 100 },
      sentencePauseMs: { minMs: 100, maxMs: 100 },
      paragraphPauseMs: { minMs: 100, maxMs: 100 },
    });
    const probe = generatePlan({ text: TEXT, timing, seed: 6 });
    const pauses = probe.ops.filter((o) => o.kind === 'pause').length;
    const types = probe.ops.filter((o) => o.kind === 'type').length;
    expect(pauses).toBeGreaterThan(0);
    expect(probe.stats.feasibleMaxMs).toBeCloseTo(
      types * timing.activeDelayBoundsMs.maxMs + pauses * 100 * 5,
      6,
    );
  });
});

describe('high-speed human rhythm variance', () => {
  const TEXT = 'Pack my box with five dozen liquor jugs and then let Typegait type every word back exactly as planned. '.repeat(3);
  const quiet = cloneTiming({
    mistakeRatePer100Chars: 0,
    rewriteRatePer100Words: 0,
    distractionRatePer100Words: 0,
  });

  function typeDelays(wpm: number): number[] {
    const plan = generatePlan({
      text: TEXT,
      timing: { ...quiet, mode: 'wpm', targetWpm: wpm, pauseScale: 0.25 },
      seed: 7,
    });
    expect(plan.stats.feasible).toBe(true);
    expect(replayPlan(plan)).toBe(plan.text);
    return plan.ops.filter((op) => op.kind === 'type').map((op) => op.delayMs);
  }

  function coefficientOfVariation(values: readonly number[]): number {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
    return Math.sqrt(variance) / mean;
  }

  it('keeps noticeable jitter at 1,000, 2,000, 6,000 and 10,000 WPM', () => {
    for (const wpm of [1_000, 2_000, 6_000, 10_000]) {
      const delays = typeDelays(wpm);
      expect(delays.length).toBeGreaterThan(300);
      expect(new Set(delays).size).toBeGreaterThan(100);
      expect(Math.min(...delays)).toBeGreaterThan(0);
      expect(Math.max(...delays)).toBeGreaterThan(Math.min(...delays) * 1.4);
      // Even with rounding to 0.1 ms at 10,000 WPM, variation stays visible.
      expect(coefficientOfVariation(delays)).toBeGreaterThan(0.05);
    }
  });

  it('has far more delay variance than a robotic constant interval at 6,000 WPM', () => {
    const delays = typeDelays(6_000);
    const mean = delays.reduce((a, b) => a + b, 0) / delays.length;
    expect(coefficientOfVariation(delays)).toBeGreaterThan(0.18);
    expect(Math.min(...delays)).toBeLessThan(mean * 0.8);
    expect(Math.max(...delays)).toBeGreaterThan(mean * 1.5);
    expect(delays.some((d) => Math.abs(d - mean) > mean * 0.35)).toBe(true);
  });

  it('samples a different rhythm for different seeds at the same high speed', () => {
    const timing = { ...quiet, mode: 'wpm' as const, targetWpm: 6_000, pauseScale: 0.25 };
    const a = generatePlan({ text: TEXT, timing, seed: 1 });
    const b = generatePlan({ text: TEXT, timing, seed: 2 });
    const da = a.ops.filter((op) => op.kind === 'type').map((op) => op.delayMs);
    const db = b.ops.filter((op) => op.kind === 'type').map((op) => op.delayMs);
    expect(da).not.toEqual(db);
    const meanA = da.reduce((x, y) => x + y, 0) / da.length;
    const meanB = db.reduce((x, y) => x + y, 0) / db.length;
    expect(meanA).toBeCloseTo(meanB, 1);
    expect(a.stats.totalDelayMs).toBeGreaterThan(0);
  });

  it('generates exact replayable plans with the Lightspeed preset', () => {
    const preset = PROFILE_PRESETS.find((p) => p.id === 'lightspeed')!;
    expect(preset.timing.targetWpm).toBeGreaterThan(2_000);
    expect(preset.timing.lockKeyboard).toBe(true);
    const plan = generatePlan({ text: TEXT, timing: preset.timing, seed: 11 });
    expect(plan.stats.feasible).toBe(true);
    expect(replayPlan(plan)).toBe(plan.text);
    expect(validatePlan(plan).errors).toEqual([]);
    // Target WPM is measured over active typing time (12000 ms per word).
    const activeWpm = (plan.stats.chars / 5) / (plan.stats.activeDelayMs / 60_000);
    expect(activeWpm).toBeGreaterThan(2_500);
  });
});

describe('Instant mode', () => {
  it('keeps the full plan but sets every delay to zero', () => {
    const preset = PROFILE_PRESETS.find((p) => p.id === 'instant');
    expect(preset).toBeDefined();
    expect(preset!.label).toBe('Instant');
    expect(preset!.timing.instant).toBe(true);
    expect(getTimingIssues(preset!.timing)).toEqual([]);

    for (const seed of [0, 7, 42]) {
      const plan = generatePlan({ text: MIXED_TEXT, timing: preset!.timing, seed });
      assertPlanInvariants(plan, normalizeInput(MIXED_TEXT).text);
      expect(plan.timing.instant).toBe(true);
      expect(plan.stats.feasible).toBe(true);
      expect(plan.stats.feasibleMinMs).toBe(0);
      expect(plan.stats.feasibleMaxMs).toBe(0);
      expect(plan.stats.totalDelayMs).toBe(0);
      expect(plan.ops.every((op) => op.delayMs === 0)).toBe(true);
      // Human shape survives: slips, rewinds and pauses are all still planned.
      expect(plan.events.length).toBeGreaterThan(0);
      expect(plan.stats.pauseOps).toBeGreaterThan(0);
      expect(plan.stats.mistakes + plan.stats.rewinds).toBeGreaterThan(0);
    }
  });

  it('ignores pins and duration/WPM targets while still replaying exactly', () => {
    const instant = cloneTiming({ ...DEFAULT_TIMING, instant: true, mode: 'duration', targetDurationMs: 500 });
    const base = generatePlan({ text: 'Pin a pause, then keep typing.', timing: instant, seed: 3 });
    const pauseOp = base.ops.find((op) => op.kind === 'pause');
    expect(pauseOp).toBeDefined();
    const pinned = generatePlan({
      text: 'Pin a pause, then keep typing.',
      timing: instant,
      seed: 3,
      pins: { [pauseOp!.id]: 5_000 },
    });
    assertPlanInvariants(pinned, base.text);
    expect(pinned.ops.every((op) => op.delayMs === 0 && op.pinned !== true)).toBe(true);
    expect(pinned.stats.totalDelayMs).toBe(0);
    expect(pinned.stats.feasible).toBe(true);
  });

  it('produces the same deterministic text and event set with instant on or off', () => {
    const base = cloneTiming({ targetWpm: 62 });
    const instant = cloneTiming({ ...base, instant: true });
    const normal = generatePlan({ text: MIXED_TEXT, timing: base, seed: 11 });
    const fast = generatePlan({ text: MIXED_TEXT, timing: instant, seed: 11 });
    expect(fast.ops.map((op) => op.id)).toEqual(normal.ops.map((op) => op.id));
    expect(fast.ops.map((op) => op.kind)).toEqual(normal.ops.map((op) => op.kind));
    expect(fast.events).toEqual(normal.events);
  });

  it('rejects a non-boolean instant flag', () => {
    expect(getTimingIssues({ ...DEFAULT_TIMING, instant: 'yes' as unknown as boolean }).join(' ')).toMatch(
      /instant/i,
    );
    expect(getTimingIssues(cloneTiming({ ...DEFAULT_TIMING, instant: true }))).toEqual([]);
    expect(getTimingIssues(cloneTiming({ ...DEFAULT_TIMING, instant: false }))).toEqual([]);
    const off = generatePlan({ text: 'Hi', timing: cloneTiming({ ...DEFAULT_TIMING, instant: false }), seed: 1 });
    expect(off.timing.instant).toBeUndefined();
    const on = generatePlan({ text: 'Hi', timing: cloneTiming({ ...DEFAULT_TIMING, instant: true }), seed: 1 });
    expect(on.timing.instant).toBe(true);
  });
});

describe('performance smoke', () => {
  it('generates a 10k-character plan quickly', () => {
    const base =
      'The quick brown fox jumps over the lazy dog, and then it runs into the forest. It was a bright cold day in April. ';
    const text = base.repeat(Math.ceil(10_000 / base.length)).slice(0, 10_000);
    expect(text.length).toBe(10_000);
    const timing = cloneTiming({
      mistakeRatePer100Chars: 4,
      rewriteRatePer100Words: 6,
      distractionRatePer100Words: 2,
    });
    const start = performance.now();
    const plan = generatePlan({ text, timing, seed: 5 });
    const elapsed = performance.now() - start;
    expect(plan.text.length).toBe(10_000);
    expect(replayPlan(plan)).toBe(plan.text);
    expect(validatePlan(plan).ok).toBe(true);
    expect(plan.events.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(500);
  });
});
