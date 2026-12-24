import type { ProfilePreset, RangeMs, TimingConfig } from './types';

export const ENGINE_VERSION = '1.0.0';
export const ALGORITHM_VERSION = '1.0.0';

/** Shared delay bounds used by every built-in profile. */
const BASE_BOUNDS = {
  activeDelayBoundsMs: { minMs: 22, maxMs: 520 },
  backspaceIntervalMs: { minMs: 55, maxMs: 150 },
  detectionDelayMs: { minMs: 180, maxMs: 650 },
  commaPauseMs: { minMs: 120, maxMs: 320 },
  sentencePauseMs: { minMs: 280, maxMs: 700 },
  paragraphPauseMs: { minMs: 550, maxMs: 1400 },
  distractionPauseMs: { minMs: 1200, maxMs: 4200 },
} as const;

function ranges(): Pick<
  TimingConfig,
  | 'activeDelayBoundsMs'
  | 'backspaceIntervalMs'
  | 'detectionDelayMs'
  | 'commaPauseMs'
  | 'sentencePauseMs'
  | 'paragraphPauseMs'
  | 'distractionPauseMs'
> {
  return {
    activeDelayBoundsMs: { ...BASE_BOUNDS.activeDelayBoundsMs },
    backspaceIntervalMs: { ...BASE_BOUNDS.backspaceIntervalMs },
    detectionDelayMs: { ...BASE_BOUNDS.detectionDelayMs },
    commaPauseMs: { ...BASE_BOUNDS.commaPauseMs },
    sentencePauseMs: { ...BASE_BOUNDS.sentencePauseMs },
    paragraphPauseMs: { ...BASE_BOUNDS.paragraphPauseMs },
    distractionPauseMs: { ...BASE_BOUNDS.distractionPauseMs },
  };
}

/** Average, middle-of-the-road timing. Also used as the engine default. */
export const DEFAULT_TIMING: TimingConfig = {
  mode: 'wpm',
  targetWpm: 62,
  targetDurationMs: 60_000,
  countdownSec: 3,
  mistakeRatePer100Chars: 2.2,
  rewriteRatePer100Words: 1.2,
  immediateCorrectionRatio: 0.7,
  rhythmVariation: 0.45,
  pauseScale: 1,
  punctuationSlowdown: 1.35,
  ...ranges(),
  distractionRatePer100Words: 0.8,
};

export const PROFILE_PRESETS: ProfilePreset[] = [
  {
    id: 'careful',
    label: 'Careful',
    description: 'Slow, deliberate typing with few mistakes and short pauses.',
    timing: {
      mode: 'wpm',
      targetWpm: 36,
      targetDurationMs: 90_000,
      countdownSec: 3,
      mistakeRatePer100Chars: 0.6,
      rewriteRatePer100Words: 0.3,
      immediateCorrectionRatio: 0.85,
      rhythmVariation: 0.25,
      pauseScale: 0.7,
      punctuationSlowdown: 1.5,
      ...ranges(),
      distractionRatePer100Words: 0.3,
    },
  },
  {
    id: 'average',
    label: 'Average',
    description: 'Typical office typing speed with occasional slips.',
    timing: {
      mode: 'wpm',
      targetWpm: 62,
      targetDurationMs: 60_000,
      countdownSec: 3,
      mistakeRatePer100Chars: 2.2,
      rewriteRatePer100Words: 1.2,
      immediateCorrectionRatio: 0.7,
      rhythmVariation: 0.45,
      pauseScale: 1,
      punctuationSlowdown: 1.35,
      ...ranges(),
      distractionRatePer100Words: 0.8,
    },
  },
  {
    id: 'casual',
    label: 'Casual',
    description: 'Relaxed everyday pace with more slips and longer pauses.',
    timing: {
      mode: 'wpm',
      targetWpm: 48,
      targetDurationMs: 75_000,
      countdownSec: 3,
      mistakeRatePer100Chars: 3.2,
      rewriteRatePer100Words: 2.2,
      immediateCorrectionRatio: 0.45,
      rhythmVariation: 0.55,
      pauseScale: 1.15,
      punctuationSlowdown: 1.25,
      ...ranges(),
      distractionRatePer100Words: 1.4,
    },
  },
  {
    id: 'fast',
    label: 'Fast',
    description: 'Brisk, confident typing with rapid corrections.',
    timing: {
      mode: 'wpm',
      targetWpm: 98,
      targetDurationMs: 45_000,
      countdownSec: 3,
      mistakeRatePer100Chars: 1.6,
      rewriteRatePer100Words: 0.8,
      immediateCorrectionRatio: 0.8,
      rhythmVariation: 0.35,
      pauseScale: 0.8,
      punctuationSlowdown: 1.2,
      ...ranges(),
      distractionRatePer100Words: 0.5,
    },
  },
  {
    id: 'distracted',
    label: 'Distracted',
    description: 'Slow and error-prone, with frequent rewinds and long pauses.',
    timing: {
      mode: 'wpm',
      targetWpm: 42,
      targetDurationMs: 90_000,
      countdownSec: 3,
      mistakeRatePer100Chars: 4.5,
      rewriteRatePer100Words: 3,
      immediateCorrectionRatio: 0.4,
      rhythmVariation: 0.7,
      pauseScale: 1.5,
      punctuationSlowdown: 1.4,
      ...ranges(),
      distractionRatePer100Words: 8,
    },
  },
];

export function cloneTiming(timing: TimingConfig): TimingConfig {
  return {
    mode: timing.mode,
    targetWpm: timing.targetWpm,
    targetDurationMs: timing.targetDurationMs,
    countdownSec: timing.countdownSec,
    mistakeRatePer100Chars: timing.mistakeRatePer100Chars,
    rewriteRatePer100Words: timing.rewriteRatePer100Words,
    immediateCorrectionRatio: timing.immediateCorrectionRatio,
    rhythmVariation: timing.rhythmVariation,
    pauseScale: timing.pauseScale,
    punctuationSlowdown: timing.punctuationSlowdown,
    activeDelayBoundsMs: { ...timing.activeDelayBoundsMs },
    backspaceIntervalMs: { ...timing.backspaceIntervalMs },
    detectionDelayMs: { ...timing.detectionDelayMs },
    commaPauseMs: { ...timing.commaPauseMs },
    sentencePauseMs: { ...timing.sentencePauseMs },
    paragraphPauseMs: { ...timing.paragraphPauseMs },
    distractionPauseMs: { ...timing.distractionPauseMs },
    distractionRatePer100Words: timing.distractionRatePer100Words,
  };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function checkNumber(
  issues: string[],
  value: unknown,
  name: string,
  min: number,
  max: number,
): void {
  if (!isFiniteNumber(value)) {
    issues.push(`${name} must be a finite number (got ${String(value)}).`);
    return;
  }
  if (value < min || value > max) {
    issues.push(`${name} must be between ${min} and ${max} (got ${value}).`);
  }
}

interface RangeRule {
  name: keyof TimingConfig;
  label: string;
  minLower: number;
  maxUpper: number;
}

const RANGE_RULES: RangeRule[] = [
  { name: 'activeDelayBoundsMs', label: 'activeDelayBoundsMs', minLower: 5, maxUpper: 5000 },
  { name: 'backspaceIntervalMs', label: 'backspaceIntervalMs', minLower: 5, maxUpper: 5000 },
  { name: 'detectionDelayMs', label: 'detectionDelayMs', minLower: 0, maxUpper: 30_000 },
  { name: 'commaPauseMs', label: 'commaPauseMs', minLower: 0, maxUpper: 60_000 },
  { name: 'sentencePauseMs', label: 'sentencePauseMs', minLower: 0, maxUpper: 60_000 },
  { name: 'paragraphPauseMs', label: 'paragraphPauseMs', minLower: 0, maxUpper: 60_000 },
  { name: 'distractionPauseMs', label: 'distractionPauseMs', minLower: 0, maxUpper: 600_000 },
];

function checkRange(issues: string[], timing: Record<string, unknown>, rule: RangeRule): void {
  const raw = timing[rule.name] as Partial<RangeMs> | undefined;
  if (raw === null || typeof raw !== 'object') {
    issues.push(`${rule.label} must be a range with finite minMs and maxMs.`);
    return;
  }
  const { minMs, maxMs } = raw;
  if (!isFiniteNumber(minMs) || !isFiniteNumber(maxMs)) {
    issues.push(`${rule.label} must have finite minMs and maxMs.`);
    return;
  }
  if (minMs > maxMs) {
    issues.push(`${rule.label}.minMs must not exceed ${rule.label}.maxMs (got ${minMs} > ${maxMs}).`);
  }
  if (minMs < rule.minLower) {
    issues.push(`${rule.label}.minMs must be at least ${rule.minLower} ms (got ${minMs}).`);
  }
  if (maxMs > rule.maxUpper) {
    issues.push(`${rule.label}.maxMs must be at most ${rule.maxUpper} ms (got ${maxMs}).`);
  }
}

/**
 * Validate a timing config. Returns human-readable issues; an empty array
 * means the config is valid. All fields are checked, including the target for
 * a mode that is not currently active.
 */
export function getTimingIssues(timing: TimingConfig): string[] {
  const issues: string[] = [];
  if (timing === null || typeof timing !== 'object') {
    return ['Timing config is missing.'];
  }
  const t = timing as unknown as Record<string, unknown>;
  if (t.mode !== 'wpm' && t.mode !== 'duration') {
    issues.push(`mode must be "wpm" or "duration" (got ${String(t.mode)}).`);
  }
  checkNumber(issues, t.targetWpm, 'targetWpm', 10, 160);
  checkNumber(issues, t.targetDurationMs, 'targetDurationMs', 500, 3_600_000);
  checkNumber(issues, t.countdownSec, 'countdownSec', 0, 15);
  checkNumber(issues, t.mistakeRatePer100Chars, 'mistakeRatePer100Chars', 0, 10);
  checkNumber(issues, t.rewriteRatePer100Words, 'rewriteRatePer100Words', 0, 20);
  checkNumber(issues, t.immediateCorrectionRatio, 'immediateCorrectionRatio', 0, 1);
  checkNumber(issues, t.rhythmVariation, 'rhythmVariation', 0, 1);
  checkNumber(issues, t.pauseScale, 'pauseScale', 0.25, 2);
  checkNumber(issues, t.punctuationSlowdown, 'punctuationSlowdown', 1, 3);
  checkNumber(issues, t.distractionRatePer100Words, 'distractionRatePer100Words', 0, 50);
  for (const rule of RANGE_RULES) checkRange(issues, t, rule);
  return issues;
}
