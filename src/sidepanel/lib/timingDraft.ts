import {
  COUNTDOWN_MAX_SEC,
  COUNTDOWN_MIN_SEC,
  DURATION_MAX_MS,
  DURATION_MIN_MS,
  MISTAKE_RATE_MAX,
  MISTAKE_RATE_MIN,
  PAUSE_SCALE_MAX,
  PAUSE_SCALE_MIN,
  REWRITE_RATE_MAX,
  REWRITE_RATE_MIN,
  WPM_MAX,
  WPM_MIN,
} from '../../core';
import type { RangeMs, TimingConfig, TimingMode } from '../../core/types';
import { formatDurationInput, numberToDraft } from './format';

/**
 * Editable string draft of a TimingConfig. Inputs stay as strings so typing,
 * clearing and partially entered values never fight the controlled value.
 */
export interface TimingDraft {
  mode: TimingMode;
  targetWpm: string;
  targetDuration: string;
  countdownSec: string;
  mistakeRatePer100Chars: string;
  rewriteRatePer100Words: string;
  pauseScale: string;
  activeDelayMinMs: string;
  activeDelayMaxMs: string;
  backspaceMinMs: string;
  backspaceMaxMs: string;
  detectionMinMs: string;
  detectionMaxMs: string;
  commaMinMs: string;
  commaMaxMs: string;
  sentenceMinMs: string;
  sentenceMaxMs: string;
  paragraphMinMs: string;
  paragraphMaxMs: string;
  distractionMinMs: string;
  distractionMaxMs: string;
  distractionRatePer100Words: string;
  rhythmVariation: string;
  punctuationSlowdown: string;
  immediateCorrectionRatio: string;
  lockKeyboard: boolean;
  instant: boolean;
}

export type TimingDraftKey = keyof TimingDraft;
export type TimingDraftFieldKey = Exclude<TimingDraftKey, 'mode' | 'lockKeyboard' | 'instant'>;
export type TimingDraftErrors = Partial<Record<TimingDraftFieldKey, string>>;

export interface ParsedTimingDraft {
  /** Parsed timing, or null when an input is not a usable number. */
  timing: TimingConfig | null;
  /** Human-readable blocking problems (empty when timing is non-null). */
  errors: string[];
  /** Per-field problems for inline validation. */
  fieldErrors: TimingDraftErrors;
  /** Parsed duration when the duration field is valid, else null. */
  validDurationMs: number | null;
}

/** Input bounds shared with the core timing contract. */
export {
  COUNTDOWN_MAX_SEC,
  COUNTDOWN_MIN_SEC,
  DURATION_MAX_MS,
  DURATION_MIN_MS,
  MISTAKE_RATE_MAX,
  MISTAKE_RATE_MIN,
  PAUSE_SCALE_MAX,
  PAUSE_SCALE_MIN,
  REWRITE_RATE_MAX,
  REWRITE_RATE_MIN,
  WPM_MAX,
  WPM_MIN,
};

const FIELD_LABELS: Record<TimingDraftFieldKey, string> = {
  targetWpm: 'Target WPM',
  targetDuration: 'Duration',
  countdownSec: 'Countdown',
  mistakeRatePer100Chars: 'Mistake rate',
  rewriteRatePer100Words: 'Rewind rate',
  pauseScale: 'Pause scale',
  activeDelayMinMs: 'Key delay min',
  activeDelayMaxMs: 'Key delay max',
  backspaceMinMs: 'Backspace interval min',
  backspaceMaxMs: 'Backspace interval max',
  detectionMinMs: 'Detection delay min',
  detectionMaxMs: 'Detection delay max',
  commaMinMs: 'Comma pause min',
  commaMaxMs: 'Comma pause max',
  sentenceMinMs: 'Sentence pause min',
  sentenceMaxMs: 'Sentence pause max',
  paragraphMinMs: 'Paragraph pause min',
  paragraphMaxMs: 'Paragraph pause max',
  distractionMinMs: 'Distraction pause min',
  distractionMaxMs: 'Distraction pause max',
  distractionRatePer100Words: 'Distraction rate',
  rhythmVariation: 'Rhythm variation',
  punctuationSlowdown: 'Punctuation slowdown',
  immediateCorrectionRatio: 'Immediate corrections',
};

/** Only the numeric/integer fields can be validated for "is a number" locally. */
const INTEGER_FIELDS: ReadonlySet<TimingDraftFieldKey> = new Set<TimingDraftFieldKey>([
  'activeDelayMinMs',
  'activeDelayMaxMs',
  'backspaceMinMs',
  'backspaceMaxMs',
  'detectionMinMs',
  'detectionMaxMs',
  'commaMinMs',
  'commaMaxMs',
  'sentenceMinMs',
  'sentenceMaxMs',
  'paragraphMinMs',
  'paragraphMaxMs',
  'distractionMinMs',
  'distractionMaxMs',
]);

function draftNumber(value: number): string {
  return numberToDraft(value);
}

/** Builds a fresh string draft from a timing config without mutating it. */
export function draftFromTiming(timing: TimingConfig): TimingDraft {
  return {
    mode: timing.mode,
    targetWpm: draftNumber(timing.targetWpm),
    targetDuration: formatDurationInput(timing.targetDurationMs),
    countdownSec: draftNumber(timing.countdownSec),
    mistakeRatePer100Chars: draftNumber(timing.mistakeRatePer100Chars),
    rewriteRatePer100Words: draftNumber(timing.rewriteRatePer100Words),
    pauseScale: draftNumber(timing.pauseScale),
    activeDelayMinMs: draftNumber(timing.activeDelayBoundsMs.minMs),
    activeDelayMaxMs: draftNumber(timing.activeDelayBoundsMs.maxMs),
    backspaceMinMs: draftNumber(timing.backspaceIntervalMs.minMs),
    backspaceMaxMs: draftNumber(timing.backspaceIntervalMs.maxMs),
    detectionMinMs: draftNumber(timing.detectionDelayMs.minMs),
    detectionMaxMs: draftNumber(timing.detectionDelayMs.maxMs),
    commaMinMs: draftNumber(timing.commaPauseMs.minMs),
    commaMaxMs: draftNumber(timing.commaPauseMs.maxMs),
    sentenceMinMs: draftNumber(timing.sentencePauseMs.minMs),
    sentenceMaxMs: draftNumber(timing.sentencePauseMs.maxMs),
    paragraphMinMs: draftNumber(timing.paragraphPauseMs.minMs),
    paragraphMaxMs: draftNumber(timing.paragraphPauseMs.maxMs),
    distractionMinMs: draftNumber(timing.distractionPauseMs.minMs),
    distractionMaxMs: draftNumber(timing.distractionPauseMs.maxMs),
    distractionRatePer100Words: draftNumber(timing.distractionRatePer100Words),
    rhythmVariation: draftNumber(timing.rhythmVariation),
    punctuationSlowdown: draftNumber(timing.punctuationSlowdown),
    immediateCorrectionRatio: draftNumber(timing.immediateCorrectionRatio),
    lockKeyboard: timing.lockKeyboard,
    instant: timing.instant === true,
  };
}

/** Deep copy so presets and defaults can never be mutated by the UI. */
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
    lockKeyboard: timing.lockKeyboard,
    ...(timing.instant === true ? { instant: true } : {}),
  };
}

/** Structural equality between two timing configs, ignoring key order. */
export function timingEquals(a: TimingConfig, b: TimingConfig): boolean {
  const sameRange = (x: RangeMs, y: RangeMs): boolean => x.minMs === y.minMs && x.maxMs === y.maxMs;
  return (
    a.mode === b.mode &&
    a.targetWpm === b.targetWpm &&
    a.targetDurationMs === b.targetDurationMs &&
    a.countdownSec === b.countdownSec &&
    a.mistakeRatePer100Chars === b.mistakeRatePer100Chars &&
    a.rewriteRatePer100Words === b.rewriteRatePer100Words &&
    a.immediateCorrectionRatio === b.immediateCorrectionRatio &&
    a.rhythmVariation === b.rhythmVariation &&
    a.pauseScale === b.pauseScale &&
    a.punctuationSlowdown === b.punctuationSlowdown &&
    sameRange(a.activeDelayBoundsMs, b.activeDelayBoundsMs) &&
    sameRange(a.backspaceIntervalMs, b.backspaceIntervalMs) &&
    sameRange(a.detectionDelayMs, b.detectionDelayMs) &&
    sameRange(a.commaPauseMs, b.commaPauseMs) &&
    sameRange(a.sentencePauseMs, b.sentencePauseMs) &&
    sameRange(a.paragraphPauseMs, b.paragraphPauseMs) &&
    sameRange(a.distractionPauseMs, b.distractionPauseMs) &&
    a.distractionRatePer100Words === b.distractionRatePer100Words &&
    a.lockKeyboard === b.lockKeyboard &&
    (a.instant === true) === (b.instant === true)
  );
}

const DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

export interface DurationParse {
  ms: number | null;
  error: string | null;
}

/**
 * Accepts mm:ss (e.g. 01:30, 1:05.5) or plain seconds (e.g. 90, 75.5).
 * Core range limits (0.5s .. 1h) are enforced by getTimingIssues.
 */
export function parseDurationText(raw: string): DurationParse {
  const text = raw.trim();
  if (text === '') return { ms: null, error: 'Duration is required (mm:ss or seconds).' };
  const clock = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(text);
  if (clock) {
    const minutes = Number(clock[1]);
    const seconds = Number(clock[2]);
    const ms = Math.round((minutes * 60 + seconds) * 1000);
    if (!Number.isFinite(ms) || ms <= 0) return { ms: null, error: 'Duration must be greater than zero.' };
    return { ms, error: null };
  }
  if (DECIMAL_RE.test(text)) {
    const seconds = Number(text);
    const ms = Math.round(seconds * 1000);
    if (!Number.isFinite(ms) || ms <= 0) return { ms: null, error: 'Duration must be greater than zero.' };
    return { ms, error: null };
  }
  return { ms: null, error: 'Use mm:ss (like 01:30) or a number of seconds.' };
}

function parseField(
  draft: TimingDraft,
  key: TimingDraftFieldKey,
  fieldErrors: TimingDraftErrors,
  errors: string[],
): number | null {
  const raw = draft[key].trim();
  const label = FIELD_LABELS[key];
  if (raw === '') {
    const message = `${label} is required.`;
    fieldErrors[key] = message;
    errors.push(message);
    return null;
  }
  if (!DECIMAL_RE.test(raw)) {
    const message = `${label} must be a number.`;
    fieldErrors[key] = message;
    errors.push(message);
    return null;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    const message = `${label} must be a finite number.`;
    fieldErrors[key] = message;
    errors.push(message);
    return null;
  }
  if (INTEGER_FIELDS.has(key) && !Number.isInteger(value)) {
    const message = `${label} must be a whole number of milliseconds.`;
    fieldErrors[key] = message;
    errors.push(message);
    return null;
  }
  return value;
}

/**
 * Parses a string draft into a TimingConfig. Purely syntactic: range rules are
 * delegated to the core's getTimingIssues so messages stay consistent.
 *
 * `fallbackDurationMs` keeps an inactive/invalid duration field from blocking
 * WPM mode (core validates targetDurationMs even in wpm mode).
 */
export function parseTimingDraft(draft: TimingDraft, fallbackDurationMs: number): ParsedTimingDraft {
  const fieldErrors: TimingDraftErrors = {};
  const errors: string[] = [];

  // Duration first so its error leads the list in duration mode.
  const duration = parseDurationText(draft.targetDuration);
  const durationValid = duration.ms !== null;
  if (!durationValid) {
    fieldErrors.targetDuration = duration.error ?? 'Invalid duration.';
    if (draft.mode === 'duration') errors.push(duration.error ?? 'Invalid duration.');
  }
  const targetDurationMs = durationValid
    ? (duration.ms as number)
    : Number.isFinite(fallbackDurationMs) && fallbackDurationMs > 0
      ? fallbackDurationMs
      : 60_000;

  const targetWpm = parseField(draft, 'targetWpm', fieldErrors, errors);
  const countdownSec = parseField(draft, 'countdownSec', fieldErrors, errors);
  const mistakeRate = parseField(draft, 'mistakeRatePer100Chars', fieldErrors, errors);
  const rewriteRate = parseField(draft, 'rewriteRatePer100Words', fieldErrors, errors);
  const pauseScale = parseField(draft, 'pauseScale', fieldErrors, errors);

  const activeMin = parseField(draft, 'activeDelayMinMs', fieldErrors, errors);
  const activeMax = parseField(draft, 'activeDelayMaxMs', fieldErrors, errors);
  const backspaceMin = parseField(draft, 'backspaceMinMs', fieldErrors, errors);
  const backspaceMax = parseField(draft, 'backspaceMaxMs', fieldErrors, errors);
  const detectionMin = parseField(draft, 'detectionMinMs', fieldErrors, errors);
  const detectionMax = parseField(draft, 'detectionMaxMs', fieldErrors, errors);
  const commaMin = parseField(draft, 'commaMinMs', fieldErrors, errors);
  const commaMax = parseField(draft, 'commaMaxMs', fieldErrors, errors);
  const sentenceMin = parseField(draft, 'sentenceMinMs', fieldErrors, errors);
  const sentenceMax = parseField(draft, 'sentenceMaxMs', fieldErrors, errors);
  const paragraphMin = parseField(draft, 'paragraphMinMs', fieldErrors, errors);
  const paragraphMax = parseField(draft, 'paragraphMaxMs', fieldErrors, errors);
  const distractionMin = parseField(draft, 'distractionMinMs', fieldErrors, errors);
  const distractionMax = parseField(draft, 'distractionMaxMs', fieldErrors, errors);
  const distractionRate = parseField(draft, 'distractionRatePer100Words', fieldErrors, errors);
  const rhythmVariation = parseField(draft, 'rhythmVariation', fieldErrors, errors);
  const punctuationSlowdown = parseField(draft, 'punctuationSlowdown', fieldErrors, errors);
  const immediateRatio = parseField(draft, 'immediateCorrectionRatio', fieldErrors, errors);

  if (errors.length > 0) {
    return { timing: null, errors, fieldErrors, validDurationMs: durationValid ? duration.ms : null };
  }

  // All values are non-null numbers here.
  const timing: TimingConfig = {
    mode: draft.mode,
    targetWpm: targetWpm as number,
    targetDurationMs,
    countdownSec: countdownSec as number,
    mistakeRatePer100Chars: mistakeRate as number,
    rewriteRatePer100Words: rewriteRate as number,
    immediateCorrectionRatio: immediateRatio as number,
    rhythmVariation: rhythmVariation as number,
    pauseScale: pauseScale as number,
    punctuationSlowdown: punctuationSlowdown as number,
    activeDelayBoundsMs: { minMs: activeMin as number, maxMs: activeMax as number },
    backspaceIntervalMs: { minMs: backspaceMin as number, maxMs: backspaceMax as number },
    detectionDelayMs: { minMs: detectionMin as number, maxMs: detectionMax as number },
    commaPauseMs: { minMs: commaMin as number, maxMs: commaMax as number },
    sentencePauseMs: { minMs: sentenceMin as number, maxMs: sentenceMax as number },
    paragraphPauseMs: { minMs: paragraphMin as number, maxMs: paragraphMax as number },
    distractionPauseMs: { minMs: distractionMin as number, maxMs: distractionMax as number },
    distractionRatePer100Words: distractionRate as number,
    lockKeyboard: draft.lockKeyboard !== false,
    ...(draft.instant === true ? { instant: true } : {}),
  };
  return { timing, errors: [], fieldErrors, validDurationMs: durationValid ? duration.ms : null };
}

/** Parses the seed input: a base-10 safe integer. */
export function parseSeedText(raw: string): { seed: number | null; error: string | null } {
  const text = raw.trim();
  if (text === '') return { seed: null, error: 'Seed is required.' };
  if (!/^-?\d+$/.test(text)) return { seed: null, error: 'Seed must be a whole number.' };
  const seed = Number(text);
  if (!Number.isSafeInteger(seed)) return { seed: null, error: 'Seed is too large (use a safe integer).' };
  return { seed, error: null };
}

/** Random positive integer seed for the dice button. */
export function randomSeed(): number {
  try {
    const buffer = new Uint32Array(1);
    crypto.getRandomValues(buffer);
    const value = buffer[0] ?? 1;
    return (value % 999_999) + 1;
  } catch {
    return Math.floor(Math.random() * 999_999) + 1;
  }
}
