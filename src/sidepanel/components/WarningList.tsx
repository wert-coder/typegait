import { AlertIcon } from './Icons';

interface WarningListProps {
  warnings: readonly string[];
}

/** Non-blocking plan/input warnings. Hidden entirely when there are none. */
export function WarningList({ warnings }: WarningListProps) {
  if (warnings.length === 0) return null;
  return (
    <div class="warning-list" data-testid="warning-list" role="status" aria-live="polite">
      <div class="warning-list__head">
        <AlertIcon class="icon icon--xs" />
        <span>Heads up</span>
      </div>
      <ul class="warning-list__items">
        {warnings.map((warning, index) => (
          <li key={`${index}-${warning.slice(0, 24)}`}>{warning}</li>
        ))}
      </ul>
    </div>
  );
}
