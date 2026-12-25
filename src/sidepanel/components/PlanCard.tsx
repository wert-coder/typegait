import type { Plan } from '../../core/types';
import { formatInteger } from '../lib/format';
import type { PlanSummary } from '../lib/plan';

interface PlanCardProps {
  plan: Plan | null;
  summary: PlanSummary | null;
  empty: boolean;
  blocked: boolean;
  infeasible: string | null;
}

/** One-glance plan readout: readiness, ETA, active speed, and shape of the text. */
export function PlanCard({ plan, summary, empty, blocked, infeasible }: PlanCardProps) {
  const hasPlan = plan !== null && summary !== null;
  const feasible = hasPlan && plan.stats.feasible;

  let placeholder = 'Paste text to preview a plan.';
  if (!empty && blocked) placeholder = 'Fix the highlighted inputs to preview a plan.';
  else if (!empty && !hasPlan) placeholder = 'Building plan…';

  return (
    <section
      class={`plan-panel${hasPlan && !feasible ? ' is-infeasible' : ''}`}
      aria-labelledby="plan-heading"
    >
      <h2 class="sr-only" id="plan-heading">
        Plan
      </h2>
      <div data-testid="plan-summary" class="plan-summary" aria-live="polite">
        {hasPlan && summary && plan ? (
          <>
            <div class="plan-line">
              <span class={`status-tag ${feasible ? 'status-tag--ok' : 'status-tag--warn'}`}>
                <span>{feasible ? 'Ready' : 'Out of range'}</span>
              </span>
              <span class="plan-line__item">
                <strong>{summary.etaText}</strong> ETA
              </span>
              {summary.instant ? (
                <span class="plan-line__item" data-testid="plan-instant">
                  <strong>Instant</strong> copy-paste
                </span>
              ) : (
                <span class="plan-line__item">
                  <strong>{formatInteger(Math.round(summary.activeWpm))}</strong> WPM active
                </span>
              )}
            </div>
            <p class="plan-meta">
              {formatInteger(plan.stats.chars)} chars · {formatInteger(plan.stats.words)} words ·{' '}
              {formatInteger(plan.stats.ops)} steps · {formatInteger(plan.stats.mistakes)}{' '}
              {plan.stats.mistakes === 1 ? 'mistake' : 'mistakes'} / {formatInteger(plan.stats.rewinds)}{' '}
              {plan.stats.rewinds === 1 ? 'rewind' : 'rewinds'}
            </p>
          </>
        ) : (
          <p class="plan-placeholder">{placeholder}</p>
        )}
      </div>

      {infeasible && (
        <p class="inline-warn" data-testid="infeasible-warning">
          <span>{infeasible}</span>
        </p>
      )}
    </section>
  );
}
