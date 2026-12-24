import type { SessionState } from '../../shared/messages';
import { isLivePhase } from '../lib/chrome';
import { formatCountdown, formatMultiplier } from '../lib/format';
import type { ProgressInfo, UiPhase } from '../lib/sessionText';
import { PauseIcon, PlayIcon, StopIcon } from './Icons';

interface TransportDockProps {
  phase: UiPhase;
  statusText: string;
  sessionState: SessionState | null;
  progress: ProgressInfo;
  countdownRemainingMs: number;
  liveSpeed: number;
  canStart: boolean;
  startHint: string;
  arming: boolean;
  stopping: boolean;
  pauseBusy: boolean;
  onStart: () => void;
  onStop: () => void;
  onTogglePause: () => void;
  onLiveSpeed: (factor: number) => void;
}

/**
 * Sticky bottom "transport" deck: phase pill, status line, progress,
 * live speed trim and the Start / Pause / Stop controls.
 */
export function TransportDock({
  phase,
  statusText,
  sessionState,
  progress,
  countdownRemainingMs,
  liveSpeed,
  canStart,
  startHint,
  arming,
  stopping,
  pauseBusy,
  onStart,
  onStop,
  onTogglePause,
  onLiveSpeed,
}: TransportDockProps) {
  const live = isLivePhase(phase);
  const paused = phase === 'paused';
  const showProgress = live || phase === 'completed';
  const startDisabled = !canStart || arming;
  const stopDisabled = !live || stopping;
  const pauseDisabled = (phase !== 'active' && phase !== 'paused') || pauseBusy || stopping;
  const speedDisabled = !live;
  const showCountdown = phase === 'countdown';
  const countdownSeconds = formatCountdown(countdownRemainingMs);

  return (
    <footer class={`dock dock--${phase}`} aria-label="Session transport">
      <div class="dock__status">
        <div class="dock__status-top">
          <span
            class={`status-pill status-pill--${phase}`}
            data-testid="status-pill"
            data-phase={phase}
            aria-label={`Session phase: ${phase}`}
          >
            <span class="status-pill__dot" aria-hidden="true" />
            <span class="status-pill__label">{phase}</span>
          </span>
          {showCountdown && (
            <span
              class="countdown-chip"
              data-testid="countdown-remaining"
              aria-label={`Countdown remaining: ${countdownSeconds} seconds`}
            >
              {countdownSeconds}s
            </span>
          )}
          {phase === 'active' && sessionState?.targetLabel && (
            <span class="target-chip" title="Locked target">
              {sessionState.targetLabel}
            </span>
          )}
          {phase === 'active' && sessionState?.lockLevel === 'exact-field' && !sessionState?.targetLabel && (
            <span class="target-chip" title="Locked target">
              field locked
            </span>
          )}
        </div>
        <p class="dock__message" data-testid="session-status-text" aria-live="polite" aria-atomic="true">
          {statusText}
        </p>
      </div>

      {showProgress && (
        <div
          class="progress"
          data-testid="progress-bar"
          role="progressbar"
          aria-label="Session progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.percent}
          aria-valuetext={`${progress.current} of ${progress.total} operations`}
        >
          <div class="progress__fill" style={{ width: `${progress.percent}%` }} />
        </div>
      )}

      <div class="dock__speed">
        <div class="dock__speed-head">
          <label class="dock__speed-label" for="live-speed-input">
            Live speed
          </label>
          <output class="dock__speed-value" data-testid="live-speed-value" for="live-speed-input">
            {formatMultiplier(liveSpeed)}
          </output>
        </div>
        <div class="dock__speed-row">
          <input
            id="live-speed-input"
            class="range range--dock"
            data-testid="live-speed-input"
            type="range"
            min={0.5}
            max={2}
            step={0.05}
            value={liveSpeed}
            disabled={speedDisabled}
            aria-valuetext={`${formatMultiplier(liveSpeed)} speed`}
            onInput={(event) => onLiveSpeed(Number(event.currentTarget.value))}
          />
          <span class="dock__speed-note">affects remaining unpinned ops</span>
        </div>
      </div>

      <div class="dock__actions">
        <button
          type="button"
          class="btn btn--primary dock__btn dock__btn--start"
          data-testid="start-button"
          onClick={onStart}
          disabled={startDisabled}
          title={startHint}
        >
          <PlayIcon class="icon icon--sm" />
          <span>Arm &amp; Start</span>
        </button>
        <button
          type="button"
          class="btn btn--dock dock__btn dock__btn--pause"
          data-testid="pause-button"
          onClick={onTogglePause}
          disabled={pauseDisabled}
          title={paused ? 'Resume typing' : 'Pause typing'}
        >
          {paused ? <PlayIcon class="icon icon--sm" /> : <PauseIcon class="icon icon--sm" />}
          <span>{paused ? 'Resume' : 'Pause'}</span>
        </button>
        <button
          type="button"
          class="btn btn--dock-danger dock__btn dock__btn--stop"
          data-testid="stop-button"
          onClick={onStop}
          disabled={stopDisabled}
          title="Stop the session and release the target field"
        >
          <StopIcon class="icon icon--sm" />
          <span>Stop &amp; Release</span>
        </button>
      </div>
    </footer>
  );
}
