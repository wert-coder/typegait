import { DEFAULT_TIMING, PROFILE_PRESETS } from '../../core';
import type { Plan, ProfileId, TimingMode } from '../../core/types';
import { clamp, formatClock, formatInteger, formatMultiplier, formatSecondsCompact } from '../lib/format';
import {
  COUNTDOWN_MAX_SEC,
  COUNTDOWN_MIN_SEC,
  MISTAKE_RATE_MAX,
  MISTAKE_RATE_MIN,
  PAUSE_SCALE_MAX,
  PAUSE_SCALE_MIN,
  REWRITE_RATE_MAX,
  REWRITE_RATE_MIN,
  WPM_MAX,
  WPM_MIN,
  type ParsedTimingDraft,
  type TimingDraft,
  type TimingDraftFieldKey,
} from '../lib/timingDraft';
import { ChevronIcon, ResetIcon } from './Icons';
import { KnobRow } from './KnobRow';

interface RhythmCardProps {
  draft: TimingDraft;
  parsed: ParsedTimingDraft;
  profileId: ProfileId;
  plan: Plan | null;
  locked: boolean;
  onProfileChange: (id: ProfileId) => void;
  onDraftField: (key: TimingDraftFieldKey, value: string) => void;
  onModeChange: (mode: TimingMode) => void;
  onLockKeyboardChange: (locked: boolean) => void;
  onResetTiming: () => void;
}

interface RangeConfig {
  key: string;
  label: string;
  minKey: TimingDraftFieldKey;
  maxKey: TimingDraftFieldKey;
  testMin: string;
  testMax: string;
}

const ADVANCED_RANGES: readonly RangeConfig[] = [
  { key: 'key', label: 'Key delay', minKey: 'activeDelayMinMs', maxKey: 'activeDelayMaxMs', testMin: 'key-min', testMax: 'key-max' },
  { key: 'backspace', label: 'Backspace interval', minKey: 'backspaceMinMs', maxKey: 'backspaceMaxMs', testMin: 'backspace-min', testMax: 'backspace-max' },
  { key: 'detection', label: 'Correction detection', minKey: 'detectionMinMs', maxKey: 'detectionMaxMs', testMin: 'detection-min', testMax: 'detection-max' },
  { key: 'comma', label: 'Comma pause', minKey: 'commaMinMs', maxKey: 'commaMaxMs', testMin: 'comma-min', testMax: 'comma-max' },
  { key: 'sentence', label: 'Sentence pause', minKey: 'sentenceMinMs', maxKey: 'sentenceMaxMs', testMin: 'sentence-min', testMax: 'sentence-max' },
  { key: 'paragraph', label: 'Paragraph pause', minKey: 'paragraphMinMs', maxKey: 'paragraphMaxMs', testMin: 'paragraph-min', testMax: 'paragraph-max' },
  { key: 'distraction', label: 'Distraction pause', minKey: 'distractionMinMs', maxKey: 'distractionMaxMs', testMin: 'distraction-min', testMax: 'distraction-max' },
];

interface SingleConfig {
  key: TimingDraftFieldKey;
  label: string;
  sub: string;
  testId: string;
  min: number;
  max: number;
  step: number;
}

const ADVANCED_SINGLES: readonly SingleConfig[] = [
  { key: 'distractionRatePer100Words', label: 'Distraction rate', sub: 'per 100 words · 0–50', testId: 'distraction-rate', min: 0, max: 50, step: 0.1 },
  { key: 'rhythmVariation', label: 'Rhythm variation', sub: '0 steady – 1 jittery', testId: 'rhythm-variation', min: 0, max: 1, step: 0.05 },
  { key: 'punctuationSlowdown', label: 'Punctuation slowdown', sub: '1–3× on punctuation & caps', testId: 'punctuation-slowdown', min: 1, max: 3, step: 0.05 },
  { key: 'immediateCorrectionRatio', label: 'Immediate corrections', sub: '0–1 fixed at once', testId: 'immediate-ratio', min: 0, max: 1, step: 0.05 },
];

/** Presets are listed from slowest to fastest so the fast end is obvious. */
const ORDERED_PRESETS = [...PROFILE_PRESETS].sort((a, b) => {
  const ai = a.timing.instant === true ? 1 : 0;
  const bi = b.timing.instant === true ? 1 : 0;
  if (ai !== bi) return ai - bi;
  return a.timing.targetWpm - b.timing.targetWpm;
});

/** Logarithmic slider mapping: slow speeds get as much travel as fast ones. */
const SLIDER_STEPS = 1000;
const WPM_SPAN_LOG = Math.log(WPM_MAX / WPM_MIN);

function wpmToSlider(wpm: number): number {
  if (!Number.isFinite(wpm)) return 0;
  const safe = clamp(wpm, WPM_MIN, WPM_MAX);
  return Math.round((Math.log(safe / WPM_MIN) / WPM_SPAN_LOG) * SLIDER_STEPS);
}

function sliderToWpm(position: number): number {
  const ratio = clamp(position, 0, SLIDER_STEPS) / SLIDER_STEPS;
  const raw = WPM_MIN * Math.exp(ratio * WPM_SPAN_LOG);
  let rounded: number;
  if (raw < 100) rounded = Math.round(raw);
  else if (raw < 500) rounded = Math.round(raw / 5) * 5;
  else rounded = Math.round(raw / 10) * 10;
  return clamp(rounded, WPM_MIN, WPM_MAX);
}

function profileTitle(profileId: ProfileId): string {
  if (profileId === 'custom') return 'Custom timing';
  const preset = PROFILE_PRESETS.find((candidate) => candidate.id === profileId);
  return preset ? `${preset.label} — ${preset.description}` : DEFAULT_TIMING.mode === 'duration' ? 'Custom timing' : 'Preset timing';
}

/** Paste → pace → Start. Everything advanced lives in quiet disclosures. */
export function RhythmCard({
  draft,
  parsed,
  profileId,
  plan,
  locked,
  onProfileChange,
  onDraftField,
  onModeChange,
  onLockKeyboardChange,
  onResetTiming,
}: RhythmCardProps) {
  const { fieldErrors } = parsed;

  const wpmNumber = Number(draft.targetWpm);
  const sliderWpm =
    draft.targetWpm.trim() !== '' && Number.isFinite(wpmNumber) ? clamp(wpmNumber, WPM_MIN, WPM_MAX) : 62;
  const pauseNumber = Number(draft.pauseScale);
  const pauseReadout =
    draft.pauseScale.trim() !== '' && Number.isFinite(pauseNumber) ? formatMultiplier(pauseNumber) : '—';

  // Duration helper: formatted equivalent + feasible range for the current text.
  let durationHelper = 'Use mm:ss (like 01:30) or plain seconds.';
  if (parsed.validDurationMs !== null) {
    const ms = parsed.validDurationMs;
    durationHelper = `= ${formatClock(ms)} (${formatSecondsCompact(ms / 1000)}s), excluding countdown.`;
    if (plan && Number.isFinite(plan.stats.feasibleMinMs) && Number.isFinite(plan.stats.feasibleMaxMs) && plan.stats.feasibleMaxMs > 0) {
      durationHelper += ` Feasible for this text: ${formatClock(plan.stats.feasibleMinMs)}–${formatClock(plan.stats.feasibleMaxMs)}.`;
    }
  }
  const durationError = fieldErrors.targetDuration;
  const lockedHint = draft.lockKeyboard
    ? 'Keys blocked while running · Alt+Shift+X stops'
    : 'Typing after countdown stops the session';

  return (
    <section class="panel pace-panel" aria-labelledby="pace-heading">
      <header class="panel__head">
        <h2 class="panel__title" id="pace-heading">
          Pace
        </h2>
        <button
          type="button"
          class="btn btn--ghost btn--xs"
          data-testid="reset-timing-button"
          onClick={onResetTiming}
          disabled={locked}
          title="Reset timing to the default preset"
        >
          <ResetIcon class="icon icon--xs" />
          <span>Reset</span>
        </button>
      </header>

      <div class="pace-row">
        <div class="field field--profile">
          <label class="field__label" for="profile-select">
            Preset
          </label>
          <div class="select-wrap" title={profileTitle(profileId)}>
            <select
              id="profile-select"
              class="select"
              data-testid="profile-select"
              value={profileId}
              disabled={locked}
              onChange={(event) => onProfileChange(event.currentTarget.value as ProfileId)}
            >
              {ORDERED_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.timing.instant === true
                    ? `${preset.label} · copy-paste speed`
                    : `${preset.label} · ${formatInteger(preset.timing.targetWpm)} WPM`}
                </option>
              ))}
              <option value="custom">Custom</option>
            </select>
            <ChevronIcon class="icon icon--xs select-wrap__chevron" />
          </div>
        </div>

        <div class="field field--mode">
          <span class="field__label" id="mode-label">
            Target
          </span>
          <div class="segmented" role="radiogroup" aria-labelledby="mode-label">
            <button
              type="button"
              role="radio"
              aria-checked={draft.mode === 'wpm'}
              class={`segmented__btn${draft.mode === 'wpm' ? ' is-active' : ''}`}
              data-testid="mode-wpm"
              disabled={locked}
              onClick={() => onModeChange('wpm')}
            >
              WPM
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={draft.mode === 'duration'}
              class={`segmented__btn${draft.mode === 'duration' ? ' is-active' : ''}`}
              data-testid="mode-duration"
              disabled={locked}
              onClick={() => onModeChange('duration')}
            >
              Duration
            </button>
          </div>
        </div>
      </div>

      {draft.mode === 'wpm' ? (
        <div class="speed-field">
          <div class="speed-field__head">
            <label class="field__label" for="wpm-input">
              Speed
            </label>
            <span class="field__aside">
              {WPM_MIN}–{formatInteger(WPM_MAX)} WPM
            </span>
          </div>
          <div class="speed-row">
            <div class="speed-input">
              <input
                id="wpm-input"
                class="input input--num input--wpm"
                data-testid="wpm-input"
                type="number"
                inputMode="decimal"
                min={WPM_MIN}
                max={WPM_MAX}
                step={1}
                value={draft.targetWpm}
                disabled={locked}
                aria-invalid={fieldErrors.targetWpm ? true : undefined}
                aria-describedby={fieldErrors.targetWpm ? 'wpm-error' : 'wpm-help'}
                onInput={(event) => onDraftField('targetWpm', event.currentTarget.value)}
              />
              <span class="speed-input__unit" aria-hidden="true">
                WPM
              </span>
            </div>
            <input
              class="range range--speed"
              type="range"
              data-testid="wpm-slider"
              min={0}
              max={SLIDER_STEPS}
              step={1}
              value={wpmToSlider(sliderWpm)}
              disabled={locked}
              aria-label="Speed slider (words per minute)"
              aria-valuetext={`${sliderWpm} words per minute`}
              onInput={(event) => onDraftField('targetWpm', String(sliderToWpm(Number(event.currentTarget.value))))}
            />
          </div>
          {fieldErrors.targetWpm && (
            <p class="field__error" id="wpm-error" role="alert">
              {fieldErrors.targetWpm}
            </p>
          )}
          {draft.instant ? (
            <p class="field__hint" data-testid="instant-hint">
              Instant ignores speed, pauses and pins — every step still runs and verifies.
            </p>
          ) : (
            <p class="sr-only" id="wpm-help">
              Random human-paced delays; slips, rewinds and pauses add time on top.
            </p>
          )}
        </div>
      ) : (
        <div class="speed-field">
          <div class="speed-field__head">
            <label class="field__label" for="duration-input">
              Duration
            </label>
            <span class="field__aside">mm:ss or seconds</span>
          </div>
          <input
            id="duration-input"
            class="input input--text input--duration"
            data-testid="duration-input"
            type="text"
            inputMode="numeric"
            autocomplete="off"
            spellcheck={false}
            placeholder="01:30"
            value={draft.targetDuration}
            disabled={locked}
            aria-invalid={durationError ? true : undefined}
            aria-describedby={durationError ? 'duration-help duration-error' : 'duration-help'}
            onInput={(event) => onDraftField('targetDuration', event.currentTarget.value)}
          />
          {durationError && (
            <p class="field__error" id="duration-error" data-testid="duration-error" role="alert">
              {durationError}
            </p>
          )}
          <p class="field__hint" id="duration-help">
            {durationHelper}
          </p>
        </div>
      )}

      <label class="switch-row" for="lock-keyboard-input" title={lockedHint}>
        <input
          id="lock-keyboard-input"
          class="checkbox"
          type="checkbox"
          data-testid="lock-keyboard-input"
          checked={draft.lockKeyboard}
          disabled={locked}
          onChange={(event) => onLockKeyboardChange(event.currentTarget.checked)}
        />
        <span class="switch-row__label">Block keys while running</span>
        <span class="switch-row__hint">
          {draft.lockKeyboard ? 'Alt+Shift+X stops' : 'Typing stops it'}
        </span>
      </label>

      <details class="more" data-testid="tuning-section">
        <summary class="more__summary">
          <span class="more__title">Randomness &amp; pauses</span>
          <span class="more__meta">
            {draft.countdownSec}s wait · {draft.mistakeRatePer100Chars} slips · {draft.rewriteRatePer100Words} rewinds
          </span>
          <ChevronIcon class="icon icon--xs more__chevron" />
        </summary>
        <div class="more__body knob-grid">
          <KnobRow
            id="countdown-input"
            testId="countdown-input"
            label="Countdown"
            sub="seconds before lock · 0–15"
            value={draft.countdownSec}
            onValue={(value) => onDraftField('countdownSec', value)}
            min={COUNTDOWN_MIN_SEC}
            max={COUNTDOWN_MAX_SEC}
            step={0.5}
            disabled={locked}
            error={fieldErrors.countdownSec}
          />
          <KnobRow
            id="mistake-rate-input"
            testId="mistake-rate-input"
            label="Mistake rate"
            sub="slips / 100 chars · 0–10"
            value={draft.mistakeRatePer100Chars}
            onValue={(value) => onDraftField('mistakeRatePer100Chars', value)}
            min={MISTAKE_RATE_MIN}
            max={MISTAKE_RATE_MAX}
            step={0.25}
            disabled={locked}
            error={fieldErrors.mistakeRatePer100Chars}
          />
          <KnobRow
            id="rewrite-rate-input"
            testId="rewrite-rate-input"
            label="Rewind rate"
            sub="rewinds / 100 words · 0–20"
            value={draft.rewriteRatePer100Words}
            onValue={(value) => onDraftField('rewriteRatePer100Words', value)}
            min={REWRITE_RATE_MIN}
            max={REWRITE_RATE_MAX}
            step={0.25}
            disabled={locked}
            error={fieldErrors.rewriteRatePer100Words}
          />
          <KnobRow
            id="pause-scale-input"
            testId="pause-scale-input"
            label="Pause scale"
            sub="pause length · 0.25–2×"
            value={draft.pauseScale}
            onValue={(value) => onDraftField('pauseScale', value)}
            min={PAUSE_SCALE_MIN}
            max={PAUSE_SCALE_MAX}
            step={0.05}
            disabled={locked}
            error={fieldErrors.pauseScale}
            readout={pauseReadout}
            readoutTestId="pause-scale-readout"
          />
        </div>
      </details>

      <details class="more" data-testid="advanced-section">
        <summary class="more__summary">
          <span class="more__title">Advanced timing</span>
          <span class="more__meta">delays, variation</span>
          <ChevronIcon class="icon icon--xs more__chevron" />
        </summary>
        <div class="more__body advanced__body">
          <p class="advanced__note">
            Delays in ms. Min can’t exceed max; editing switches the preset to Custom.
          </p>
          <div class="adv-ranges">
            {ADVANCED_RANGES.map((cfg) => {
              const minError = fieldErrors[cfg.minKey];
              const maxError = fieldErrors[cfg.maxKey];
              const rangeError = [minError, maxError].filter(Boolean).join(' ');
              return (
                <div class="adv-range" key={cfg.key}>
                  <span class="adv-range__label" id={`${cfg.key}-range-label`}>
                    {cfg.label} <span class="unit">ms</span>
                  </span>
                  <div class="adv-range__pair" role="group" aria-labelledby={`${cfg.key}-range-label`}>
                    <span class="mini-field">
                      <span class="mini-field__tag" aria-hidden="true">
                        min
                      </span>
                      <input
                        class="input input--num input--adv"
                        data-testid={cfg.testMin}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step={1}
                        value={draft[cfg.minKey]}
                        disabled={locked}
                        aria-label={`${cfg.label} minimum (ms)`}
                        aria-invalid={minError ? true : undefined}
                        onInput={(event) => onDraftField(cfg.minKey, event.currentTarget.value)}
                      />
                    </span>
                    <span class="adv-range__dash" aria-hidden="true">
                      –
                    </span>
                    <span class="mini-field">
                      <span class="mini-field__tag" aria-hidden="true">
                        max
                      </span>
                      <input
                        class="input input--num input--adv"
                        data-testid={cfg.testMax}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step={1}
                        value={draft[cfg.maxKey]}
                        disabled={locked}
                        aria-label={`${cfg.label} maximum (ms)`}
                        aria-invalid={maxError ? true : undefined}
                        onInput={(event) => onDraftField(cfg.maxKey, event.currentTarget.value)}
                      />
                    </span>
                  </div>
                  {rangeError && (
                    <p class="field__error adv-range__error" role="alert">
                      {rangeError}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div class="adv-singles">
            {ADVANCED_SINGLES.map((cfg) => {
              const error = fieldErrors[cfg.key];
              return (
                <div class={`adv-single${error ? ' has-error' : ''}`} key={cfg.key}>
                  <label class="adv-single__label" for={`adv-${cfg.testId}`}>
                    <span class="adv-single__name">{cfg.label}</span>
                    <span class="adv-single__sub">{cfg.sub}</span>
                  </label>
                  <input
                    id={`adv-${cfg.testId}`}
                    class="input input--num input--adv-single"
                    data-testid={cfg.testId}
                    type="number"
                    inputMode="decimal"
                    min={cfg.min}
                    max={cfg.max}
                    step={cfg.step}
                    value={draft[cfg.key]}
                    disabled={locked}
                    aria-invalid={error ? true : undefined}
                    onInput={(event) => onDraftField(cfg.key, event.currentTarget.value)}
                  />
                  {error && (
                    <p class="field__error adv-single__error" role="alert">
                      {error}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </details>
    </section>
  );
}
