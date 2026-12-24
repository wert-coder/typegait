interface KnobRowProps {
  id: string;
  testId: string;
  label: string;
  sub: string;
  value: string;
  onValue: (value: string) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled: boolean;
  error?: string;
  readout?: string;
  readoutTestId?: string;
}

/** Compact console-style numeric control: label on the left, value on the right. */
export function KnobRow({
  id,
  testId,
  label,
  sub,
  value,
  onValue,
  min,
  max,
  step,
  disabled,
  error,
  readout,
  readoutTestId,
}: KnobRowProps) {
  const describedBy = error ? `${id}-error` : `${id}-sub`;
  return (
    <div class={`knob${error ? ' has-error' : ''}`}>
      <div class="knob__meta">
        <label class="knob__label" for={id}>
          {label}
        </label>
        <span class="knob__sub" id={`${id}-sub`}>
          {sub}
        </span>
      </div>
      <div class="knob__side">
        {readout !== undefined && (
          <output class="knob__readout" data-testid={readoutTestId} for={id}>
            {readout}
          </output>
        )}
        <input
          id={id}
          class="input input--num input--knob"
          data-testid={testId}
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onInput={(event) => onValue(event.currentTarget.value)}
        />
      </div>
      {error && (
        <p class="field__error knob__error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
