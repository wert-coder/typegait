import type { TextStats } from '../../core/types';
import { formatInteger } from '../lib/format';
import {
  MODE_OPTIONS,
  TYPOS_OPTIONS,
  SLIDER_STEPS,
  type MainMode,
  type TyposLevel,
  type TyposSelection,
} from '../lib/pace';
import { Header } from './Header';
import { PlayIcon, SettingsIcon } from './Icons';

interface MainViewProps {
  text: string;
  maxChars: number;
  stats: TextStats;
  etaText: string | null;
  mode: MainMode;
  /** Current target WPM as a rounded number for the slider readout. */
  speedWpm: number;
  sliderValue: number;
  typos: TyposSelection;
  errors: string[];
  warnings: string[];
  canPick: boolean;
  /** True while a debounced plan for the current text/timing is being built. */
  pending: boolean;
  arming: boolean;
  onTextChange: (value: string) => void;
  onClear: () => void;
  onModeChange: (mode: MainMode) => void;
  onSpeedInput: (position: number) => void;
  onTyposChange: (level: TyposLevel) => void;
  onPick: () => void;
  onOpenSettings: () => void;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function MainView({
  text,
  maxChars,
  stats,
  etaText,
  mode,
  speedWpm,
  sliderValue,
  typos,
  errors,
  warnings,
  canPick,
  pending,
  arming,
  onTextChange,
  onClear,
  onModeChange,
  onSpeedInput,
  onTyposChange,
  onPick,
  onOpenSettings,
}: MainViewProps) {
  const hasText = text.trim().length > 0;
  const instant = mode === 'instant';

  let hint = '';
  if (arming) hint = 'Opening the field picker on the page…';
  else if (!hasText) hint = 'Add some text first.';
  else if (errors.length > 0) hint = 'Fix the highlighted issue to continue.';
  else if (pending) hint = 'Updating the plan…';
  else if (!canPick) hint = 'This pace is not possible for this text. Adjust speed or typos.';
  else hint = 'You will pick the field on the page next.';

  return (
    <div class="view view--main" data-testid="view-main">
      <Header statusLabel="Ready" statusPhase="idle">
        <button
          type="button"
          class="icon-btn"
          data-testid="settings-button"
          aria-label="Settings"
          title="Settings"
          onClick={onOpenSettings}
        >
          <SettingsIcon class="icon" />
        </button>
      </Header>

      <main class="main-content">
        <div class="field-block">
          <div class="field-head">
            <label class="label" for="text-input">
              Text to type
            </label>
            {text.length > 0 && (
              <button
                type="button"
                class="text-btn"
                data-testid="clear-text-button"
                onClick={onClear}
                disabled={arming}
              >
                Clear
              </button>
            )}
          </div>
          <textarea
            id="text-input"
            class="text-area"
            data-testid="text-input"
            rows={7}
            maxLength={maxChars}
            placeholder="Paste or type the text you want typed into a field…"
            spellcheck={false}
            autocomplete="off"
            value={text}
            disabled={arming}
            onInput={(event) => onTextChange(event.currentTarget.value)}
          />
        </div>

        <div class="meta-row" data-testid="plan-summary" aria-live="polite">
          <span class="meta-primary" data-testid="word-count">
            {plural(stats.words, 'word')}
          </span>
          <span class="meta-dot" aria-hidden="true">
            ·
          </span>
          <span class="meta-primary" data-testid="estimated-time">
            {etaText ? `~${etaText}` : '~—'}
          </span>
          <span class="meta-sub">{plural(stats.chars, 'character')}</span>
        </div>

        {errors.length > 0 && (
          <div class="error-banner" data-testid="error-banner" role="alert">
            <ul class="message-list">
              {errors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}

        {warnings.length > 0 && (
          <div class="warning-list" data-testid="warning-list" role="status" aria-live="polite">
            <ul class="message-list">
              {warnings.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}

        <section class="control-group" aria-labelledby="pace-label">
          <div class="control-head">
            <span class="label" id="pace-label">
              Pace
            </span>
            <span class="control-value" data-testid="pace-readout">
              {instant ? 'Instant' : `${formatInteger(speedWpm)} WPM`}
            </span>
          </div>
          <div class="segmented" role="radiogroup" aria-labelledby="pace-label">
            {MODE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={mode === option.id}
                class={`segmented__btn${mode === option.id ? ' is-active' : ''}`}
                data-testid={`mode-${option.id}`}
                disabled={arming}
                onClick={() => onModeChange(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
          {!instant && (
            <div class="slider-row">
              <input
                class="range"
                type="range"
                data-testid="wpm-slider"
                min={0}
                max={SLIDER_STEPS}
                step={1}
                value={sliderValue}
                disabled={arming}
                aria-label="Typing speed"
                aria-valuetext={`${speedWpm} words per minute`}
                onInput={(event) => onSpeedInput(Number(event.currentTarget.value))}
              />
              <output class="slider-readout" data-testid="speed-value" for="wpm-slider">
                {formatInteger(speedWpm)} WPM
              </output>
            </div>
          )}
          {instant && (
            <p class="control-hint" data-testid="instant-hint">
              Instant types the whole text at once with no delays.
            </p>
          )}
        </section>

        <section class="control-group" aria-labelledby="typos-label">
          <div class="control-head">
            <span class="label" id="typos-label">
              Typos
            </span>
            {typos === 'custom' && (
              <span class="control-hint" data-testid="typos-custom">
                Custom rates in Settings
              </span>
            )}
          </div>
          <div class="segmented" role="radiogroup" aria-labelledby="typos-label">
            {TYPOS_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={typos === option.id}
                class={`segmented__btn${typos === option.id ? ' is-active' : ''}`}
                data-testid={`typos-${option.id}`}
                disabled={arming}
                onClick={() => onTyposChange(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </section>

        <div class="primary-block">
          <button
            type="button"
            class="btn btn--primary btn--xl"
            data-testid="pick-button"
            disabled={!canPick || arming}
            aria-describedby="pick-hint"
            onClick={onPick}
          >
            <PlayIcon class="icon icon--sm" />
            <span>{arming ? 'Opening picker…' : 'Pick field & type'}</span>
          </button>
          <p class="hint" id="pick-hint" data-testid="pick-hint">
            {hint}
          </p>
        </div>
      </main>
    </div>
  );
}
