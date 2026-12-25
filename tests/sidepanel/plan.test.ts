import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMING, PROFILE_PRESETS, generatePlan } from '../../src/core';
import { buildPlanSummary, computePlan } from '../../src/sidepanel/lib/plan';

describe('plan summary and computation (instant)', () => {
  const instant = PROFILE_PRESETS.find((preset) => preset.id === 'instant')!.timing;

  it('computes a valid instant plan and summarizes it without WPM', () => {
    const result = computePlan({
      text: 'Instant mode keeps every planned slip and correction.',
      timing: instant,
      seedInput: '7',
      disabledEventIds: [],
      pins: {},
    });
    expect(result.errors).toEqual([]);
    expect(result.plan).not.toBeNull();
    expect(result.plan!.timing.instant).toBe(true);
    expect(result.plan!.stats.totalDelayMs).toBe(0);

    const summary = buildPlanSummary(result.plan!);
    expect(summary.instant).toBe(true);
    expect(summary.etaMs).toBe(3_000);
    expect(summary.line).toContain('Instant (no delays)');
    expect(summary.line).not.toContain('WPM');
    expect(summary.line).toContain('incl. 3s countdown');
  });

  it('reports regular WPM summaries unchanged', () => {
    const plan = generatePlan({ text: 'Regular typing stays timed.', timing: { ...DEFAULT_TIMING, countdownSec: 0 }, seed: 1 });
    const summary = buildPlanSummary(plan);
    expect(summary.instant).toBe(false);
    expect(summary.line).toMatch(/\d+ WPM wall \/ \d+ active/);
    expect(summary.countdownNote).toBeNull();
  });
});
