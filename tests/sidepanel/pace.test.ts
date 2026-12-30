import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMING, WPM_MAX, WPM_MIN } from '../../src/core';
import {
  FAST_WPM,
  INSTANT_WPM,
  NATURAL_WPM,
  SLIDER_STEPS,
  TYPOS_PRESETS,
  applyMode,
  applyTypos,
  modeFromDraft,
  sliderToWpm,
  typosFromDraft,
  wpmToSlider,
} from '../../src/sidepanel/lib/pace';
import { draftFromTiming } from '../../src/sidepanel/lib/timingDraft';

const baseDraft = draftFromTiming(DEFAULT_TIMING);

describe('pace modes', () => {
  it('applies Natural, Fast and Instant onto the timing draft', () => {
    const natural = applyMode({ ...baseDraft, targetWpm: '300' }, 'natural');
    expect(natural.mode).toBe('wpm');
    expect(natural.instant).toBe(false);
    expect(natural.targetWpm).toBe(String(NATURAL_WPM));

    const fast = applyMode(baseDraft, 'fast');
    expect(fast.mode).toBe('wpm');
    expect(fast.instant).toBe(false);
    expect(fast.targetWpm).toBe(String(FAST_WPM));

    const instant = applyMode(fast, 'instant');
    expect(instant.mode).toBe('wpm');
    expect(instant.instant).toBe(true);
    expect(instant.targetWpm).toBe(String(INSTANT_WPM));
    expect(INSTANT_WPM).toBe(WPM_MAX);
  });

  it('returns the same draft object when the mode is already applied', () => {
    const fast = applyMode(baseDraft, 'fast');
    expect(applyMode(fast, 'fast')).toBe(fast);
    const instant = applyMode(fast, 'instant');
    expect(applyMode(instant, 'instant')).toBe(instant);
  });

  it('derives the visible main-screen mode from the draft', () => {
    expect(modeFromDraft(baseDraft)).toBe('natural');
    expect(modeFromDraft({ ...baseDraft, targetWpm: '61' })).toBe('natural');
    expect(modeFromDraft({ ...baseDraft, targetWpm: '62' })).toBe('natural');
    expect(modeFromDraft({ ...baseDraft, targetWpm: '63' })).toBe('fast');
    expect(modeFromDraft({ ...baseDraft, targetWpm: '140' })).toBe('fast');
    expect(modeFromDraft({ ...baseDraft, targetWpm: '9' })).toBe('natural');
    expect(modeFromDraft({ ...baseDraft, targetWpm: '' })).toBe('natural');
    expect(modeFromDraft({ ...baseDraft, targetWpm: '10000', instant: true })).toBe('instant');
  });
});

describe('typo presets', () => {
  it('maps presets onto the engine mistake and rewrite rates', () => {
    expect(applyTypos(baseDraft, 'off')).toMatchObject({
      mistakeRatePer100Chars: '0',
      rewriteRatePer100Words: '0',
    });
    expect(applyTypos(baseDraft, 'few')).toMatchObject({
      mistakeRatePer100Chars: TYPOS_PRESETS.few.mistakeRate,
      rewriteRatePer100Words: TYPOS_PRESETS.few.rewriteRate,
    });
    expect(applyTypos(baseDraft, 'lots')).toMatchObject({
      mistakeRatePer100Chars: TYPOS_PRESETS.lots.mistakeRate,
      rewriteRatePer100Words: TYPOS_PRESETS.lots.rewriteRate,
    });
  });

  it('derives Off/Few/Lots from detailed rates and reports anything else as custom', () => {
    expect(typosFromDraft(baseDraft)).toBe('few');
    expect(typosFromDraft(applyTypos(baseDraft, 'off'))).toBe('off');
    expect(typosFromDraft(applyTypos(baseDraft, 'lots'))).toBe('lots');
    expect(typosFromDraft({ ...baseDraft, mistakeRatePer100Chars: '3.3' })).toBe('custom');
    expect(typosFromDraft({ ...baseDraft, mistakeRatePer100Chars: '' })).toBe('custom');
    expect(typosFromDraft({ ...baseDraft, rewriteRatePer100Words: 'abc' })).toBe('custom');
  });

  it('leaves other timing fields untouched and avoids redundant updates', () => {
    const lots = applyTypos(baseDraft, 'lots');
    expect(lots.countdownSec).toBe(baseDraft.countdownSec);
    expect(lots.targetWpm).toBe(baseDraft.targetWpm);
    expect(applyTypos(lots, 'lots')).toBe(lots);
  });
});

describe('logarithmic speed slider', () => {
  it('maps the endpoints to the WPM limits and round-trips within rounding', () => {
    expect(wpmToSlider(WPM_MIN)).toBe(0);
    expect(wpmToSlider(WPM_MAX)).toBe(SLIDER_STEPS);
    expect(sliderToWpm(0)).toBe(WPM_MIN);
    expect(sliderToWpm(SLIDER_STEPS)).toBe(WPM_MAX);

    for (const wpm of [10, 36, 62, 140, 350, 1000, 6000, 10000]) {
      expect(sliderToWpm(wpmToSlider(wpm))).toBe(wpm);
    }
  });

  it('clamps out-of-range and non-finite values', () => {
    expect(wpmToSlider(0)).toBe(0);
    expect(wpmToSlider(99999)).toBe(SLIDER_STEPS);
    expect(wpmToSlider(Number.NaN)).toBe(0);
    expect(sliderToWpm(-10)).toBe(WPM_MIN);
    expect(sliderToWpm(SLIDER_STEPS + 50)).toBe(WPM_MAX);
    expect(sliderToWpm(Number.NaN)).toBe(WPM_MIN);
  });

  it('gives slow speeds far more travel than a linear slider would', () => {
    // Natural (62) and Fast (140) sit at roughly 26% and 38% of the travel;
    // a linear slider would squeeze both into the first 2%.
    expect(wpmToSlider(62) / SLIDER_STEPS).toBeGreaterThan(0.24);
    expect(wpmToSlider(62) / SLIDER_STEPS).toBeLessThan(0.28);
    expect(wpmToSlider(140) / SLIDER_STEPS).toBeGreaterThan(0.36);
    expect(wpmToSlider(140) / SLIDER_STEPS).toBeLessThan(0.4);
    // 1000 WPM is about two thirds of the way up.
    expect(wpmToSlider(1000) / SLIDER_STEPS).toBeGreaterThan(0.64);
    expect(wpmToSlider(1000) / SLIDER_STEPS).toBeLessThan(0.69);
    // Slider midpoint is ~316 WPM (geometric mean of 10 and 10,000).
    expect(sliderToWpm(SLIDER_STEPS / 2)).toBeGreaterThan(280);
    expect(sliderToWpm(SLIDER_STEPS / 2)).toBeLessThan(360);
  });
});
