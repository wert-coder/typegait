import type { TextStats } from '../../core/types';
import { formatInteger } from '../lib/format';
import { ClearIcon, DiceIcon, LockIcon } from './Icons';

interface ScriptCardProps {
  value: string;
  stats: TextStats;
  maxChars: number;
  seed: string;
  seedInvalid: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  onClear: () => void;
  onSeedChange: (value: string) => void;
  onRerollSeed: () => void;
}

export function ScriptCard({
  value,
  stats,
  maxChars,
  seed,
  seedInvalid,
  disabled,
  onChange,
  onClear,
  onSeedChange,
  onRerollSeed,
}: ScriptCardProps) {
  const lineLabel = stats.lines === 1 ? 'line' : 'lines';
  return (
    <section class="card script-card" aria-labelledby="script-heading">
      <header class="card__head">
        <div class="card__title-group">
          <p class="eyebrow">01 · Script</p>
          <h2 class="card__title" id="script-heading">
            What should be typed
          </h2>
        </div>
        <span class="limit-chip" aria-label={`${value.length} of ${maxChars} characters`}>
          {formatInteger(value.length)} / {formatInteger(maxChars)}
        </span>
      </header>

      <label class="sr-only" for="text-input">
        Text to type into the page
      </label>
      <textarea
        id="text-input"
        class="script-input"
        data-testid="text-input"
        value={value}
        rows={5}
        maxLength={maxChars}
        spellcheck={false}
        autocomplete="off"
        autocapitalize="off"
        placeholder="Paste or type the text you want typed into the page…"
        disabled={disabled}
        onInput={(event) => onChange(event.currentTarget.value)}
      />

      <div class="script-foot">
        <ul class="script-stats" aria-label="Live text statistics">
          <li>
            <strong>{formatInteger(stats.chars)}</strong> chars
          </li>
          <li>
            <strong>{formatInteger(stats.words)}</strong> words
          </li>
          <li>
            <strong>{formatInteger(stats.lines)}</strong> {lineLabel}
          </li>
        </ul>
        <button
          type="button"
          class="btn btn--quiet btn--xs"
          data-testid="clear-text-button"
          onClick={onClear}
          disabled={disabled || value.length === 0}
        >
          <ClearIcon class="icon icon--xs" />
          <span>Clear</span>
        </button>
      </div>

      <div class="seed-row">
        <label class="seed-row__label" for="seed-input">
          Seed
        </label>
        <div class="seed-row__control">
          <input
            id="seed-input"
            class="input input--num input--seed"
            data-testid="seed-input"
            type="number"
            inputMode="numeric"
            step={1}
            value={seed}
            disabled={disabled}
            aria-invalid={seedInvalid ? true : undefined}
            aria-describedby="seed-hint"
            onInput={(event) => onSeedChange(event.currentTarget.value)}
          />
          <button
            type="button"
            class="btn btn--quiet btn--icon"
            data-testid="reroll-seed-button"
            onClick={onRerollSeed}
            disabled={disabled}
            title="Roll a fresh seed"
            aria-label="Reroll seed"
          >
            <DiceIcon class="icon icon--sm" />
          </button>
        </div>
        <span class="seed-row__hint" id="seed-hint">
          Same seed → same slips &amp; rewinds
        </span>
      </div>

      <p class="privacy-note">
        <LockIcon class="icon icon--xs" />
        <span>Local only. Text is never sent anywhere.</span>
      </p>
    </section>
  );
}
