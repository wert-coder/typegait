import {
  countTextStats,
  generatePlan,
  getTimingIssues,
  normalizeInput,
  validatePlan,
} from '../../core';
import type { PauseReason, Plan, PlanOp, PlanStats, TextStats, TimingConfig } from '../../core/types';
import { errorMessage, formatClock, formatEta, formatSecondsCompact } from './format';
import { parseSeedText } from './timingDraft';

export interface PlanComputation {
  /** Validated plan, or null when empty or blocked by errors. */
  plan: Plan | null;
  /** Blocking errors (invalid seed/timing, engine failure, failed validation). */
  errors: string[];
  /** Warnings reported by normalizeInput (deduped against plan warnings later). */
  normalizedWarnings: string[];
  /** True for empty / whitespace-only input (placeholder state, no errors). */
  empty: boolean;
}

export interface ComputePlanArgs {
  text: string;
  timing: TimingConfig;
  seedInput: string;
  disabledEventIds: readonly string[];
  pins: Readonly<Record<string, number>>;
}

/**
 * Computes a plan synchronously with full validation. Never throws: engine and
 * validation failures come back as blocking `errors` with a null plan.
 */
export function computePlan(args: ComputePlanArgs): PlanComputation {
  const { text, timing, seedInput, disabledEventIds, pins } = args;
  if (text.trim().length === 0) {
    return { plan: null, errors: [], normalizedWarnings: [], empty: true };
  }

  const errors: string[] = [];
  let normalizedWarnings: string[] = [];
  try {
    normalizedWarnings = normalizeInput(text).warnings;
  } catch {
    // normalizeInput rejects NUL/oversized input; generatePlan below reports it.
  }

  const seedParse = parseSeedText(seedInput);
  if (seedParse.error) errors.push(seedParse.error);

  let timingIssues: string[] = [];
  try {
    timingIssues = getTimingIssues(timing);
  } catch (error) {
    timingIssues = [`Timing check failed: ${errorMessage(error)}`];
  }
  if (timingIssues.length > 0) errors.push(...timingIssues);

  if (errors.length > 0 || seedParse.seed === null) {
    return { plan: null, errors, normalizedWarnings, empty: false };
  }

  let plan: Plan;
  try {
    plan = generatePlan({
      text,
      timing,
      seed: seedParse.seed,
      disabledEventIds: [...disabledEventIds],
      pins: { ...pins },
    });
  } catch (error) {
    return { plan: null, errors: [errorMessage(error)], normalizedWarnings, empty: false };
  }

  try {
    const validation = validatePlan(plan);
    if (!validation.ok) {
      const detail = validation.errors.length > 0 ? validation.errors.slice(0, 3).join(' ') : 'replay mismatch';
      return {
        plan: null,
        errors: [`Plan failed validation: ${detail}`],
        normalizedWarnings,
        empty: false,
      };
    }
  } catch (error) {
    return {
      plan: null,
      errors: [`Plan validation failed: ${errorMessage(error)}`],
      normalizedWarnings,
      empty: false,
    };
  }

  return { plan, errors: [], normalizedWarnings, empty: false };
}

/** Live text stats that never throw, even while the input is temporarily invalid. */
export function safeTextStats(text: string): TextStats {
  try {
    return countTextStats(text);
  } catch {
    return { chars: 0, graphemes: 0, words: 0, lines: 0, hasTabs: false, hasNewlines: false, trailingNewline: false };
  }
}

export interface PlanSummary {
  /** Canonical single-line summary shown in plan-summary. */
  line: string;
  etaMs: number;
  countdownMs: number;
  etaText: string;
  /** e.g. "incl. 3s countdown" or null when countdown is 0. */
  countdownNote: string | null;
  wallWpm: number;
  activeWpm: number;
  instant: boolean;
  totalOps: number;
}

/** Builds the concise human summary of a plan. */
export function buildPlanSummary(plan: Plan): PlanSummary {
  const stats: PlanStats = plan.stats;
  const countdownSec = Number.isFinite(plan.timing.countdownSec) ? Math.max(0, plan.timing.countdownSec) : 0;
  const countdownMs = Math.round(countdownSec * 1000);
  const etaMs = Math.max(0, stats.totalDelayMs) + countdownMs;
  const countdownNote = countdownSec > 0 ? `incl. ${formatSecondsCompact(countdownSec)}s countdown` : null;
  const etaText = formatEta(etaMs);
  const mistakes = `${stats.mistakes} ${stats.mistakes === 1 ? 'mistake' : 'mistakes'}`;
  const rewinds = `${stats.rewinds} ${stats.rewinds === 1 ? 'rewind' : 'rewinds'}`;
  const wallWpm = Number.isFinite(stats.wallWpm) ? stats.wallWpm : 0;
  const activeWpm = Number.isFinite(stats.activeWpm) ? stats.activeWpm : 0;
  const instant = plan.timing.instant === true;
  const speed = instant
    ? 'Instant (no delays)'
    : `${Math.round(wallWpm)} WPM wall / ${Math.round(activeWpm)} active`;
  const parts = [
    `${stats.chars} chars`,
    `${stats.words} words`,
    mistakes,
    rewinds,
    `ETA ${etaText}${countdownNote ? ` (${countdownNote})` : ''}`,
    speed,
  ];
  return {
    line: parts.join(' · '),
    etaMs,
    countdownMs,
    etaText,
    countdownNote,
    wallWpm,
    activeWpm,
    instant,
    totalOps: stats.ops,
  };
}

/** Warning text when a plan cannot reach its timing target (null when feasible). */
export function infeasibleWarning(plan: Plan): string | null {
  if (plan.stats.feasible) return null;
  const reason = (plan.stats.infeasibleReason ?? '').trim().replace(/[.\s]+$/, '');
  const min = Number.isFinite(plan.stats.feasibleMinMs) ? plan.stats.feasibleMinMs : 0;
  const max = Number.isFinite(plan.stats.feasibleMaxMs) ? plan.stats.feasibleMaxMs : 0;
  const range = `Feasible range ${formatClock(min)}–${formatClock(max)} (${formatSecondsCompact(min / 1000)}–${formatSecondsCompact(max / 1000)}s)`;
  return reason ? `Target is not feasible: ${reason}. ${range}.` : `Target is not feasible for this text. ${range}.`;
}

/** Collects and dedupes all non-blocking warnings for the warning list. */
export function collectWarnings(
  plan: Plan | null,
  normalizedWarnings: readonly string[],
  suppress: boolean,
): string[] {
  if (suppress) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (message: string): void => {
    const text = message.trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    out.push(text);
  };
  for (const warning of normalizedWarnings) add(warning);
  if (plan) {
    for (const warning of plan.warnings) add(warning);
    const infeasible = infeasibleWarning(plan);
    if (infeasible) add(infeasible);
  }
  return out;
}

export interface PinParse {
  value: number | null;
  error: string | null;
}

/** Parses a pause pin input: a finite number of milliseconds >= 0. */
export function parsePinDraft(raw: string): PinParse {
  const text = raw.trim();
  if (text === '') return { value: null, error: 'Enter a delay in milliseconds.' };
  if (!/^\d+(?:\.\d+)?$/.test(text)) {
    return { value: null, error: 'Use a number of milliseconds (0 or more).' };
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) {
    return { value: null, error: 'Use a number of milliseconds (0 or more).' };
  }
  return { value, error: null };
}

export const PAUSE_REASON_LABELS: Record<PauseReason, string> = {
  comma: 'Comma',
  sentence: 'Sentence',
  paragraph: 'Paragraph',
  distraction: 'Distraction',
  notice: 'Notice',
};

export type PauseOp = Extract<PlanOp, { kind: 'pause' }>;

export interface PauseEntry {
  op: PauseOp;
  /** Cumulative plan time (ms) at which this pause finishes. */
  atMs: number;
  index: number;
}

/** Pause ops with cumulative start/finish times, computed in one pass. */
export function collectPauses(ops: readonly PlanOp[]): PauseEntry[] {
  const out: PauseEntry[] = [];
  let elapsed = 0;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op) continue;
    elapsed += Number.isFinite(op.delayMs) ? Math.max(0, op.delayMs) : 0;
    if (op.kind === 'pause') out.push({ op, atMs: elapsed, index: i });
  }
  return out;
}

const REASON_FRAGMENTS: Record<string, string> = {
  user: 'stopped by you',
  'lock-lost': 'the target field lost focus',
  'focus-change': 'focus moved away from the target field',
  'target-gone': 'the target field disappeared from the page',
  'target-readonly': 'the target field became read-only',
  'selection-moved': 'the caret or selection moved unexpectedly',
  navigation: 'the page navigated away',
  'visibility-hidden': 'the page was hidden',
  'input-detected': 'unexpected typing was detected',
  'unsupported-target': 'the target field is not supported',
  'verification-failed': 'typed text did not match the plan',
  'tab-or-window-changed': 'the tab or window changed',
  timeout: 'the session timed out',
  error: 'the page script hit an error',
  external: 'the session was stopped externally',
};

/** Turns an abort reason code or background sentence into a lowercase fragment. */
export function describeReason(reason: string | null | undefined): string {
  if (!reason) return 'the session ended';
  const raw = reason.trim();
  const known = REASON_FRAGMENTS[raw];
  if (known) return known;
  const text = raw.replace(/[.!?]+$/, '');
  if (!text) return 'the session ended';
  return text.charAt(0).toLowerCase() + text.slice(1);
}
