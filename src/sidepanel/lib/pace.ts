import { WPM_MAX, WPM_MIN } from '../../core';
import { clamp } from './format';
import type { TimingDraft } from './timingDraft';

/** Main-screen pace modes. Natural and Fast tune human-like speed; Instant has no delays. */
export type MainMode = 'natural' | 'fast' | 'instant';

/** Main-screen typo presets, mapped onto the engine's detailed rates. */
export type TyposLevel = 'off' | 'few' | 'lots';
export type TyposSelection = TyposLevel | 'custom';

export const NATURAL_WPM = 62;
export const FAST_WPM = 140;
export const INSTANT_WPM = WPM_MAX;

export interface TyposRates {
  mistakeRate: string;
  rewriteRate: string;
}

/** Same values as the engine's average/distracted profiles; deterministic. */
export const TYPOS_PRESETS: Record<TyposLevel, TyposRates> = {
  off: { mistakeRate: '0', rewriteRate: '0' },
  few: { mistakeRate: '2.2', rewriteRate: '1.2' },
  lots: { mistakeRate: '4.5', rewriteRate: '3' },
};

export const MODE_OPTIONS: ReadonlyArray<{ id: MainMode; label: string }> = [
  { id: 'natural', label: 'Natural' },
  { id: 'fast', label: 'Fast' },
  { id: 'instant', label: 'Instant' },
];

export const TYPOS_OPTIONS: ReadonlyArray<{ id: TyposLevel; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'few', label: 'Few' },
  { id: 'lots', label: 'Lots' },
];

/** Derives which typo preset the detailed rates currently match. */
export function typosFromDraft(draft: TimingDraft): TyposSelection {
  const mistakeRaw = draft.mistakeRatePer100Chars.trim();
  const rewriteRaw = draft.rewriteRatePer100Words.trim();
  if (mistakeRaw === '' || rewriteRaw === '') return 'custom';
  const mistake = Number(mistakeRaw);
  const rewrite = Number(rewriteRaw);
  if (!Number.isFinite(mistake) || !Number.isFinite(rewrite)) return 'custom';
  for (const level of ['off', 'few', 'lots'] as const) {
    const preset = TYPOS_PRESETS[level];
    if (mistake === Number(preset.mistakeRate) && rewrite === Number(preset.rewriteRate)) return level;
  }
  return 'custom';
}

/** Sets one typo preset on the draft, leaving every other rate untouched. */
export function applyTypos(draft: TimingDraft, level: TyposLevel): TimingDraft {
  const preset = TYPOS_PRESETS[level];
  if (draft.mistakeRatePer100Chars === preset.mistakeRate && draft.rewriteRatePer100Words === preset.rewriteRate) {
    return draft;
  }
  return {
    ...draft,
    mistakeRatePer100Chars: preset.mistakeRate,
    rewriteRatePer100Words: preset.rewriteRate,
  };
}

export function modeFromDraft(draft: TimingDraft): MainMode {
  if (draft.instant) return 'instant';
  const wpm = Number(draft.targetWpm.trim());
  if (!Number.isFinite(wpm)) return 'natural';
  return wpm > NATURAL_WPM ? 'fast' : 'natural';
}

/**
 * Applies a pace mode to the draft. Instant forces the zero-delay instant plan;
 * Natural and Fast restore their typical speaking speeds.
 */
export function applyMode(draft: TimingDraft, mode: MainMode): TimingDraft {
  if (mode === 'instant') {
    if (draft.instant && draft.targetWpm === String(INSTANT_WPM)) return draft;
    return { ...draft, mode: 'wpm', instant: true, targetWpm: String(INSTANT_WPM) };
  }
  const targetWpm = String(mode === 'fast' ? FAST_WPM : NATURAL_WPM);
  if (!draft.instant && draft.targetWpm === targetWpm) return draft;
  return { ...draft, mode: 'wpm', instant: false, targetWpm };
}

/** Logarithmic slider mapping: slow speeds get as much travel as fast ones. */
export const SLIDER_STEPS = 1000;
const WPM_SPAN_LOG = Math.log(WPM_MAX / WPM_MIN);

export function wpmToSlider(wpm: number): number {
  if (!Number.isFinite(wpm)) return 0;
  const safe = clamp(wpm, WPM_MIN, WPM_MAX);
  return Math.round((Math.log(safe / WPM_MIN) / WPM_SPAN_LOG) * SLIDER_STEPS);
}

export function sliderToWpm(position: number): number {
  const ratio = clamp(position, 0, SLIDER_STEPS) / SLIDER_STEPS;
  const raw = WPM_MIN * Math.exp(ratio * WPM_SPAN_LOG);
  let rounded: number;
  if (raw < 100) rounded = Math.round(raw);
  else if (raw < 500) rounded = Math.round(raw / 5) * 5;
  else rounded = Math.round(raw / 10) * 10;
  return clamp(rounded, WPM_MIN, WPM_MAX);
}
