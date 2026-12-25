import { describe, expect, it } from 'vitest';
import {
  ALGORITHM_VERSION,
  DEFAULT_TIMING,
  ENGINE_VERSION,
  MAX_INPUT_CHARS,
  PROFILE_PRESETS,
  countTextStats,
  getTimingIssues,
  normalizeInput,
} from '../../src/core';
import type { TimingConfig } from '../../src/core';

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

describe('constants and presets', () => {
  it('exports version strings and the input limit', () => {
    expect(typeof ENGINE_VERSION).toBe('string');
    expect(ENGINE_VERSION.length).toBeGreaterThan(0);
    expect(typeof ALGORITHM_VERSION).toBe('string');
    expect(ALGORITHM_VERSION.length).toBeGreaterThan(0);
    expect(MAX_INPUT_CHARS).toBe(50_000);
  });

  it('provides at least three distinct valid profile presets', () => {
    expect(Array.isArray(PROFILE_PRESETS)).toBe(true);
    expect(PROFILE_PRESETS.length).toBeGreaterThanOrEqual(3);
    const ids = PROFILE_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const required of [
      'casual',
      'average',
      'fast',
      'turbo',
      'warp',
      'lightspeed',
      'instant',
      'careful',
      'distracted',
    ] as const) {
      expect(ids).toContain(required);
    }
    for (const preset of PROFILE_PRESETS) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(getTimingIssues(preset.timing)).toEqual([]);
    }
  });

  it('makes the presets feel distinct', () => {
    const byId = Object.fromEntries(PROFILE_PRESETS.map((p) => [p.id, p.timing]));
    const careful = byId.careful!;
    const average = byId.average!;
    const fast = byId.fast!;
    const casual = byId.casual!;
    const distracted = byId.distracted!;
    const turbo = byId.turbo!;
    const warp = byId.warp!;
    const lightspeed = byId.lightspeed!;

    expect(careful.targetWpm).toBeLessThan(average.targetWpm);
    expect(average.targetWpm).toBeLessThan(fast.targetWpm);
    expect(fast.targetWpm).toBeLessThan(turbo.targetWpm);
    expect(turbo.targetWpm).toBeLessThan(warp.targetWpm);
    expect(warp.targetWpm).toBe(1000);
    expect(lightspeed.targetWpm).toBeGreaterThan(warp.targetWpm);
    expect(lightspeed.targetWpm).toBeGreaterThan(2_000);
    expect(lightspeed.mistakeRatePer100Chars).toBeLessThan(warp.mistakeRatePer100Chars);
    expect(distracted.targetWpm).toBeLessThan(average.targetWpm);

    expect(careful.mistakeRatePer100Chars).toBeLessThan(average.mistakeRatePer100Chars);
    expect(distracted.mistakeRatePer100Chars).toBeGreaterThan(average.mistakeRatePer100Chars);
    expect(distracted.rewriteRatePer100Words).toBeGreaterThan(average.rewriteRatePer100Words);
    expect(distracted.pauseScale).toBeGreaterThan(average.pauseScale);
    expect(careful.pauseScale).toBeLessThan(average.pauseScale);
    expect(casual.pauseScale).toBeGreaterThan(average.pauseScale);
    expect(distracted.distractionRatePer100Words).toBeGreaterThan(casual.distractionRatePer100Words);

    const instant = byId.instant!;
    expect(instant.instant).toBe(true);
    expect(instant.targetWpm).toBe(10_000);
    expect(lightspeed.instant).toBeUndefined();
  });

  it('DEFAULT_TIMING is valid and not shared with preset timing objects', () => {
    expect(getTimingIssues(DEFAULT_TIMING)).toEqual([]);
    const average = PROFILE_PRESETS.find((p) => p.id === 'average')!;
    expect(average.timing).not.toBe(DEFAULT_TIMING);
    expect(average.timing.activeDelayBoundsMs).not.toBe(DEFAULT_TIMING.activeDelayBoundsMs);
    expect(average.timing).toEqual(DEFAULT_TIMING);
  });
});

describe('normalizeInput', () => {
  it('normalizes CRLF and lone CR to LF and warns about newlines', () => {
    const result = normalizeInput('hello\r\nworld\r!');
    expect(result.text).toBe('hello\nworld\n!');
    expect(result.warnings.some((w) => /line break/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /trailing newline/i.test(w))).toBe(false);
  });

  it('preserves every other character exactly', () => {
    const raw = '  Café\tnaïve 😀 e\u0301 你好\u00a0end';
    const result = normalizeInput(raw);
    expect(result.text).toBe(raw);
    expect(result.warnings.some((w) => /tab/i.test(w))).toBe(true);
  });

  it('warns for trailing newline and tabs', () => {
    const result = normalizeInput('line\twith tab\n');
    expect(result.text).toBe('line\twith tab\n');
    expect(result.warnings.some((w) => /tab/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /newline|line break/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /trailing newline/i.test(w))).toBe(true);
  });

  it('rejects empty text with a clear error', () => {
    expect(() => normalizeInput('')).toThrow(/empty/i);
  });

  it('allows all-whitespace text with a warning', () => {
    const spaces = normalizeInput('   ');
    expect(spaces.text).toBe('   ');
    expect(spaces.warnings.length).toBeGreaterThan(0);
    expect(spaces.warnings.some((w) => /whitespace/i.test(w))).toBe(true);

    const mixed = normalizeInput('\n\n\t ');
    expect(mixed.text).toBe('\n\n\t ');
    expect(mixed.warnings.some((w) => /whitespace/i.test(w))).toBe(true);
  });

  it('rejects NUL characters', () => {
    expect(() => normalizeInput('ab\u0000cd')).toThrow(/NUL/i);
    expect(() => normalizeInput('\r\n\u0000')).toThrow(/NUL/i);
  });

  it('enforces MAX_INPUT_CHARS after normalization', () => {
    const exact = 'a'.repeat(MAX_INPUT_CHARS);
    expect(normalizeInput(exact).text.length).toBe(MAX_INPUT_CHARS);

    const tooLong = 'a'.repeat(MAX_INPUT_CHARS + 1);
    expect(() => normalizeInput(tooLong)).toThrow(new RegExp(String(MAX_INPUT_CHARS)));

    // 25,000 CRLF pairs normalize to exactly 50,000 characters.
    const crlf = 'a\r\n'.repeat(25_000);
    const normalized = normalizeInput(crlf);
    expect(normalized.text.length).toBe(MAX_INPUT_CHARS);
    expect(normalized.text.includes('\r')).toBe(false);
  });

  it('does not mutate and is deterministic', () => {
    const input = 'abc\r\ndef';
    const first = normalizeInput(input);
    const second = normalizeInput(input);
    expect(second).toEqual(first);
    expect(input).toBe('abc\r\ndef');
  });

  it('rejects non-string input at runtime', () => {
    expect(() => normalizeInput(undefined as unknown as string)).toThrow(/string/i);
  });
});

describe('countTextStats', () => {
  it('counts ASCII text', () => {
    expect(countTextStats('Hello world')).toEqual({
      chars: 11,
      graphemes: 11,
      words: 2,
      lines: 1,
      hasTabs: false,
      hasNewlines: false,
      trailingNewline: false,
    });
  });

  it('counts punctuation, newlines and trailing newlines', () => {
    expect(countTextStats('Hello, world!\n')).toEqual({
      chars: 14,
      graphemes: 14,
      words: 2,
      lines: 2,
      hasTabs: false,
      hasNewlines: true,
      trailingNewline: true,
    });
  });

  it('counts words with apostrophes and tabs', () => {
    const stats = countTextStats("a\tb don't stop");
    expect(stats.chars).toBe(14);
    expect(stats.words).toBe(4);
    expect(stats.hasTabs).toBe(true);
    expect(stats.hasNewlines).toBe(false);
    expect(stats.lines).toBe(1);
  });

  it('treats grapheme clusters as single graphemes', () => {
    const accented = countTextStats('e\u0301');
    expect(accented.chars).toBe(2);
    expect(accented.graphemes).toBe(1);
    expect(accented.words).toBe(1);

    const family = '👨‍👩‍👧‍👦';
    expect(family.length).toBe(11);
    const emoji = countTextStats(`${family} hi`);
    expect(emoji.chars).toBe(14);
    expect(emoji.graphemes).toBe(4);
    expect(emoji.words).toBe(1);
  });

  it('counts CJK words and CRLF lines', () => {
    const cjk = countTextStats('你好 世界');
    expect(cjk.graphemes).toBe(5);
    expect(cjk.words).toBe(2);

    expect(countTextStats('a\r\nb')).toEqual({
      chars: 4,
      graphemes: 3,
      words: 2,
      lines: 2,
      hasTabs: false,
      hasNewlines: true,
      trailingNewline: false,
    });
    expect(countTextStats('a\r\n').trailingNewline).toBe(true);
    expect(countTextStats('a\r\n').lines).toBe(2);
  });

  it('returns zeros for empty text and handles whitespace-only text', () => {
    expect(countTextStats('')).toEqual({
      chars: 0,
      graphemes: 0,
      words: 0,
      lines: 0,
      hasTabs: false,
      hasNewlines: false,
      trailingNewline: false,
    });
    const spaces = countTextStats('   ');
    expect(spaces.chars).toBe(3);
    expect(spaces.graphemes).toBe(3);
    expect(spaces.words).toBe(0);
    expect(spaces.lines).toBe(1);
  });
});

describe('getTimingIssues', () => {
  it('accepts the default timing and boundary values', () => {
    expect(getTimingIssues(DEFAULT_TIMING)).toEqual([]);
    expect(
      getTimingIssues(
        cloneTiming({
          targetWpm: 10,
          targetDurationMs: 500,
          countdownSec: 0,
          mistakeRatePer100Chars: 0,
          rewriteRatePer100Words: 0,
          immediateCorrectionRatio: 0,
          rhythmVariation: 0,
          pauseScale: 0.25,
          punctuationSlowdown: 1,
          distractionRatePer100Words: 0,
        }),
      ),
    ).toEqual([]);
    expect(
      getTimingIssues(
        cloneTiming({
          targetWpm: 10_000,
          targetDurationMs: 3_600_000,
          countdownSec: 15,
          mistakeRatePer100Chars: 10,
          rewriteRatePer100Words: 20,
          immediateCorrectionRatio: 1,
          rhythmVariation: 1,
          pauseScale: 2,
          punctuationSlowdown: 3,
          distractionRatePer100Words: 50,
          activeDelayBoundsMs: { minMs: 1, maxMs: 5000 },
          backspaceIntervalMs: { minMs: 1, maxMs: 5000 },
          detectionDelayMs: { minMs: 0, maxMs: 30_000 },
          commaPauseMs: { minMs: 0, maxMs: 60_000 },
          sentencePauseMs: { minMs: 0, maxMs: 60_000 },
          paragraphPauseMs: { minMs: 0, maxMs: 60_000 },
          distractionPauseMs: { minMs: 0, maxMs: 600_000 },
        }),
      ),
    ).toEqual([]);
  });

  it('rejects an invalid mode', () => {
    const issues = getTimingIssues(cloneTiming({ mode: 'turbo' as unknown as TimingConfig['mode'] }));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join(' ')).toMatch(/mode/);
  });

  const scalarCases: Array<[keyof TimingConfig, number, RegExp]> = [
    ['targetWpm', 5, /targetWpm/],
    ['targetWpm', 9.99, /targetWpm/],
    ['targetWpm', 10001, /targetWpm/],
    ['targetWpm', 10_000.01, /targetWpm/],
    ['targetWpm', Number.NaN, /targetWpm/],
    ['targetDurationMs', 100, /targetDurationMs/],
    ['targetDurationMs', 4_000_000, /targetDurationMs/],
    ['countdownSec', -1, /countdownSec/],
    ['countdownSec', 16, /countdownSec/],
    ['mistakeRatePer100Chars', -0.1, /mistakeRatePer100Chars/],
    ['mistakeRatePer100Chars', 11, /mistakeRatePer100Chars/],
    ['rewriteRatePer100Words', -1, /rewriteRatePer100Words/],
    ['rewriteRatePer100Words', 21, /rewriteRatePer100Words/],
    ['immediateCorrectionRatio', -0.01, /immediateCorrectionRatio/],
    ['immediateCorrectionRatio', 1.01, /immediateCorrectionRatio/],
    ['rhythmVariation', -0.01, /rhythmVariation/],
    ['rhythmVariation', 1.5, /rhythmVariation/],
    ['pauseScale', 0.1, /pauseScale/],
    ['pauseScale', 2.5, /pauseScale/],
    ['punctuationSlowdown', 0.5, /punctuationSlowdown/],
    ['punctuationSlowdown', 4, /punctuationSlowdown/],
    ['distractionRatePer100Words', -1, /distractionRatePer100Words/],
    ['distractionRatePer100Words', 100, /distractionRatePer100Words/],
    ['targetDurationMs', Number.POSITIVE_INFINITY, /targetDurationMs/],
  ];

  it.each(scalarCases)('reports out-of-range %s = %s', (field, value, pattern) => {
    const timing = cloneTiming({ [field]: value } as Partial<TimingConfig>);
    const issues = getTimingIssues(timing);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.join(' ')).toMatch(pattern);
  });

  it('validates every range for ordering, finiteness and sensible bounds', () => {
    const badMinOverMax = cloneTiming({ activeDelayBoundsMs: { minMs: 300, maxMs: 100 } });
    expect(getTimingIssues(badMinOverMax).join(' ')).toMatch(/activeDelayBoundsMs/);

    const tooSmallMin = cloneTiming({ activeDelayBoundsMs: { minMs: 0, maxMs: 300 } });
    expect(getTimingIssues(tooSmallMin).join(' ')).toMatch(/activeDelayBoundsMs/);

    const tooSmallBackspace = cloneTiming({ backspaceIntervalMs: { minMs: 0, maxMs: 300 } });
    expect(getTimingIssues(tooSmallBackspace).join(' ')).toMatch(/backspaceIntervalMs/);

    const tooLargeMax = cloneTiming({ backspaceIntervalMs: { minMs: 50, maxMs: 99_999 } });
    expect(getTimingIssues(tooLargeMax).join(' ')).toMatch(/backspaceIntervalMs/);

    const negativeDetection = cloneTiming({ detectionDelayMs: { minMs: -1, maxMs: 500 } });
    expect(getTimingIssues(negativeDetection).join(' ')).toMatch(/detectionDelayMs/);

    const nanComma = cloneTiming({ commaPauseMs: { minMs: Number.NaN, maxMs: 300 } });
    expect(getTimingIssues(nanComma).join(' ')).toMatch(/commaPauseMs/);

    const invertedSentence = cloneTiming({ sentencePauseMs: { minMs: 900, maxMs: 100 } });
    expect(getTimingIssues(invertedSentence).join(' ')).toMatch(/sentencePauseMs/);

    const hugeParagraph = cloneTiming({ paragraphPauseMs: { minMs: 100, maxMs: 120_000 } });
    expect(getTimingIssues(hugeParagraph).join(' ')).toMatch(/paragraphPauseMs/);

    const missingDistraction: TimingConfig = { ...cloneTiming() };
    delete (missingDistraction as unknown as Record<string, unknown>).distractionPauseMs;
    expect(getTimingIssues(missingDistraction).join(' ')).toMatch(/distractionPauseMs/);

    const badDistraction = cloneTiming({ distractionPauseMs: { minMs: 500, maxMs: 100 } });
    expect(getTimingIssues(badDistraction).join(' ')).toMatch(/distractionPauseMs/);
  });

  it('reports multiple issues at once and rejects missing configs', () => {
    const issues = getTimingIssues(
      cloneTiming({ targetWpm: 10_001, pauseScale: 10, rhythmVariation: -3 }),
    );
    expect(issues.length).toBeGreaterThanOrEqual(3);
    expect(() => getTimingIssues(null as unknown as TimingConfig)).not.toThrow();
    expect(getTimingIssues(null as unknown as TimingConfig).length).toBe(1);
  });

  it('still validates the target of the inactive mode', () => {
    expect(getTimingIssues(cloneTiming({ mode: 'wpm', targetDurationMs: 1 })).join(' ')).toMatch(
      /targetDurationMs/,
    );
    expect(getTimingIssues(cloneTiming({ mode: 'duration', targetWpm: 10_001 })).join(' ')).toMatch(
      /targetWpm/,
    );
  });

  it('validates the keyboard lock toggle', () => {
    expect(getTimingIssues(cloneTiming({ lockKeyboard: true }))).toEqual([]);
    expect(getTimingIssues(cloneTiming({ lockKeyboard: false }))).toEqual([]);
    expect(
      getTimingIssues(cloneTiming({ lockKeyboard: 'yes' as unknown as boolean })).join(' '),
    ).toMatch(/lockKeyboard/);
    expect(
      getTimingIssues(cloneTiming({ lockKeyboard: undefined as unknown as boolean })).join(' '),
    ).toMatch(/lockKeyboard/);
  });

  it('accepts the 10,000 WPM ceiling and rejects values just above it', () => {
    expect(getTimingIssues(cloneTiming({ mode: 'wpm', targetWpm: 10_000 }))).toEqual([]);
    expect(getTimingIssues(cloneTiming({ mode: 'duration', targetWpm: 10_000 }))).toEqual([]);
    expect(getTimingIssues(cloneTiming({ mode: 'wpm', targetWpm: 10_001 })).join(' ')).toMatch(
      /targetWpm/,
    );
  });
});
