import type { TextStats } from '../../core/types';
import { formatInteger } from '../lib/format';
import { ChevronIcon, ClearIcon, DiceIcon } from './Icons';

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

/** Step 1: paste the text to type. Seed lives in a quiet disclosure. */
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
    <section class="panel script-panel" aria-labelledby="script-heading">
      <header class="panel__head">
        <h2 class="panel__title" id="script-heading">
          Text
        </h2>
        <span class="count-badge" aria-label={`${value.length} of ${maxChars} characters`}>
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
        rows={3}
        maxLength={maxChars}
        spellcheck={false}
        autocomplete="off"
        autocapitalize="off"
        placeholder="Paste the text you want typed into the page…"
        disabled={disabled}
        onInput={(event) => onChange(event.currentTarget.value)}
      />

      <div class="script-meta">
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
          class="btn btn--ghost btn--xs"
          data-testid="clear-text-button"
          onClick={onClear}
          disabled={disabled || value.length === 0}
          title="Clear text, events and pins"
        >
          <ClearIcon class="icon icon--xs" />
          <span>Clear</span>
        </button>
      </div>

      <details class="more" data-testid="seed-section">
        <summary class="more__summary">
          <span class="more__title">Seed</span>
          <span class="more__meta">{seed.trim() === '' ? '—' : seed}</span>
          <ChevronIcon class="icon icon--xs more__chevron" />
        </summary>
        <div class="more__body seed-row">
          <label class="sr-only" for="seed-input">
            Seed
          </label>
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
            class="btn btn--ghost btn--icon"
            data-testid="reroll-seed-button"
            onClick={onRerollSeed}
            disabled={disabled}
            title="Roll a fresh seed"
            aria-label="Reroll seed"
          >
            <DiceIcon class="icon icon--sm" />
          </button>
          <span class="seed-row__hint" id="seed-hint">
            Same seed, same plan
          </span>
        </div>
      </details>
    </section>
  );
}
