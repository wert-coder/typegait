import type { Plan } from '../../core/types';
import type { PlanSummary } from '../lib/plan';
import { AlertIcon, CheckIcon } from './Icons';

interface PlanCardProps {
  plan: Plan | null;
  summary: PlanSummary | null;
  empty: boolean;
  blocked: boolean;
  infeasible: string | null;
}

/** Compact preview of what the planned session will do. */
export function PlanCard({ plan, summary, empty, blocked, infeasible }: PlanCardProps) {
  const hasPlan = plan !== null && summary !== null;
  const feasible = hasPlan && plan.stats.feasible;

  let placeholder = 'Paste text to preview a plan.';
  if (!empty && blocked) placeholder = 'Fix the highlighted inputs to preview a plan.';
  else if (!empty && !hasPlan) placeholder = 'Building plan…';

  return (
    <section
      class={`panel plan-panel${hasPlan && !feasible ? ' is-infeasible' : ''}`}
      aria-labelledby="plan-heading"
    >
      <header class="panel__head">
        <h2 class="panel__title" id="plan-heading">
          Plan
        </h2>
        {hasPlan && (
          <span class={`status-tag ${feasible ? 'status-tag--ok' : 'status-tag--warn'}`}>
            {feasible ? <CheckIcon class="icon icon--xs" /> : <AlertIcon class="icon icon--xs" />}
            <span>{feasible ? 'Ready' : 'Out of range'}</span>
          </span>
        )}
      </header>

      <div data-testid="plan-summary" class="plan-summary" aria-live="polite">
        {hasPlan && summary && plan ? (
          <>
            <div class="plan-grid">
              <div class="plan-stat">
                <span class="plan-stat__value">{summary.etaText}</span>
                <span class="plan-stat__label">
                  ETA{summary.countdownNote ? ` · ${summary.countdownNote}` : ''}
                </span>
              </div>
              <div class="plan-stat">
                <span class="plan-stat__value">
                  {Math.round(summary.activeWpm)}
                  <span class="plan-stat__unit"> WPM</span>
                </span>
                <span class="plan-stat__label">active typing</span>
              </div>
              <div class="plan-stat">
                <span class="plan-stat__value">
                  {plan.stats.mistakes}
                  <span class="plan-stat__unit"> / {plan.stats.rewinds}</span>
                </span>
                <span class="plan-stat__label">
                  {plan.stats.mistakes === 1 ? 'mistake' : 'mistakes'} /{' '}
                  {plan.stats.rewinds === 1 ? 'rewind' : 'rewinds'}
                </span>
              </div>
            </div>
            <p class="plan-summary__line">
              {plan.stats.chars} chars · {plan.stats.words} words · {plan.stats.ops} steps
            </p>
          </>
        ) : (
          <p class="plan-placeholder">{placeholder}</p>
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
