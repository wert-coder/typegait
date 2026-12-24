import type { PlanOp, TimingConfig } from './types';
import type { RawOp } from './emit';
import { clamp } from './prng';

export interface SolveResult {
  ops: PlanOp[];
  feasible: boolean;
  feasibleMinMs: number;
  feasibleMaxMs: number;
  infeasibleReason?: string;
  totalDelayMs: number;
  activeDelayMs: number;
  pauseDelayMs: number;
}

interface Entry {
  index: number;
  raw: number;
  lo: number;
  hi: number;
}

const BISECTION_ITERATIONS = 110;

function bisect(evaluate: (s: number) => number, sMax: number, target: number): number {
  if (sMax <= 0) return 0;
  let lo = 0;
  let hi = sMax;
  for (let iter = 0; iter < BISECTION_ITERATIONS; iter++) {
    const mid = (lo + hi) / 2;
    if (evaluate(mid) < target) lo = mid;
    else hi = mid;
    if (hi - lo <= 1e-14 * Math.max(1, hi)) break;
  }
  return (lo + hi) / 2;
}

function maxFactor(entries: readonly Entry[]): number {
  let sMax = 0;
  for (const entry of entries) {
    if (entry.raw > 0 && entry.hi > 0) {
      const ratio = entry.hi / entry.raw;
      if (ratio > sMax) sMax = ratio;
    }
  }
  return sMax;
}

function roundMs(value: number): number {
  return Math.round(value * 10) / 10;
}

function buildOps(
  rawOps: readonly RawOp[],
  pins: Readonly<Record<string, number>>,
  delayForUnpinned: (op: RawOp, index: number) => number,
): PlanOp[] {
  const out: PlanOp[] = [];
  for (let index = 0; index < rawOps.length; index++) {
    const raw = rawOps[index]!;
    const pinned = Object.prototype.hasOwnProperty.call(pins, raw.id);
    const delayMs = pinned ? pins[raw.id]! : delayForUnpinned(raw, index);
    if (raw.kind === 'type') {
      const op: PlanOp = {
        kind: 'type',
        id: raw.id,
        delayMs,
        text: raw.text,
        role: raw.role,
      };
      if (raw.eventId !== undefined) op.eventId = raw.eventId;
      if (pinned) op.pinned = true;
      out.push(op);
    } else if (raw.kind === 'backspace') {
      const op: PlanOp = {
        kind: 'backspace',
        id: raw.id,
        delayMs,
        role: raw.role,
        eventId: raw.eventId,
      };
      if (pinned) op.pinned = true;
      out.push(op);
    } else {
      const op: PlanOp = {
        kind: 'pause',
        id: raw.id,
        delayMs,
        reason: raw.reason,
      };
      if (raw.eventId !== undefined) op.eventId = raw.eventId;
      if (pinned) op.pinned = true;
      out.push(op);
    }
  }
  return out;
}

function measure(ops: readonly PlanOp[]): { activeDelayMs: number; pauseDelayMs: number; totalDelayMs: number } {
  let activeDelayMs = 0;
  let pauseDelayMs = 0;
  for (const op of ops) {
    if (op.kind === 'pause') pauseDelayMs += op.delayMs;
    else activeDelayMs += op.delayMs;
  }
  return { activeDelayMs, pauseDelayMs, totalDelayMs: activeDelayMs + pauseDelayMs };
}

function solveWpm(
  rawOps: readonly RawOp[],
  timing: TimingConfig,
  pins: Readonly<Record<string, number>>,
  chars: number,
): SolveResult {
  const typeLo = timing.activeDelayBoundsMs.minMs;
  const typeHi = timing.activeDelayBoundsMs.maxMs;
  const bsLo = timing.backspaceIntervalMs.minMs;
  const bsHi = timing.backspaceIntervalMs.maxMs;

  const typeEntries: Entry[] = [];
  const backspaceEntries: Entry[] = [];
  const pauseEntries: Entry[] = [];
  let pinnedActive = 0;
  let pauseTotal = 0;

  for (let index = 0; index < rawOps.length; index++) {
    const op = rawOps[index]!;
    if (Object.prototype.hasOwnProperty.call(pins, op.id)) {
      const pin = pins[op.id]!;
      if (op.kind === 'pause') pauseTotal += pin;
      else pinnedActive += pin;
      continue;
    }
    if (op.kind === 'type') {
      typeEntries.push({ index, raw: op.rawDelayMs, lo: typeLo, hi: typeHi });
    } else if (op.kind === 'backspace') {
      backspaceEntries.push({ index, raw: op.rawDelayMs, lo: bsLo, hi: bsHi });
    } else {
      pauseEntries.push({ index, raw: op.rawDelayMs, lo: 0, hi: 0 });
      pauseTotal += op.rawDelayMs;
    }
  }

  const activeEntries = [...typeEntries, ...backspaceEntries];
  let minActive = pinnedActive;
  let maxActive = pinnedActive;
  for (const e of activeEntries) {
    minActive += e.lo;
    maxActive += e.hi;
  }

  const targetActiveMs = (chars * 12000) / timing.targetWpm;
  const eps = 1e-6 * Math.max(1, maxActive);
  const feasible = targetActiveMs >= minActive - eps && targetActiveMs <= maxActive + eps;
  const sMax = maxFactor(activeEntries);

  const evaluate = (s: number): number => {
    let total = pinnedActive;
    for (const e of activeEntries) total += clamp(e.raw * s, e.lo, e.hi);
    return total;
  };

  let s: number;
  if (targetActiveMs <= minActive) s = 0;
  else if (targetActiveMs >= maxActive) s = sMax;
  else s = bisect(evaluate, sMax, targetActiveMs);

  const delayByIndex = new Map<number, number>();
  for (const e of activeEntries) delayByIndex.set(e.index, clamp(e.raw * s, e.lo, e.hi));
  for (const e of pauseEntries) delayByIndex.set(e.index, e.raw);

  const ops = buildOps(rawOps, pins, (_op, index) => delayByIndex.get(index) ?? 0);
  const measured = measure(ops);

  const feasibleMinMs = minActive + pauseTotal;
  const feasibleMaxMs = maxActive + pauseTotal;
  let infeasibleReason: string | undefined;
  if (!feasible) {
    if (targetActiveMs < minActive) {
      infeasibleReason = `Target ${timing.targetWpm} WPM needs ${roundMs(targetActiveMs)} ms of active typing, below the feasible minimum of ${roundMs(minActive)} ms given the active delay bounds and pins.`;
    } else {
      infeasibleReason = `Target ${timing.targetWpm} WPM needs ${roundMs(targetActiveMs)} ms of active typing, above the feasible maximum of ${roundMs(maxActive)} ms given the active delay bounds and pins.`;
    }
  }

  return {
    ops,
    feasible,
    feasibleMinMs,
    feasibleMaxMs,
    infeasibleReason,
    totalDelayMs: measured.totalDelayMs,
    activeDelayMs: measured.activeDelayMs,
    pauseDelayMs: measured.pauseDelayMs,
  };
}

function solveDuration(
  rawOps: readonly RawOp[],
  timing: TimingConfig,
  pins: Readonly<Record<string, number>>,
): SolveResult {
  const typeLo = timing.activeDelayBoundsMs.minMs;
  const typeHi = timing.activeDelayBoundsMs.maxMs;
  const bsLo = timing.backspaceIntervalMs.minMs;
  const bsHi = timing.backspaceIntervalMs.maxMs;

  const entries: Entry[] = [];
  let fixedTotal = 0;
  let minTotal = 0;
  let maxTotal = 0;
  let pauseUpperTotal = 0;

  for (let index = 0; index < rawOps.length; index++) {
    const op = rawOps[index]!;
    if (Object.prototype.hasOwnProperty.call(pins, op.id)) {
      const pin = pins[op.id]!;
      fixedTotal += pin;
      continue;
    }
    if (op.kind === 'type') {
      entries.push({ index, raw: op.rawDelayMs, lo: typeLo, hi: typeHi });
      minTotal += typeLo;
      maxTotal += typeHi;
    } else if (op.kind === 'backspace') {
      entries.push({ index, raw: op.rawDelayMs, lo: bsLo, hi: bsHi });
      minTotal += bsLo;
      maxTotal += bsHi;
    } else {
      const hi = op.rawDelayMs * 5;
      entries.push({ index, raw: op.rawDelayMs, lo: 0, hi });
      pauseUpperTotal += hi;
    }
  }

  const feasibleMinMs = fixedTotal + minTotal;
  const feasibleMaxMs = fixedTotal + maxTotal + pauseUpperTotal;

  const target = timing.targetDurationMs;
  const eps = 1e-6 * Math.max(1, feasibleMaxMs);
  const feasible = target >= feasibleMinMs - eps && target <= feasibleMaxMs + eps;

  const evaluate = (s: number): number => {
    let total = fixedTotal;
    for (const e of entries) total += clamp(e.raw * s, e.lo, e.hi);
    return total;
  };

  const sMax = maxFactor(entries);
  let s: number;
  if (target <= feasibleMinMs) s = 0;
  else if (target >= feasibleMaxMs) s = sMax;
  else s = bisect(evaluate, sMax, target);

  const delayByIndex = new Map<number, number>();
  for (const e of entries) delayByIndex.set(e.index, clamp(e.raw * s, e.lo, e.hi));

  const ops = buildOps(rawOps, pins, (_op, index) => delayByIndex.get(index) ?? 0);
  const measured = measure(ops);

  let infeasibleReason: string | undefined;
  if (!feasible) {
    if (target < feasibleMinMs) {
      infeasibleReason = `Target duration ${roundMs(target)} ms is shorter than the feasible minimum of ${roundMs(feasibleMinMs)} ms given the delay bounds and pins.`;
    } else {
      infeasibleReason = `Target duration ${roundMs(target)} ms is longer than the feasible maximum of ${roundMs(feasibleMaxMs)} ms given the delay bounds and pins.`;
    }
  }

  return {
    ops,
    feasible,
    feasibleMinMs,
    feasibleMaxMs,
    infeasibleReason,
    totalDelayMs: measured.totalDelayMs,
    activeDelayMs: measured.activeDelayMs,
    pauseDelayMs: measured.pauseDelayMs,
  };
}

/**
 * Solve op delays for the requested timing mode. Pinned ops keep their exact
 * pin value in both modes and are excluded from scaling. Regardless of mode,
 * feasibility bounds describe the achievable total delay range (including
 * pauses and pins).
 */
export function solveTiming(
  rawOps: readonly RawOp[],
  timing: TimingConfig,
  pins: Readonly<Record<string, number>>,
  chars: number,
): SolveResult {
  if (timing.mode === 'wpm') return solveWpm(rawOps, timing, pins, chars);
  return solveDuration(rawOps, timing, pins);
}
