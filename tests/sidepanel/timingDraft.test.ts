import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMING, PROFILE_PRESETS, WPM_MAX, WPM_MIN } from '../../src/core';
import {
  cloneTiming,
  draftFromTiming,
  parseTimingDraft,
  timingEquals,
} from '../../src/sidepanel/lib/timingDraft';

describe('timing draft keyboard lock and speed bounds', () => {
  it('round-trips lockKeyboard through draft, parse and clone', () => {
    const draft = draftFromTiming({ ...cloneTiming(DEFAULT_TIMING), lockKeyboard: false });
    expect(draft.lockKeyboard).toBe(false);
    const parsed = parseTimingDraft(draft, 60_000);
    expect(parsed.errors).toEqual([]);
    expect(parsed.timing?.lockKeyboard).toBe(false);
    expect(parsed.timing && timingEquals(parsed.timing, { ...DEFAULT_TIMING, lockKeyboard: false })).toBe(true);
    expect(timingEquals(DEFAULT_TIMING, { ...DEFAULT_TIMING, lockKeyboard: false })).toBe(false);

    const cloned = cloneTiming({ ...DEFAULT_TIMING, lockKeyboard: false });
    cloned.lockKeyboard = true;
    expect(cloned.lockKeyboard).toBe(true);
    expect(DEFAULT_TIMING.lockKeyboard).toBe(true);
  });

  it('accepts the 10,000 WPM ceiling in the draft parser and exposes the new constants', () => {
    expect(WPM_MAX).toBe(10_000);
    expect(WPM_MIN).toBe(10);
    const draft = draftFromTiming({ ...DEFAULT_TIMING, mode: 'wpm', targetWpm: WPM_MAX });
    const parsed = parseTimingDraft(draft, 60_000);
    expect(parsed.errors).toEqual([]);
    expect(parsed.timing?.targetWpm).toBe(10_000);

    const tooFast = parseTimingDraft({ ...draft, targetWpm: '10001' }, 60_000);
    expect(tooFast.timing?.targetWpm).toBe(10_001);
    // Range validation is the core's job; the parser only parses numbers.
    expect(tooFast.errors).toEqual([]);
  });

  it('parses every preset including Lightspeed into a clean draft', () => {
    const lightspeed = PROFILE_PRESETS.find((preset) => preset.id === 'lightspeed');
    expect(lightspeed).toBeDefined();
    for (const preset of PROFILE_PRESETS) {
      const parsed = parseTimingDraft(draftFromTiming(preset.timing), 60_000);
      expect(parsed.errors, preset.id).toEqual([]);
      expect(parsed.timing && timingEquals(parsed.timing, preset.timing), preset.id).toBe(true);
    }
  });

  it('round-trips instant through draft, parse, clone and equality', () => {
    const preset = PROFILE_PRESETS.find((candidate) => candidate.id === 'instant');
    expect(preset).toBeDefined();
    expect(preset!.timing.instant).toBe(true);
    const draft = draftFromTiming(preset!.timing);
    expect(draft.instant).toBe(true);
    const parsed = parseTimingDraft(draft, 60_000);
    expect(parsed.errors).toEqual([]);
    expect(parsed.timing?.instant).toBe(true);
    expect(parsed.timing && timingEquals(parsed.timing, preset!.timing)).toBe(true);

    // Editing instant off yields a config without the optional flag.
    expect(parseTimingDraft({ ...draft, instant: false }, 60_000).timing?.instant).toBeUndefined();
    expect(timingEquals({ ...DEFAULT_TIMING, instant: true }, { ...DEFAULT_TIMING, instant: false })).toBe(false);

    const cloned = cloneTiming({ ...DEFAULT_TIMING, instant: true });
    expect(cloned.instant).toBe(true);
    cloned.instant = false;
    expect(cloneTiming(cloned).instant).toBeUndefined();
  });
});
