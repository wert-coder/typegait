import type { Plan } from '../../core/types';
import type { PlanSummary } from '../lib/plan';
import { AlertIcon } from './Icons';

interface PlanCardProps {
  plan: Plan | null;
  summary: PlanSummary | null;
  empty: boolean;
  blocked: boolean;
  infeasible: string | null;
}

export function PlanCard({ plan, summary, empty, blocked, infeasible }: PlanCardProps) {
  const hasPlan = plan !== null && summary !== null;
  const feasible = hasPlan && plan.stats.feasible;

  let placeholder = 'Paste text above to preview a plan.';
  if (!empty && blocked) placeholder = 'Fix the highlighted inputs to preview a plan.';
  else if (!empty && !hasPlan) placeholder = 'Building plan…';

  return (
    <section
      class={`card plan-card${hasPlan && !feasible ? ' is-infeasible' : ''}`}
      aria-labelledby="plan-heading"
    >
      <header class="card__head">
        <div class="card__title-group">
          <p class="eyebrow">02 · Plan preview</p>
          <h2 class="card__title" id="plan-heading">
            The gait it will type
          </h2>
        </div>
        {hasPlan && (
          <span class={`state-chip ${feasible ? 'state-chip--ok' : 'state-chip--warn'}`}>
            {feasible ? 'ready' : 'out of range'}
          </span>
        )}
      </header>

      <div data-testid="plan-summary" class="plan-summary" aria-live="polite">
        {hasPlan && summary ? (
          <>
            {/* Canonical single-line summary comes first in DOM; CSS orders the readouts above it visually. */}
            <p class="plan-summary__line">{summary.line}</p>
            <div class="plan-readouts" aria-hidden="true">
              <div class="readout readout--eta">
                <span class="readout__label">ETA</span>
                <span class="readout__value">{summary.etaText}</span>
                <span class="readout__sub">{summary.countdownNote ?? 'no countdown'}</span>
              </div>
              <div class="readout">
                <span class="readout__label">Wall WPM</span>
                <span class="readout__value">{Math.round(summary.wallWpm)}</span>
                <span class="readout__sub">incl. pauses</span>
              </div>
              <div class="readout">
                <span class="readout__label">Active WPM</span>
                <span class="readout__value">{Math.round(summary.activeWpm)}</span>
                <span class="readout__sub">keys only</span>
              </div>
            </div>
          </>
        ) : (
          <p class="plan-summary__placeholder">{placeholder}</p>
        )}
      </div>

      {infeasible && (
        <p class="inline-warn" data-testid="infeasible-warning">
          <AlertIcon class="icon icon--xs" />
          <span>{infeasible}</span>
        </p>
      )}
    </section>
  );
}
