import type { ComponentChildren } from 'preact';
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
  resumeBusy: boolean;
  onStart: () => void;
  onStop: () => void;
  onTogglePause: () => void;
  onResume: () => void;
  onLiveSpeed: (factor: number) => void;
  /** Optional plan readout shown above the status while idle/terminal. */
  children?: ComponentChildren;
}

/**
 * Compact transport bar. In a live session the side panel collapses to just
 * this box (status, progress, live speed, Pause/Continue and Stop). After a
 * safety-guard abort it offers Continue, which re-checks the field first.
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
  resumeBusy,
  onStart,
  onStop,
  onTogglePause,
  onResume,
  onLiveSpeed,
  children,
}: TransportDockProps) {
  const live = isLivePhase(phase);
  const paused = phase === 'paused';
  // A countdown paused before target capture carries its frozen remainder;
  // an active typing pause carries the locked field label instead.
  const pausedBeforeLock =
    paused &&
    sessionState !== null &&
    typeof sessionState.countdownRemainingMs === 'number' &&
    !sessionState.targetLabel;
  const shownCountdownMs = pausedBeforeLock
    ? (sessionState?.countdownRemainingMs ?? countdownRemainingMs)
    : countdownRemainingMs;
  const showCountdown = phase === 'countdown' || pausedBeforeLock;
  const showProgress = live || phase === 'completed';
  const resumable = phase === 'aborted' && sessionState?.resumable === true;
  const startDisabled = !canStart || arming;
  const stopDisabled = !live || stopping;
  const pauseDisabled =
    (phase !== 'countdown' && phase !== 'active' && phase !== 'paused') || pauseBusy || stopping;
  const speedDisabled = !live;
  const countdownSeconds = formatCountdown(shownCountdownMs);
  const lockedLabel =
    (phase === 'active' || (paused && !pausedBeforeLock)) && sessionState?.targetLabel
      ? sessionState.targetLabel
      : null;
  const lockedHint =
    (phase === 'active' || (paused && !pausedBeforeLock)) &&
    sessionState?.lockLevel === 'exact-field' &&
    !sessionState.targetLabel
      ? 'field locked'
      : null;
  const keysLocked = live && sessionState?.lockLevel === 'exact-field' && sessionState.keyboardLocked === true;

  let pauseTitle = 'Pause typing';
  if (paused) pauseTitle = pausedBeforeLock ? 'Continue the countdown' : 'Continue typing';
  else if (phase === 'countdown') pauseTitle = 'Pause the countdown';

  return (
    <footer
      class={`dock dock--${phase}${live ? ' dock--live' : ''}`}
      aria-label="Session transport"
    >
      {children ? <div class="dock__plan">{children}</div> : null}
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
          {(lockedLabel || lockedHint) && (
            <span class="target-chip" title="Locked target">
              {lockedLabel ?? lockedHint}
            </span>
          )}
          {keysLocked && (
            <span class="lock-chip" title="Physical keys are blocked until Stop">
              keys blocked
            </span>
          )}
          {showCountdown && (
            <span
              class="countdown-chip"
              data-testid="countdown-remaining"
              aria-label={`Countdown remaining: ${countdownSeconds} seconds`}
            >
              {countdownSeconds}s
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

      <div class="dock__speed" hidden={!live}>
        <label class="dock__speed-label" for="live-speed-input">
          Live speed
        </label>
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
        <output class="dock__speed-value" data-testid="live-speed-value" for="live-speed-input">
          {formatMultiplier(liveSpeed)}
        </output>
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
          <span>Start</span>
        </button>
        {resumable && (
          <button
            type="button"
            class="btn btn--continue dock__btn dock__btn--resume"
            data-testid="resume-button"
            onClick={onResume}
            disabled={resumeBusy}
            title="Re-check the same locked field and finish the remaining text"
          >
            <PlayIcon class="icon icon--sm" />
            <span>Continue</span>
          </button>
        )}
        <button
          type="button"
          class={`btn dock__btn dock__btn--pause${paused ? ' btn--continue' : ' btn--secondary'}`}
          data-testid="pause-button"
          onClick={onTogglePause}
          disabled={pauseDisabled}
          title={pauseTitle}
        >
          {paused ? <PlayIcon class="icon icon--sm" /> : <PauseIcon class="icon icon--sm" />}
          <span>{paused ? 'Continue' : 'Pause'}</span>
        </button>
        <button
          type="button"
          class="btn btn--danger dock__btn dock__btn--stop"
          data-testid="stop-button"
          onClick={onStop}
          disabled={stopDisabled}
          title="Stop the session and release the target field"
        >
          <StopIcon class="icon icon--sm" />
          <span>Stop</span>
        </button>
      </div>
    </footer>
  );
}
