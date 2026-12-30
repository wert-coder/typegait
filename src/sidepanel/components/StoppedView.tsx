import { Header } from './Header';
import { AlertIcon, StopIcon } from './Icons';

interface StoppedViewProps {
  phase: 'aborted' | 'error';
  reasonText: string;
  resumable: boolean;
  resumeBusy: boolean;
  onResume: () => void;
  onBack: () => void;
}

/** Plain-language stop/error view. Continue appears only when truly resumable. */
export function StoppedView({
  phase,
  reasonText,
  resumable,
  resumeBusy,
  onResume,
  onBack,
}: StoppedViewProps) {
  const isError = phase === 'error';
  const title = isError ? "Couldn't type into that field" : 'Typing stopped';
  return (
    <div
      class="view view--session view--stopped"
      data-testid={isError ? 'view-error' : 'view-aborted'}
      data-phase={phase}
    >
      <Header statusLabel={isError ? 'Error' : 'Stopped'} statusPhase={phase} />
      <main class="session-content">
        <div
          class={`status-mark ${isError ? 'status-mark--error' : 'status-mark--stopped'}`}
          aria-hidden="true"
        >
          {isError ? <AlertIcon class="icon icon--lg" /> : <StopIcon class="icon icon--lg" />}
        </div>
        <h2 class="session-title">{title}</h2>
        <p class="session-reason" data-testid="session-status-text" role="status" aria-live="polite">
          {reasonText}
        </p>
        {resumable && (
          <p class="session-note">
            Your text was not lost. Continue re-checks the same field before typing again.
          </p>
        )}
        <div class="session-actions">
          {resumable && (
            <button
              type="button"
              class="btn btn--primary btn--grow"
              data-testid="resume-button"
              disabled={resumeBusy}
              onClick={onResume}
            >
              {resumeBusy ? 'Checking…' : 'Continue'}
            </button>
          )}
          <button
            type="button"
            class={`btn btn--secondary${resumable ? ' btn--grow' : ' btn--wide'}`}
            data-testid="back-button"
            onClick={onBack}
          >
            Back
          </button>
        </div>
      </main>
    </div>
  );
}
