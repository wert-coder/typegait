import { useMemo } from 'preact/hooks';
import type { Plan } from '../../core/types';
import { formatDelayMs } from '../lib/format';
import { collectPauses, PAUSE_REASON_LABELS, parsePinDraft } from '../lib/plan';
import { ChevronIcon, PinIcon, RewindIcon, TypoIcon } from './Icons';

const MAX_ROWS = 150;

interface TimelineCardProps {
  plan: Plan | null;
  disabledEventIds: readonly string[];
  pins: Readonly<Record<string, number>>;
  pinDrafts: Readonly<Record<string, string>>;
  locked: boolean;
  onToggleEvent: (eventId: string, enabled: boolean) => void;
  onPinInput: (opId: string, raw: string) => void;
  onPinReset: (opId: string) => void;
}

function pauseTime(ms: number): string {
  const totalTenths = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 100));
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

/** Collapsible timeline editor: slip/rewind toggles and per-pause duration pins. */
export function TimelineCard({
  plan,
  disabledEventIds,
  pins,
  pinDrafts,
  locked,
  onToggleEvent,
  onPinInput,
  onPinReset,
}: TimelineCardProps) {
  const events = plan ? plan.events : [];
  const pauses = useMemo(() => (plan ? collectPauses(plan.ops) : []), [plan]);
  const shownEvents = events.slice(0, MAX_ROWS);
  const shownPauses = pauses.slice(0, MAX_ROWS);
  const disabledSet = useMemo(() => new Set(disabledEventIds), [disabledEventIds]);
  const enabledCount = events.reduce((count, event) => count + (disabledSet.has(event.id) ? 0 : 1), 0);

  const summaryMeta = plan
    ? `${enabledCount}/${events.length} events · ${pauses.length} ${pauses.length === 1 ? 'pause' : 'pauses'}`
    : 'no plan yet';

  return (
    <details class="details timeline" data-testid="timeline-section">
      <summary class="details__summary">
        <span class="details__heading">
          <span class="details__title">Timeline</span>
          <span class="details__meta">{summaryMeta}</span>
        </span>
        <ChevronIcon class="icon icon--sm details__chevron" />
      </summary>

      <div class="details__body timeline__body">
        <div class="timeline-block">
          <div class="timeline-block__head">
            <h3 class="timeline-block__title">Events</h3>
            <span class="timeline-block__hint">Uncheck to skip a slip or rewind</span>
          </div>
          <div data-testid="events-list" class="timeline-list-wrap">
            {events.length === 0 ? (
              <p class="empty" data-testid="events-empty">
                {plan
                  ? 'No slips or rewinds in this plan.'
                  : 'Events appear once a plan is ready.'}
              </p>
            ) : (
              <ul class="event-list">
                {shownEvents.map((event) => {
                  const enabled = !disabledSet.has(event.id);
                  return (
                    <li class={`event-row${enabled ? '' : ' is-off'}`} key={event.id} data-testid={`event-row-${event.id}`}>
                      <label class="event-row__label">
                        <input
                          class="checkbox"
                          type="checkbox"
                          data-testid={`event-toggle-${event.id}`}
                          checked={enabled}
                          disabled={locked}
                          onChange={(changeEvent) => onToggleEvent(event.id, changeEvent.currentTarget.checked)}
                        />
                        <span class="event-row__text">
                          <span class="event-row__desc">{event.label}</span>
                          <span class="event-row__meta">
                            <span class={`kind-badge kind-badge--${event.kind}`}>
                              {event.kind === 'mistake' ? (
                                <TypoIcon class="icon icon--xs" />
                              ) : (
                                <RewindIcon class="icon icon--xs" />
                              )}
                              {event.kind}
                            </span>
                            <span class="event-row__ops">
                              {event.opIds.length} {event.opIds.length === 1 ? 'op' : 'ops'}
                            </span>
                            {!enabled && <span class="event-row__off">skipped</span>}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {events.length > MAX_ROWS && (
            <p class="limit-note">
              Showing the first {MAX_ROWS} of {events.length} events. The rest still shape the plan.
            </p>
          )}
        </div>

        <div class="timeline-block">
          <div class="timeline-block__head">
            <h3 class="timeline-block__title">Pauses</h3>
            <span class="timeline-block__hint">Edit ms to pin · reset to unpin</span>
          </div>
          <div data-testid="pause-list" class="timeline-list-wrap">
            {pauses.length === 0 ? (
              <p class="empty" data-testid="pauses-empty">
                {plan ? 'No pauses in this plan.' : 'Pauses appear once a plan is ready.'}
              </p>
            ) : (
              <ul class="pause-list">
                {shownPauses.map((entry) => {
                  const op = entry.op;
                  const isPinned = Object.prototype.hasOwnProperty.call(pins, op.id);
                  const pinValue = pins[op.id];
                  const draft = pinDrafts[op.id];
                  const inputValue =
                    draft !== undefined
                      ? draft
                      : isPinned && pinValue !== undefined
                        ? String(pinValue)
                        : formatDelayMs(op.delayMs);
                  const draftError = draft !== undefined ? parsePinDraft(draft).error : null;
                  return (
                    <li class={`pause-row${isPinned ? ' is-pinned' : ''}`} key={op.id} data-testid={`pause-row-${op.id}`}>
                      <div class="pause-row__top">
                        <div class="pause-row__info">
                          <span class={`pause-dot pause-dot--${op.reason}`} aria-hidden="true" />
                          <span class="pause-row__reason">{PAUSE_REASON_LABELS[op.reason]}</span>
                          <span class="pause-row__time">at {pauseTime(entry.atMs)}</span>
                          {isPinned && (
                            <span class="pin-badge" data-testid={`pause-pinned-${op.id}`}>
                              <PinIcon class="icon icon--xs" />
                              <span>pinned</span>
                            </span>
                          )}
                        </div>
                        <div class="pause-row__edit">
                          <span class="pause-input">
                            <input
                              class="input input--num input--pause"
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step={1}
                              data-testid={`pause-input-${op.id}`}
                              value={inputValue}
                              disabled={locked}
                              aria-label={`${PAUSE_REASON_LABELS[op.reason]} pause at ${pauseTime(entry.atMs)} in milliseconds`}
                              aria-invalid={draftError ? true : undefined}
                              aria-describedby={draftError ? `${op.id}-pin-error` : undefined}
                              onInput={(event) => onPinInput(op.id, event.currentTarget.value)}
                            />
                            <span class="unit" aria-hidden="true">
                              ms
                            </span>
                          </span>
                          {isPinned && (
                            <button
                              type="button"
                              class="btn btn--ghost btn--xxs"
                              data-testid={`pause-reset-${op.id}`}
                              disabled={locked}
                              title="Reset this pause to the planned delay"
                              onClick={() => onPinReset(op.id)}
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      </div>
                      {draftError && (
                        <p class="field-error pause-row__error" id={`${op.id}-pin-error`} role="alert">
                          {draftError}
                        </p>
                      )}
                      {isPinned && (
                        <p class="pause-row__effective" data-testid={`pause-effective-${op.id}`}>
                          effective {formatDelayMs(op.delayMs)} ms · kept through retiming &amp; speed trim
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {pauses.length > MAX_ROWS && (
            <p class="limit-note">
              Showing the first {MAX_ROWS} of {pauses.length} pauses. The rest still run as planned.
            </p>
          )}
        </div>
      </div>
    </details>
  );
}
