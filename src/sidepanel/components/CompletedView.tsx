import { Header } from './Header';
import { CheckIcon } from './Icons';

interface CompletedViewProps {
  summary: string;
  onDone: () => void;
}

export function CompletedView({ summary, onDone }: CompletedViewProps) {
  return (
    <div class="view view--session view--completed" data-testid="view-completed">
      <Header statusLabel="Done" statusPhase="completed" />
      <main class="session-content">
        <div class="status-mark status-mark--done" aria-hidden="true">
          <CheckIcon class="icon icon--lg" />
        </div>
        <h2 class="session-title">Finished typing</h2>
        <p class="session-reason" data-testid="session-status-text" role="status" aria-live="polite">
          {summary}
        </p>
        <div class="session-actions">
          <button
            type="button"
            class="btn btn--primary btn--wide"
            data-testid="done-button"
            onClick={onDone}
          >
            Done
          </button>
        </div>
      </main>
    </div>
  );
}
