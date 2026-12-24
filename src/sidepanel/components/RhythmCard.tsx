import { DEFAULT_TIMING, PROFILE_PRESETS } from '../../core';
import type { Plan, ProfileId, TimingMode } from '../../core/types';
import { clamp, formatClock, formatMultiplier, formatSecondsCompact } from '../lib/format';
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

function profileDescription(profileId: ProfileId): string {
  if (profileId === 'custom') {
    return 'Custom timing — edits no longer follow a preset. Text and seed are untouched by profile changes.';
  }
  const preset = PROFILE_PRESETS.find((candidate) => candidate.id === profileId);
  return preset ? preset.description : DEFAULT_TIMING.mode === 'duration' ? 'Custom timing.' : 'Preset timing.';
}

export function RhythmCard({
  draft,
  parsed,
  profileId,
  plan,
  locked,
  onProfileChange,
  onDraftField,
  onModeChange,
  onResetTiming,
}: RhythmCardProps) {
  const { fieldErrors } = parsed;

  const wpmNumber = Number(draft.targetWpm);
  const sliderWpm = draft.targetWpm.trim() !== '' && Number.isFinite(wpmNumber) ? clamp(wpmNumber, WPM_MIN, WPM_MAX) : 62;
  const pauseNumber = Number(draft.pauseScale);
  const pauseReadout =
    draft.pauseScale.trim() !== '' && Number.isFinite(pauseNumber) ? formatMultiplier(pauseNumber) : '—';

  // Duration helper: formatted equivalent + feasible range for the current text.
  let durationHelper = 'Format mm:ss (like 01:30) or plain seconds.';
  if (parsed.validDurationMs !== null) {
    const ms = parsed.validDurationMs;
    durationHelper = `= ${formatClock(ms)} (${formatSecondsCompact(ms / 1000)}s), excluding countdown.`;
    if (plan && Number.isFinite(plan.stats.feasibleMinMs) && Number.isFinite(plan.stats.feasibleMaxMs) && plan.stats.feasibleMaxMs > 0) {
      durationHelper += ` Feasible for this text: ${formatClock(plan.stats.feasibleMinMs)}–${formatClock(plan.stats.feasibleMaxMs)}.`;
    }
  }
  const durationError = fieldErrors.targetDuration;

  return (
    <section class="card rhythm-card" aria-labelledby="rhythm-heading">
      <header class="card__head">
        <div class="card__title-group">
          <p class="eyebrow">03 · Rhythm</p>
          <h2 class="card__title" id="rhythm-heading">
            Pacing &amp; timing
          </h2>
        </div>
        <button
          type="button"
          class="btn btn--quiet btn--xs"
          data-testid="reset-timing-button"
          onClick={onResetTiming}
          disabled={locked}
          title="Reset timing to defaults"
        >
          <ResetIcon class="icon icon--xs" />
          <span>Reset timing</span>
        </button>
      </header>

      <div class="field">
        <label class="field__label" for="profile-select">
          Profile
        </label>
        <div class="select-wrap">
          <select
            id="profile-select"
            class="select"
            data-testid="profile-select"
            value={profileId}
            disabled={locked}
            onChange={(event) => onProfileChange(event.currentTarget.value as ProfileId)}
          >
            {PROFILE_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
            <option value="custom">Custom</option>
          </select>
          <ChevronIcon class="icon icon--xs select-wrap__chevron" />
        </div>
        <p class="field__hint">{profileDescription(profileId)}</p>
      </div>

      <div class="field">
        <span class="field__label" id="mode-label">
          Target mode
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

      {draft.mode === 'wpm' ? (
        <div class="field">
          <div class="field__row">
            <label class="field__label" for="wpm-input">
              Target speed
            </label>
            <span class="unit">WPM · 10–160</span>
          </div>
          <div class="speed-row">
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
            <input
              class="range range--accent"
              type="range"
              data-testid="wpm-slider"
              min={WPM_MIN}
              max={WPM_MAX}
              step={1}
              value={sliderWpm}
              disabled={locked}
              aria-label="Target speed slider (words per minute)"
              onInput={(event) => onDraftField('targetWpm', event.currentTarget.value)}
            />
          </div>
          {fieldErrors.targetWpm && (
            <p class="field__error" id="wpm-error" role="alert">
              {fieldErrors.targetWpm}
            </p>
          )}
          <p class="field__hint" id="wpm-help">
            Unpinned keystrokes are scaled toward this active speed.
          </p>
        </div>
      ) : (
        <div class="field">
          <div class="field__row">
            <label class="field__label" for="duration-input">
              Target duration
            </label>
            <span class="unit">mm:ss or seconds</span>
          </div>
          <div class="speed-row">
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
          </div>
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

      <div class="knob-list">
        <KnobRow
          id="countdown-input"
          testId="countdown-input"
          label="Countdown"
          sub="0–15 sec before the field locks"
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
          sub="slips per 100 chars · 0–10"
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
          sub="phrase rewinds per 100 words · 0–20"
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
          sub="multiplies sampled pauses · 0.25–2"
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

      <details class="details advanced" data-testid="advanced-section">
        <summary class="details__summary">
          <span class="details__heading">
            <span class="details__title">Advanced timing</span>
            <span class="details__meta">bounds, pauses, variation</span>
          </span>
          <ChevronIcon class="icon icon--xs details__chevron" />
        </summary>
        <div class="details__body advanced__body">
          <p class="advanced__note">
            All delays in milliseconds. Min must not exceed max; edits switch the profile to Custom.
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
