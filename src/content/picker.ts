import type { Plan } from '../core/types';
import type { AbortReasonCode } from '../shared/messages';
import { createFieldAdapter } from './adapters';
import {
  TargetRejection,
  hasUnsupportedEditableMarkup,
  isContentEditableElement,
  isElementVisible,
  measureEditableRangeText,
} from './dom';
import { HUD_HOST_ID } from './hud';

export const PICKER_HOST_ID = 'typegait-picker-host';

/** Result of validating one candidate field for the picker. */
export type TargetCheck =
  | { ok: true }
  | { ok: false; reasonCode: AbortReasonCode; message: string };

/**
 * Validates a candidate element before any click or countdown: supported
 * editable control, visible, plain markup, and compatible with the armed
 * plan. Caret/selection is verified after the click (when the browser has
 * placed it) and again when the countdown ends. Never edits anything.
 */
export function checkTarget(target: Element | null, plan: Plan): TargetCheck {
  if (
    !target ||
    target === document.body ||
    target === document.documentElement ||
    (target instanceof Element && target.closest(`#${HUD_HOST_ID}, #${PICKER_HOST_ID}`))
  ) {
    return {
      ok: false,
      reasonCode: 'unsupported-target',
      message: 'This is not a text field. Click a text input, textarea, or plain contenteditable field.',
    };
  }
  if (!(target instanceof HTMLElement)) {
    return {
      ok: false,
      reasonCode: 'unsupported-target',
      message: 'This is not a text field. Click a text input, textarea, or plain contenteditable field.',
    };
  }
  if (!isElementVisible(target)) {
    return {
      ok: false,
      reasonCode: 'unsupported-target',
      message: 'This field is hidden and cannot be typed into.',
    };
  }
  try {
    const adapter = createFieldAdapter(target);
    adapter.preflight(plan);
    if (isContentEditableElement(target)) {
      // The caret only exists once the field is focused; reject rich or
      // multiline markup now so the picker explains it before any click.
      const text = target.textContent ?? '';
      if (hasUnsupportedEditableMarkup(target) || measureEditableRangeText(target) !== text) {
        return {
          ok: false,
          reasonCode: 'unsupported-target',
          message: 'This contenteditable field contains formatting or line breaks that Typegait cannot verify safely.',
        };
      }
    }
    return { ok: true };
  } catch (error) {
    if (error instanceof TargetRejection) {
      return { ok: false, reasonCode: error.reasonCode, message: error.message };
    }
    return {
      ok: false,
      reasonCode: 'error',
      message: 'Could not inspect this field. Try another text box.',
    };
  }
}

/**
 * Resolves the editable candidate under an event target: the input/textarea
 * itself, or the nearest contenteditable host. Non-editable elements resolve
 * to null so hovering page text does not paint a giant invalid outline.
 */
export function resolvePickCandidate(eventTarget: EventTarget | null): HTMLElement | null {
  if (!(eventTarget instanceof Element)) return null;
  if (eventTarget.closest(`#${HUD_HOST_ID}, #${PICKER_HOST_ID}`)) return null;
  if (eventTarget instanceof HTMLInputElement || eventTarget instanceof HTMLTextAreaElement) {
    return eventTarget;
  }
  const editable = eventTarget.closest('[contenteditable]');
  if (editable instanceof HTMLElement) return editable;
  return null;
}

export interface FieldPickerOptions {
  inspect: (target: Element) => TargetCheck;
  /**
   * Confirms a click on a valid-looking field (focus, caret/selection). On
   * failure the picker stays active and explains why; on success the
   * controller has already started the countdown and the picker closes.
   */
  onSelect: (target: HTMLElement) => TargetCheck;
  onCancel: () => void;
  /** Resolved side-panel theme; omitted falls back to prefers-color-scheme. */
  theme?: 'light' | 'dark';
}

const PICKER_CSS = `
:host { all: initial; }
.tg-picker-root {
  --tg-surface: #fffdf9;
  --tg-ink: #2b2622;
  --tg-muted: #6b6055;
  --tg-border: rgba(74, 60, 46, 0.18);
  --tg-accent: #bc4f2b;
  --tg-accent-soft: rgba(188, 79, 43, 0.12);
  --tg-danger: #b5453a;
  --tg-danger-soft: rgba(181, 69, 58, 0.12);
  --tg-ok: #3f6f54;
  --tg-ok-soft: rgba(63, 111, 84, 0.12);
  --tg-shadow: 0 12px 30px rgba(40, 30, 20, 0.22), 0 1px 3px rgba(40, 30, 20, 0.14);
  position: fixed;
  inset: 0;
  pointer-events: none;
  color: var(--tg-ink);
  font: 500 13.5px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  text-align: left;
  user-select: none;
  -webkit-user-select: none;
}
.tg-picker-root[data-theme="dark"] {
  --tg-surface: #211e1b;
  --tg-ink: #f3ede5;
  --tg-muted: #c4b8a9;
  --tg-border: rgba(243, 237, 229, 0.16);
  --tg-accent: #e8784f;
  --tg-accent-soft: rgba(232, 120, 79, 0.16);
  --tg-danger: #f08a7e;
  --tg-danger-soft: rgba(240, 138, 126, 0.16);
  --tg-ok: #7ec89f;
  --tg-ok-soft: rgba(126, 200, 159, 0.16);
  --tg-shadow: 0 14px 34px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.4);
}
@media (prefers-color-scheme: dark) {
  .tg-picker-root:not([data-theme="light"]) {
    --tg-surface: #211e1b;
    --tg-ink: #f3ede5;
    --tg-muted: #c4b8a9;
    --tg-border: rgba(243, 237, 229, 0.16);
    --tg-accent: #e8784f;
    --tg-accent-soft: rgba(232, 120, 79, 0.16);
    --tg-danger: #f08a7e;
    --tg-danger-soft: rgba(240, 138, 126, 0.16);
    --tg-ok: #7ec89f;
    --tg-ok-soft: rgba(126, 200, 159, 0.16);
    --tg-shadow: 0 14px 34px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.4);
  }
}
.tg-banner {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  max-width: min(460px, calc(100vw - 32px));
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 14px;
  border-radius: 999px;
  border: 1px solid var(--tg-border);
  background: var(--tg-surface);
  color: var(--tg-ink);
  box-shadow: var(--tg-shadow);
  font-weight: 600;
  font-size: 13px;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.tg-banner__dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--tg-accent);
  box-shadow: 0 0 0 3px var(--tg-accent-soft);
}
.tg-picker-root[data-state="valid"] .tg-banner__dot { background: var(--tg-ok); }
.tg-picker-root[data-state="invalid"] .tg-banner__dot { background: var(--tg-danger); }
.tg-highlight {
  position: fixed;
  top: 0;
  left: 0;
  box-sizing: border-box;
  border-radius: 7px;
  border: 2px solid var(--tg-accent);
  background: var(--tg-accent-soft);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.35) inset;
  will-change: transform;
}
.tg-highlight[data-kind="valid"] {
  border-color: var(--tg-ok);
  background: var(--tg-ok-soft);
}
.tg-highlight[data-kind="invalid"] {
  border-color: var(--tg-danger);
  background: var(--tg-danger-soft);
}
.tg-reason {
  position: fixed;
  top: 0;
  left: 0;
  box-sizing: border-box;
  max-width: min(320px, calc(100vw - 24px));
  padding: 8px 11px;
  border-radius: 9px;
  border: 1px solid var(--tg-border);
  border-left: 3px solid var(--tg-danger);
  background: var(--tg-surface);
  color: var(--tg-ink);
  box-shadow: var(--tg-shadow);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
[hidden] { display: none !important; }
`;

/**
 * In-page field picker: highlights valid fields on hover, explains invalid
 * ones with a plain reason, selects a valid field on click, and cancels on
 * Esc. The picker never edits the page; it only inspects candidates.
 */
export class FieldPicker {
  private host: HTMLDivElement | null = null;
  private root: HTMLElement | null = null;
  private banner: HTMLElement | null = null;
  private highlight: HTMLElement | null = null;
  private reason: HTMLElement | null = null;
  private hovered: HTMLElement | null = null;
  private hoveredValid = false;
  private active = false;
  private lastInvalidMessage = '';

  constructor(private readonly options: FieldPickerOptions) {}

  get isActive(): boolean {
    return this.active;
  }

  getHost(): HTMLElement | null {
    return this.host;
  }

  getShadowRoot(): ShadowRoot | null {
    return this.host?.shadowRoot ?? null;
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    const doc = document;
    const stale = doc.getElementById(PICKER_HOST_ID);
    if (stale) stale.remove();

    const host = doc.createElement('div');
    host.id = PICKER_HOST_ID;
    host.setAttribute('data-typegait-picker', 'true');
    host.style.cssText =
      'all: initial !important; position: fixed !important; inset: 0 !important;' +
      ' z-index: 2147483646 !important; display: block !important; visibility: visible !important;' +
      ' pointer-events: none !important;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = doc.createElement('style');
    style.textContent = PICKER_CSS;
    shadow.appendChild(style);

    const root = doc.createElement('div');
    root.className = 'tg-picker-root';
    root.setAttribute('data-testid', 'field-picker');
    root.setAttribute('data-state', 'ready');
    if (this.options.theme) root.setAttribute('data-theme', this.options.theme);

    const banner = doc.createElement('div');
    banner.className = 'tg-banner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    const dot = doc.createElement('span');
    dot.className = 'tg-banner__dot';
    dot.setAttribute('aria-hidden', 'true');
    const bannerText = doc.createElement('span');
    bannerText.setAttribute('data-testid', 'picker-banner');
    bannerText.textContent = 'Click a text field to type into it. Esc cancels.';
    banner.append(dot, bannerText);

    const highlight = doc.createElement('div');
    highlight.className = 'tg-highlight';
    highlight.setAttribute('data-testid', 'picker-highlight');
    highlight.setAttribute('data-kind', 'valid');
    highlight.hidden = true;

    const reason = doc.createElement('div');
    reason.className = 'tg-reason';
    reason.setAttribute('data-testid', 'picker-reason');
    reason.setAttribute('role', 'alert');
    reason.hidden = true;

    root.append(banner, highlight, reason);
    shadow.appendChild(root);
    (doc.documentElement ?? doc.body).appendChild(host);

    this.host = host;
    this.root = root;
    this.banner = bannerText;
    this.highlight = highlight;
    this.reason = reason;

    window.addEventListener('mousemove', this.onMouseMove, true);
    window.addEventListener('mousedown', this.onMouseDown, true);
    window.addEventListener('click', this.onClick, true);
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('resize', this.reposition, true);
    document.addEventListener('scroll', this.reposition, true);
  }

  stop(): void {
    if (!this.active && !this.host) return;
    this.active = false;
    window.removeEventListener('mousemove', this.onMouseMove, true);
    window.removeEventListener('mousedown', this.onMouseDown, true);
    window.removeEventListener('click', this.onClick, true);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('resize', this.reposition, true);
    document.removeEventListener('scroll', this.reposition, true);
    if (this.host) this.host.remove();
    this.host = null;
    this.root = null;
    this.banner = null;
    this.highlight = null;
    this.reason = null;
    this.hovered = null;
    this.hoveredValid = false;
  }

  private setState(state: 'ready' | 'valid' | 'invalid'): void {
    if (this.root) this.root.setAttribute('data-state', state);
  }

  private setBanner(text: string): void {
    if (this.banner && this.banner.textContent !== text) this.banner.textContent = text;
  }

  private showReady(detail?: string): void {
    this.hovered = null;
    this.hoveredValid = false;
    this.lastInvalidMessage = '';
    this.setState('ready');
    if (this.highlight) this.highlight.hidden = true;
    if (this.reason) {
      this.reason.hidden = true;
      this.reason.textContent = '';
    }
    this.setBanner(detail ?? 'Click a text field to type into it. Esc cancels.');
  }

  private showValid(target: HTMLElement): void {
    this.hovered = target;
    this.hoveredValid = true;
    this.lastInvalidMessage = '';
    this.setState('valid');
    this.setBanner('Click to type here.');
    if (this.reason) {
      this.reason.hidden = true;
      this.reason.textContent = '';
    }
    this.paintHighlight(target, 'valid');
  }

  private showInvalid(target: HTMLElement, message: string): void {
    this.hovered = target;
    this.hoveredValid = false;
    this.lastInvalidMessage = message;
    this.setState('invalid');
    this.setBanner('This field cannot be used. Pick another text field or press Esc.');
    if (this.reason) {
      this.reason.textContent = message;
      this.reason.hidden = false;
    }
    this.paintHighlight(target, 'invalid');
    this.positionReason(target);
  }

  private paintHighlight(target: HTMLElement, kind: 'valid' | 'invalid'): void {
    const highlight = this.highlight;
    if (!highlight) return;
    let rect: DOMRect;
    try {
      rect = target.getBoundingClientRect();
    } catch {
      highlight.hidden = true;
      return;
    }
    const pad = 3;
    const left = Math.max(0, rect.left - pad);
    const top = Math.max(0, rect.top - pad);
    const width = Math.max(0, rect.width + pad * 2);
    const height = Math.max(0, rect.height + pad * 2);
    highlight.hidden = false;
    highlight.setAttribute('data-kind', kind);
    highlight.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    highlight.style.width = `${Math.round(width)}px`;
    highlight.style.height = `${Math.round(height)}px`;
  }

  private positionReason(target: HTMLElement): void {
    const reason = this.reason;
    if (!reason || reason.hidden) return;
    let rect: DOMRect;
    try {
      rect = target.getBoundingClientRect();
    } catch {
      return;
    }
    const viewportW = typeof window !== 'undefined' ? window.innerWidth || 1024 : 1024;
    const viewportH = typeof window !== 'undefined' ? window.innerHeight || 768 : 768;
    const maxW = Math.min(320, viewportW - 24);
    const left = Math.min(Math.max(12, rect.left), Math.max(12, viewportW - maxW - 12));
    const height = reason.offsetHeight || 48;
    let top = rect.bottom + 10;
    if (top + height > viewportH - 12) top = Math.max(12, rect.top - height - 10);
    reason.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  private reposition = (): void => {
    if (!this.active || !this.hovered) return;
    if (!this.hovered.isConnected) {
      this.showReady();
      return;
    }
    this.paintHighlight(this.hovered, this.hoveredValid ? 'valid' : 'invalid');
    if (!this.hoveredValid && this.lastInvalidMessage) this.positionReason(this.hovered);
  };

  private onMouseMove = (event: MouseEvent): void => {
    if (!this.active) return;
    const candidate = resolvePickCandidate(event.target);
    if (candidate === this.hovered) {
      if (candidate) this.reposition();
      return;
    }
    if (!candidate) {
      this.showReady();
      return;
    }
    const check = this.options.inspect(candidate);
    if (check.ok) this.showValid(candidate);
    else this.showInvalid(candidate, check.message);
  };

  private onMouseDown = (event: MouseEvent): void => {
    if (!this.active) return;
    const candidate = resolvePickCandidate(event.target);
    if (candidate) {
      const check = this.options.inspect(candidate);
      if (check.ok) {
        // Let the browser focus the field and place the caret (default action),
        // but keep the page's own handlers from reacting to the pick click.
        event.stopPropagation();
        return;
      }
    }
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
  };

  private onClick = (event: MouseEvent): void => {
    if (!this.active) return;
    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();

    const candidate = resolvePickCandidate(event.target);
    if (!candidate) {
      this.showReady('That is not a text field. Click a text input, textarea, or editable area.');
      return;
    }
    const check = this.options.inspect(candidate);
    if (!check.ok) {
      this.showInvalid(candidate, check.message);
      return;
    }
    const result = this.options.onSelect(candidate);
    if (result.ok) this.stop();
    else this.showInvalid(candidate, result.message);
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
      this.stop();
      this.options.onCancel();
    }
  };
}
