import type { PlanOp, TimingConfig } from './types';
import type { RawOp } from './emit';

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

interface AllocEntry {
  index: number;
  raw: number;
  lo: number;
  hi: number;
  /** True when the entry belongs to active typing time (type/backspace). */
  active: boolean;
}

function roundMs(value: number): number {
  return Math.round(value * 10) / 10;
}

function capOf(entry: AllocEntry): number {
  return Math.max(0, entry.hi - entry.lo);
}

/**
 * Distribute `budget` (ms above every entry's lower bound) across entries in
 * proportion to each entry's sampled raw delay, respecting per-entry caps.
 *
 * Unlike clamping a single raw * factor (which flattens every delay to the
 * same floor at high speed), this keeps the human sampled shape at every
 * speed: when the budget shrinks, delays shrink together but fast and slow
 * keystrokes stay visibly different.
 */
function allocate(entries: readonly AllocEntry[], budget: number): number[] {
  const n = entries.length;
  const out = new Array<number>(n).fill(0);
  if (n === 0) return out;

  let totalCap = 0;
  for (const entry of entries) totalCap += capOf(entry);
  if (!(budget > 0)) return out;
  if (budget >= totalCap) {
    for (let i = 0; i < n; i++) out[i] = capOf(entries[i]!);
    return out;
  }

  // Positive sampled raw delay is the proportional weight; fall back to equal
  // weights when every sample is non-positive.
  const weights = new Array<number>(n);
  let weightSum = 0;
  for (let i = 0; i < n; i++) {
    const raw = entries[i]!.raw;
    const weight = Number.isFinite(raw) && raw > 0 ? raw : 0;
    weights[i] = weight;
    weightSum += weight;
  }
  if (!(weightSum > 0)) {
    for (let i = 0; i < n; i++) weights[i] = 1;
    weightSum = n;
  }

  // Water-filling: the entry with the smallest cap/weight ratio saturates first.
  const order = entries.map((_, index) => index);
  order.sort((a, b) => {
    const ca = capOf(entries[a]!);
    const cb = capOf(entries[b]!);
    const ra = ca / weights[a]!;
    const rb = cb / weights[b]!;
    if (ra !== rb) return ra - rb;
    return a - b;
  });

  let remaining = budget;
  let remainingWeight = weightSum;
  for (let k = 0; k < n; k++) {
    const index = order[k]!;
    const weight = weights[index]!;
    if (remainingWeight <= 0) break;
    const cap = capOf(entries[index]!);
    const share = remaining * (weight / remainingWeight);
    if (k === n - 1 || share >= cap - 1e-12) {
      const take = Math.min(cap, Math.max(0, share));
      out[index] = take;
      remaining -= take;
      remainingWeight -= weight;
      continue;
    }
    // Nothing else saturates: every remaining entry shares proportionally.
    for (let j = k; j < n; j++) {
      const idx = order[j]!;
      const part = remaining * (weights[idx]! / remainingWeight);
      out[idx] = Math.min(capOf(entries[idx]!), Math.max(0, part));
    }
    break;
  }
  return out;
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

  const activeEntries: AllocEntry[] = [];
  const delayByIndex = new Map<number, number>();
  let pinnedActiveTotal = 0;
  let pinnedPauseTotal = 0;
  let pauseTotal = 0; // pinned pauses plus raw unpinned pauses

  for (let index = 0; index < rawOps.length; index++) {
    const op = rawOps[index]!;
    if (Object.prototype.hasOwnProperty.call(pins, op.id)) {
      const pin = pins[op.id]!;
      if (op.kind === 'pause') {
        pinnedPauseTotal += pin;
        pauseTotal += pin;
      } else {
        pinnedActiveTotal += pin;
      }
      continue;
    }
    if (op.kind === 'type') {
      activeEntries.push({ index, raw: op.rawDelayMs, lo: typeLo, hi: typeHi, active: true });
    } else if (op.kind === 'backspace') {
      activeEntries.push({ index, raw: op.rawDelayMs, lo: bsLo, hi: bsHi, active: true });
    } else {
      // Unpinned pauses keep their sampled raw delay in WPM mode.
      pauseTotal += op.rawDelayMs;
      delayByIndex.set(index, op.rawDelayMs);
    }
  }

  let minUnpinnedActive = 0;
  let maxUnpinnedActive = 0;
  for (const e of activeEntries) {
    minUnpinnedActive += e.lo;
    maxUnpinnedActive += e.hi;
  }
  const minActive = pinnedActiveTotal + minUnpinnedActive;
  const maxActive = pinnedActiveTotal + maxUnpinnedActive;

  const targetActiveMs = (chars * 12000) / timing.targetWpm;
  const eps = 1e-6 * Math.max(1, maxActive);
  const feasible = targetActiveMs >= minActive - eps && targetActiveMs <= maxActive + eps;

  const budget = targetActiveMs - pinnedActiveTotal - minUnpinnedActive;
  const extra = allocate(activeEntries, budget);

  for (let i = 0; i < activeEntries.length; i++) {
    const entry = activeEntries[i]!;
    delayByIndex.set(entry.index, entry.lo + extra[i]!);
  }

  // `pinnedPauseTotal` is already inside `pauseTotal`; keep the variable read
  // explicit so the feasibility math stays obvious.
  void pinnedPauseTotal;
  const feasibleMinMs = minActive + pauseTotal;
  const feasibleMaxMs = maxActive + pauseTotal;

  const ops = buildOps(rawOps, pins, (_op, index) => delayByIndex.get(index) ?? 0);
  const measured = measure(ops);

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

  const entries: AllocEntry[] = [];
  let fixedTotal = 0;
  let minUnpinnedTotal = 0;
  let maxUnpinnedTotal = 0;

  for (let index = 0; index < rawOps.length; index++) {
    const op = rawOps[index]!;
    if (Object.prototype.hasOwnProperty.call(pins, op.id)) {
      fixedTotal += pins[op.id]!;
      continue;
    }
    if (op.kind === 'type') {
      entries.push({ index, raw: op.rawDelayMs, lo: typeLo, hi: typeHi, active: true });
      minUnpinnedTotal += typeLo;
      maxUnpinnedTotal += typeHi;
    } else if (op.kind === 'backspace') {
      entries.push({ index, raw: op.rawDelayMs, lo: bsLo, hi: bsHi, active: true });
      minUnpinnedTotal += bsLo;
      maxUnpinnedTotal += bsHi;
    } else {
      const hi = op.rawDelayMs * 5;
      entries.push({ index, raw: op.rawDelayMs, lo: 0, hi, active: false });
      maxUnpinnedTotal += hi;
    }
  }

  const feasibleMinMs = fixedTotal + minUnpinnedTotal;
  const feasibleMaxMs = fixedTotal + maxUnpinnedTotal;

  const target = timing.targetDurationMs;
  const eps = 1e-6 * Math.max(1, feasibleMaxMs);
  const feasible = target >= feasibleMinMs - eps && target <= feasibleMaxMs + eps;

  const budget = target - fixedTotal - minUnpinnedTotal;
  const extra = allocate(entries, budget);

  const delayByIndex = new Map<number, number>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    delayByIndex.set(entry.index, entry.lo + extra[i]!);
  }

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
 * pin value in both modes and are excluded from scaling. Unpinned delays are
 * placed above their lower bounds by sharing the remaining time budget in
 * proportion to their sampled raw delays (capped at their upper bounds), which
 * preserves human timing variance at every speed instead of clipping all fast
 * keystrokes to the same floor. Feasibility bounds describe the achievable
 * total delay range (including pauses and pins).
 */
export function solveTiming(
  rawOps: readonly RawOp[],
  timing: TimingConfig,
  pins: Readonly<Record<string, number>>,
  chars: number,
): SolveResult {
  if (timing.instant === true) return solveInstant(rawOps);
  if (timing.mode === 'wpm') return solveWpm(rawOps, timing, pins, chars);
  return solveDuration(rawOps, timing, pins);
}

/**
 * Instant mode: keep every emitted op (mistakes, rewinds, pauses, pinned
 * pauses included) but collapse every delay to zero. The plan is always
 * feasible and the runtime ignores waits entirely.
 */
function solveInstant(rawOps: readonly RawOp[]): SolveResult {
  const ops = buildOps(rawOps, {}, () => 0);
  const measured = measure(ops);
  return {
    ops,
    feasible: true,
    feasibleMinMs: 0,
    feasibleMaxMs: 0,
    totalDelayMs: measured.totalDelayMs,
    activeDelayMs: measured.activeDelayMs,
    pauseDelayMs: measured.pauseDelayMs,
  };
}
