import { Header } from './Header';
import { TargetIcon } from './Icons';

interface PickingViewProps {
  stopping: boolean;
  onCancel: () => void;
}

export function PickingView({ stopping, onCancel }: PickingViewProps) {
  return (
    <div class="view view--session view--picking" data-testid="view-picking">
      <Header statusLabel="Pick a field" statusPhase="picking" />
      <main class="session-content">
        <div class="status-mark status-mark--pick" aria-hidden="true">
          <TargetIcon class="icon icon--lg" />
        </div>
        <h2 class="session-title">Pick a field on the page</h2>
        <p class="session-lead" data-testid="session-status-text">
          Hover over a text box to see whether Typegait can type into it. Click a green field to
          select it; red fields explain why they cannot be used.
        </p>
        <p class="session-note">
          Press <kbd>Esc</kbd> on the page to cancel.
        </p>
        <div class="session-actions">
          <button
            type="button"
            class="btn btn--secondary btn--wide"
            data-testid="cancel-pick-button"
            disabled={stopping}
            onClick={onCancel}
          >
            {stopping ? 'Cancelling…' : 'Cancel'}
          </button>
        </div>
      </main>
    </div>
  );
}
