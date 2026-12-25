import type { Plan, PlanRequest, PlanStats, TimingConfig } from './types';
import { emitOps } from './emit';
import { planEvents } from './events';
import { collectStructuralPauses } from './pauses';
import { validatePlan } from './replay';
import { solveTiming } from './solver';
import { countTextStats, normalizeInput, segmentAtoms } from './text';
import { ALGORITHM_VERSION, ENGINE_VERSION, cloneTiming, getTimingIssues } from './timing';

function validateRequest(request: PlanRequest): void {
  if (!request || typeof request !== 'object') {
    throw new Error('Plan request is missing.');
  }
  if (typeof request.text !== 'string') {
    throw new Error('Request text must be a string.');
  }
  const issues = getTimingIssues(request.timing);
  if (issues.length > 0) {
    throw new Error(`Invalid timing configuration: ${issues.join(' ')}`);
  }
  if (typeof request.seed !== 'number' || !Number.isFinite(request.seed)) {
    throw new Error(`Seed must be a finite number (got ${String(request.seed)}).`);
  }
  if (request.disabledEventIds !== undefined) {
    if (!Array.isArray(request.disabledEventIds)) {
      throw new Error('disabledEventIds must be an array of event ids.');
    }
    for (const id of request.disabledEventIds) {
      if (typeof id !== 'string') {
        throw new Error('disabledEventIds must contain only strings.');
      }
    }
  }
  if (request.pins !== undefined) {
    if (request.pins === null || typeof request.pins !== 'object' || Array.isArray(request.pins)) {
      throw new Error('pins must be an object mapping op ids to delays.');
    }
    for (const key of Object.keys(request.pins)) {
      const value = request.pins[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new Error(`Pin for op "${key}" must be a finite number >= 0 (got ${String(value)}).`);
      }
    }
  }
}

/**
 * Generate a complete, deterministic typing plan for a request.
 * Throws an Error with a clear message for invalid input, timing, seed or pins.
 */
export function generatePlan(request: PlanRequest): Plan {
  validateRequest(request);

  const disabledEventIds: string[] = [];
  const disabledSet = new Set<string>();
  for (const id of request.disabledEventIds ?? []) {
    if (!disabledSet.has(id)) {
      disabledSet.add(id);
      disabledEventIds.push(id);
    }
  }

  const pins: Record<string, number> = {};
  for (const key of Object.keys(request.pins ?? {}).sort()) {
    pins[key] = request.pins![key]!;
  }

  const normalized = normalizeInput(request.text);
  const text = normalized.text;
  const warnings = [...normalized.warnings];
  const timing: TimingConfig = cloneTiming(request.timing);

  const atoms = segmentAtoms(text);
  const eventPlan = planEvents(atoms, text, timing, request.seed);
  const structuralPauses = collectStructuralPauses(atoms, timing, request.seed);
  const emitted = emitOps(atoms, eventPlan, structuralPauses, timing, request.seed, disabledSet);
  const solved = solveTiming(emitted.ops, timing, pins, text.length);

  const textStats = countTextStats(text);
  const chars = textStats.chars;
  let typeOps = 0;
  let backspaceOps = 0;
  let pauseOps = 0;
  for (const op of solved.ops) {
    if (op.kind === 'type') typeOps++;
    else if (op.kind === 'backspace') backspaceOps++;
    else pauseOps++;
  }
  let mistakes = 0;
  let rewinds = 0;
  for (const event of emitted.events) {
    if (!event.enabled) continue;
    if (event.kind === 'mistake') mistakes++;
    else rewinds++;
  }

  const activeDelayMs = solved.activeDelayMs;
  const totalDelayMs = solved.totalDelayMs;
  const instant = timing.instant === true;
  const activeWpm = instant ? 0 : activeDelayMs > 0 ? (chars / 5) / (activeDelayMs / 60000) : 0;
  const wallWpm = instant ? 0 : totalDelayMs > 0 ? (chars / 5) / (totalDelayMs / 60000) : 0;

  const stats: PlanStats = {
    chars,
    graphemes: textStats.graphemes,
    words: textStats.words,
    ops: solved.ops.length,
    typeOps,
    backspaceOps,
    pauseOps,
    mistakes,
    rewinds,
    totalDelayMs,
    activeDelayMs,
    pauseDelayMs: solved.pauseDelayMs,
    activeWpm,
    wallWpm,
    feasible: solved.feasible,
    feasibleMinMs: solved.feasibleMinMs,
    feasibleMaxMs: solved.feasibleMaxMs,
  };
  if (!solved.feasible && solved.infeasibleReason !== undefined) {
    stats.infeasibleReason = solved.infeasibleReason;
  }

  const plan: Plan = {
    engineVersion: ENGINE_VERSION,
    algorithmVersion: ALGORITHM_VERSION,
    text,
    seed: request.seed,
    timing,
    ops: solved.ops,
    events: emitted.events,
    disabledEventIds,
    pins,
    stats,
    warnings,
  };

  const validation = validatePlan(plan);
  if (!validation.ok) {
    throw new Error(`Internal error: generated plan failed validation: ${validation.errors.join('; ')}`);
  }
  return plan;
}
