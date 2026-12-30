import type { ProgressInfo } from '../lib/sessionText';

interface RunningViewProps {
  phase: 'countdown' | 'active' | 'paused';
  progress: ProgressInfo;
  timeLeftText: string;
  pauseBusy: boolean;
  stopping: boolean;
  onTogglePause: () => void;
  onStop: () => void;
}

/**
 * Running view: only progress, time left, Pause and Stop. The countdown and
 * paused states share it so the controls never move while typing starts.
 */
export function RunningView({
  phase,
  progress,
  timeLeftText,
  pauseBusy,
  stopping,
  onTogglePause,
  onStop,
}: RunningViewProps) {
  const label = phase === 'paused' ? 'Paused' : phase === 'countdown' ? 'Get ready' : 'Typing';
  const percent = Math.max(0, Math.min(100, progress.percent));
  const pauseDisabled = pauseBusy || stopping;
  const stopDisabled = stopping;

  return (
    <div class="view view--session view--running" data-testid="view-running" data-phase={phase}>
      <div class="running-head">
        <span
          class="status-pill status-pill--live"
          data-testid="status-pill"
          data-phase={phase}
          role="status"
          aria-live="polite"
        >
          {label}
        </span>
        <span class="running-time" data-testid="time-left" aria-live="polite">
          {timeLeftText}
        </span>
      </div>

      <div class="progress-block">
        <div
          class="progress-track"
          data-testid="progress-bar"
          role="progressbar"
          aria-label="Typing progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div class="progress-fill" style={{ width: `${percent}%` }} />
        </div>
        <div class="progress-meta">
          <span class="progress-percent" data-testid="progress-text">
            {percent}%
          </span>
        </div>
      </div>

      <div class="running-actions">
        <button
          type="button"
          class="btn btn--primary btn--grow"
          data-testid="pause-button"
          disabled={pauseDisabled}
          onClick={onTogglePause}
        >
          {phase === 'paused' ? 'Continue' : 'Pause'}
        </button>
        <button
          type="button"
          class="btn btn--danger-ghost btn--grow"
          data-testid="stop-button"
          disabled={stopDisabled}
          onClick={onStop}
        >
          {stopping ? 'Stopping…' : 'Stop'}
        </button>
      </div>
    </div>
  );
}
