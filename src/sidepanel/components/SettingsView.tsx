import {
  COUNTDOWN_MAX_SEC,
  COUNTDOWN_MIN_SEC,
  MISTAKE_RATE_MAX,
  MISTAKE_RATE_MIN,
  PAUSE_SCALE_MAX,
  PAUSE_SCALE_MIN,
  REWRITE_RATE_MAX,
  REWRITE_RATE_MIN,
} from '../lib/timingDraft';
import type {
  ParsedTimingDraft,
  TimingDraft,
  TimingDraftFieldKey,
} from '../lib/timingDraft';
import type { ThemeSetting } from '../lib/persistence';
import { Header } from './Header';
import { BackIcon, ResetIcon } from './Icons';

interface SettingsViewProps {
  draft: TimingDraft;
  parsed: ParsedTimingDraft;
  /** Blocking issues (parser + core range checks), shown at the top. */
  errors: string[];
  theme: ThemeSetting;
  onThemeChange: (theme: ThemeSetting) => void;
  onDraftField: (key: TimingDraftFieldKey, value: string) => void;
  onLockKeyboardChange: (enabled: boolean) => void;
  onReset: () => void;
  onBack: () => void;
}

const THEME_OPTIONS: ReadonlyArray<{ id: ThemeSetting; label: string }> = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

interface NumberSettingProps {
  testId: string;
  label: string;
  hint?: string;
  value: string;
  min?: number;
  max?: number;
  step?: number;
  error?: string;
  onValue: (value: string) => void;
}

function NumberSetting({
  testId,
  label,
  hint,
  value,
  min,
  max,
  step,
  error,
  onValue,
}: NumberSettingProps) {
  const inputId = `setting-${testId}`;
  const errorId = `${inputId}-error`;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const describedBy = [hintId, error ? errorId : undefined].filter(Boolean).join(' ') || undefined;
  return (
    <div class={`setting-row${error ? ' has-error' : ''}`}>
      <label class="setting-row__label" for={inputId}>
        <span class="setting-row__name">{label}</span>
        {hint && (
          <span class="setting-row__hint" id={hintId}>
            {hint}
          </span>
        )}
      </label>
      <div class="setting-row__control">
        <input
          id={inputId}
          class="input input--num"
          data-testid={testId}
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onInput={(event) => onValue(event.currentTarget.value)}
        />
      </div>
      {error && (
        <p class="field-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

interface RangeSettingProps {
  label: string;
  minKey: TimingDraftFieldKey;
  maxKey: TimingDraftFieldKey;
  minTestId: string;
  maxTestId: string;
  draft: TimingDraft;
  fieldErrors: ParsedTimingDraft['fieldErrors'];
  onDraftField: (key: TimingDraftFieldKey, value: string) => void;
}

function RangeSetting({
  label,
  minKey,
  maxKey,
  minTestId,
  maxTestId,
  draft,
  fieldErrors,
  onDraftField,
}: RangeSettingProps) {
  const minError = fieldErrors[minKey];
  const maxError = fieldErrors[maxKey];
  const error = [minError, maxError].filter(Boolean).join(' ');
  return (
    <div class={`range-setting${error ? ' has-error' : ''}`}>
      <span class="range-setting__label">{label}</span>
      <div class="range-setting__pair">
        <input
          class="input input--num input--compact"
          data-testid={minTestId}
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={draft[minKey]}
          aria-label={`${label} minimum milliseconds`}
          aria-invalid={minError ? true : undefined}
          onInput={(event) => onDraftField(minKey, event.currentTarget.value)}
        />
        <span class="range-setting__dash" aria-hidden="true">
          to
        </span>
        <input
          class="input input--num input--compact"
          data-testid={maxTestId}
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={draft[maxKey]}
          aria-label={`${label} maximum milliseconds`}
          aria-invalid={maxError ? true : undefined}
          onInput={(event) => onDraftField(maxKey, event.currentTarget.value)}
        />
        <span class="range-setting__unit">ms</span>
      </div>
      {error && (
        <p class="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

const RANGE_SETTINGS: ReadonlyArray<{
  label: string;
  minKey: TimingDraftFieldKey;
  maxKey: TimingDraftFieldKey;
  minTestId: string;
  maxTestId: string;
}> = [
  { label: 'Key delay', minKey: 'activeDelayMinMs', maxKey: 'activeDelayMaxMs', minTestId: 'key-min', maxTestId: 'key-max' },
  { label: 'Backspace interval', minKey: 'backspaceMinMs', maxKey: 'backspaceMaxMs', minTestId: 'backspace-min', maxTestId: 'backspace-max' },
  { label: 'Correction detection', minKey: 'detectionMinMs', maxKey: 'detectionMaxMs', minTestId: 'detection-min', maxTestId: 'detection-max' },
  { label: 'Comma pause', minKey: 'commaMinMs', maxKey: 'commaMaxMs', minTestId: 'comma-min', maxTestId: 'comma-max' },
  { label: 'Sentence pause', minKey: 'sentenceMinMs', maxKey: 'sentenceMaxMs', minTestId: 'sentence-min', maxTestId: 'sentence-max' },
  { label: 'Paragraph pause', minKey: 'paragraphMinMs', maxKey: 'paragraphMaxMs', minTestId: 'paragraph-min', maxTestId: 'paragraph-max' },
  { label: 'Distraction pause', minKey: 'distractionMinMs', maxKey: 'distractionMaxMs', minTestId: 'distraction-min', maxTestId: 'distraction-max' },
];

export function SettingsView({
  draft,
  parsed,
  errors,
  theme,
  onThemeChange,
  onDraftField,
  onLockKeyboardChange,
  onReset,
  onBack,
}: SettingsViewProps) {
  const { fieldErrors } = parsed;
  return (
    <div class="view view--settings" data-testid="view-settings">
      <Header>
        <button
          type="button"
          class="icon-btn"
          data-testid="settings-back-button"
          aria-label="Back to Typegait"
          title="Back"
          onClick={onBack}
        >
          <BackIcon class="icon" />
        </button>
      </Header>

      <main class="settings-content">
        <div class="settings-title-row">
          <h2 class="settings-title">Settings</h2>
          <button
            type="button"
            class="text-btn text-btn--with-icon"
            data-testid="reset-settings-button"
            onClick={onReset}
          >
            <ResetIcon class="icon icon--xs" />
            <span>Reset typing defaults</span>
          </button>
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

        <section class="settings-section" aria-labelledby="appearance-heading">
          <h3 class="settings-section__title" id="appearance-heading">
            Appearance
          </h3>
          <div class="segmented" role="radiogroup" aria-labelledby="appearance-heading">
            {THEME_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={theme === option.id}
                class={`segmented__btn${theme === option.id ? ' is-active' : ''}`}
                data-testid={`theme-${option.id}`}
                onClick={() => onThemeChange(option.id)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </section>

        <section class="settings-section" aria-labelledby="typing-heading">
          <h3 class="settings-section__title" id="typing-heading">
            Typing
          </h3>
          <NumberSetting
            testId="countdown-input"
            label="Countdown"
            hint={`Seconds after picking a field (${COUNTDOWN_MIN_SEC}–${COUNTDOWN_MAX_SEC})`}
            value={draft.countdownSec}
            min={COUNTDOWN_MIN_SEC}
            max={COUNTDOWN_MAX_SEC}
            step={0.5}
            error={fieldErrors.countdownSec}
            onValue={(value) => onDraftField('countdownSec', value)}
          />
          <label class="switch-row" for="lock-keyboard-input">
            <span class="switch-row__text">
              <span class="switch-row__name">Block keys while running</span>
              <span class="switch-row__hint">
                Keep physical keys from reaching the page. Alt+Shift+X still stops.
              </span>
            </span>
            <input
              id="lock-keyboard-input"
              class="switch-input"
              type="checkbox"
              data-testid="lock-keyboard-input"
              checked={draft.lockKeyboard}
              onChange={(event) => onLockKeyboardChange(event.currentTarget.checked)}
            />
          </label>
        </section>

        <section class="settings-section" aria-labelledby="rates-heading">
          <h3 class="settings-section__title" id="rates-heading">
            Detailed rates
          </h3>
          <NumberSetting
            testId="mistake-rate-input"
            label="Mistakes"
            hint={`Per 100 characters (${MISTAKE_RATE_MIN}–${MISTAKE_RATE_MAX})`}
            value={draft.mistakeRatePer100Chars}
            min={MISTAKE_RATE_MIN}
            max={MISTAKE_RATE_MAX}
            step={0.1}
            error={fieldErrors.mistakeRatePer100Chars}
            onValue={(value) => onDraftField('mistakeRatePer100Chars', value)}
          />
          <NumberSetting
            testId="rewrite-rate-input"
            label="Rewinds"
            hint={`Per 100 words (${REWRITE_RATE_MIN}–${REWRITE_RATE_MAX})`}
            value={draft.rewriteRatePer100Words}
            min={REWRITE_RATE_MIN}
            max={REWRITE_RATE_MAX}
            step={0.1}
            error={fieldErrors.rewriteRatePer100Words}
            onValue={(value) => onDraftField('rewriteRatePer100Words', value)}
          />
          <NumberSetting
            testId="pause-scale-input"
            label="Pause length"
            hint={`Multiplier (${PAUSE_SCALE_MIN}–${PAUSE_SCALE_MAX}×)`}
            value={draft.pauseScale}
            min={PAUSE_SCALE_MIN}
            max={PAUSE_SCALE_MAX}
            step={0.05}
            error={fieldErrors.pauseScale}
            onValue={(value) => onDraftField('pauseScale', value)}
          />
          <NumberSetting
            testId="rhythm-variation-input"
            label="Rhythm variation"
            hint="0 steady · 1 very jittery"
            value={draft.rhythmVariation}
            min={0}
            max={1}
            step={0.05}
            error={fieldErrors.rhythmVariation}
            onValue={(value) => onDraftField('rhythmVariation', value)}
          />
          <NumberSetting
            testId="punctuation-slowdown-input"
            label="Punctuation slowdown"
            hint="Multiplier on punctuation and capitals (1–3×)"
            value={draft.punctuationSlowdown}
            min={1}
            max={3}
            step={0.05}
            error={fieldErrors.punctuationSlowdown}
            onValue={(value) => onDraftField('punctuationSlowdown', value)}
          />
          <NumberSetting
            testId="distraction-rate-input"
            label="Distraction pauses"
            hint="Per 100 words (0–50)"
            value={draft.distractionRatePer100Words}
            min={0}
            max={50}
            step={0.1}
            error={fieldErrors.distractionRatePer100Words}
            onValue={(value) => onDraftField('distractionRatePer100Words', value)}
          />
          <NumberSetting
            testId="immediate-correction-input"
            label="Immediate corrections"
            hint="Share fixed at once rather than at word end (0–1)"
            value={draft.immediateCorrectionRatio}
            min={0}
            max={1}
            step={0.05}
            error={fieldErrors.immediateCorrectionRatio}
            onValue={(value) => onDraftField('immediateCorrectionRatio', value)}
          />
        </section>

        <details class="more" data-testid="advanced-section">
          <summary class="more__summary">
            <span class="more__title">Advanced delay ranges</span>
            <span class="more__meta">milliseconds</span>
          </summary>
          <div class="more__body">
            <p class="settings-note">
              Minimum and maximum sampled delays. Editing any value switches the pace to your custom
              rates.
            </p>
            {RANGE_SETTINGS.map((config) => (
              <RangeSetting
                key={config.minKey}
                {...config}
                draft={draft}
                fieldErrors={fieldErrors}
                onDraftField={onDraftField}
              />
            ))}
          </div>
        </details>
      </main>
    </div>
  );
}
