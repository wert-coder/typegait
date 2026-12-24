import type { Plan } from '../core/types';
import type { AbortReasonCode } from '../shared/messages';
import type { FieldState } from './types';

export const SUPPORTED_INPUT_TYPES: ReadonlySet<string> = new Set(['text', 'search', 'email', 'url', 'tel']);

/** Thrown while capturing/validating a target or plan (before any edit). */
export class TargetRejection extends Error {
  readonly reasonCode: AbortReasonCode;

  constructor(reasonCode: AbortReasonCode, message: string) {
    super(message);
    this.name = 'TargetRejection';
    this.reasonCode = reasonCode;
  }
}

/* -------------------------------------------------------------------------- */
/* Pure expected-state helpers                                                */
/* -------------------------------------------------------------------------- */

export function expectedAfterType(state: FieldState, atom: string): FieldState {
  const { value, caret } = state;
  return {
    value: value.slice(0, caret) + atom + value.slice(caret),
    caret: caret + atom.length,
  };
}

/** Length in UTF-16 code units of the last grapheme cluster in `text`. */
export function lastAtomLength(text: string): number {
  if (text.length === 0) return 0;
  // Fast path: ASCII (all engine-issued backspaces stay inside ASCII safe runs).
  if (text.charCodeAt(text.length - 1) < 0x80) return 1;
  const SegmenterCtor = (Intl as unknown as { Segmenter?: new (locales?: unknown, options?: { granularity: string }) => { segment(input: string): Iterable<{ segment: string }> } }).Segmenter;
  if (typeof SegmenterCtor === 'function') {
    try {
      const segmenter = new SegmenterCtor(undefined, { granularity: 'grapheme' });
      let last = 1;
      for (const part of segmenter.segment(text)) last = part.segment.length;
      return last;
    } catch {
      /* fall through to code point fallback */
    }
  }
  const lastUnit = text.charCodeAt(text.length - 1);
  if (lastUnit >= 0xdc00 && lastUnit <= 0xdfff && text.length >= 2) {
    const prev = text.charCodeAt(text.length - 2);
    if (prev >= 0xd800 && prev <= 0xdbff) return 2;
  }
  return 1;
}

/** Delete exactly one preceding grapheme cluster. Returns null if impossible. */
export function expectedAfterBackspace(state: FieldState): FieldState | null {
  const { value, caret } = state;
  if (caret <= 0 || caret > value.length) return null;
  const len = lastAtomLength(value.slice(0, caret));
  if (len <= 0 || len > caret) return null;
  return {
    value: value.slice(0, caret - len) + value.slice(caret),
    caret: caret - len,
  };
}

export function planHasLineBreak(plan: Pick<Plan, 'text' | 'ops'>): boolean {
  if (typeof plan.text === 'string' && /[\r\n]/.test(plan.text)) return true;
  for (const op of plan.ops) {
    if (op.kind === 'type' && /[\r\n]/.test(op.text)) return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* DOM capability helpers                                                     */
/* -------------------------------------------------------------------------- */

export function isInputElement(el: Element): el is HTMLInputElement {
  return el.tagName === 'INPUT' && typeof (el as HTMLInputElement).type === 'string';
}

export function isTextAreaElement(el: Element): el is HTMLTextAreaElement {
  return el.tagName === 'TEXTAREA';
}

/**
 * True when the element is editable via contenteditable (the element itself or
 * an ancestor). Uses the native `isContentEditable` when available (Chromium)
 * and falls back to the contenteditable attribute tree for environments such
 * as jsdom that do not implement `isContentEditable`.
 */
export function isContentEditableElement(el: Element): boolean {
  const anyEl = el as Element & { isContentEditable?: unknown };
  if (typeof anyEl.isContentEditable === 'boolean') return anyEl.isContentEditable;
  let node: Element | null = el;
  while (node) {
    const attr = node.getAttribute('contenteditable');
    if (attr !== null) {
      const value = attr.trim().toLowerCase();
      if (value === 'false') return false;
      return true; // '', 'true', 'plaintext-only'
    }
    node = node.parentElement;
  }
  return false;
}

/** True when the element explicitly declares itself disabled to assistive tech. */
export function isAriaDisabled(el: Element): boolean {
  const value = el.getAttribute('aria-disabled');
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

/** The element is the editing host itself (not nested inside another editable). */
export function isEditingHost(el: HTMLElement): boolean {
  if (!isContentEditableElement(el)) return false;
  const parent = el.parentElement;
  return !(parent && isContentEditableElement(parent));
}

/**
 * Visibility check: connected, not hidden, not display:none/visibility:hidden.
 * Uses native checkVisibility() when present (Chromium) and computed style as
 * a fallback (jsdom / older engines).
 */
export function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.hidden) return false;
  const anyEl = el as HTMLElement & { checkVisibility?: (options?: Record<string, boolean>) => boolean };
  if (typeof anyEl.checkVisibility === 'function') {
    try {
      if (!anyEl.checkVisibility({ checkVisibilityCSS: true, checkOpacity: false })) return false;
    } catch {
      try {
        if (!anyEl.checkVisibility()) return false;
      } catch {
        /* fall back to computed style */
      }
    }
  }
  const view = el.ownerDocument.defaultView;
  if (view) {
    try {
      const style = view.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    } catch {
      /* ignore */
    }
  }
  return true;
}

export function dispatchInputEvent(target: HTMLElement, inputType: string, data: string | null): void {
  const doc = target.ownerDocument;
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  const InputEventCtor = view?.InputEvent ?? (globalThis as { InputEvent?: typeof InputEvent }).InputEvent;
  let event: Event;
  if (typeof InputEventCtor === 'function') {
    try {
      event = new InputEventCtor('input', {
        bubbles: true,
        cancelable: false,
        composed: true,
        inputType,
        data,
      });
    } catch {
      event = new Event('input', { bubbles: true, cancelable: false, composed: true });
    }
  } else {
    event = new Event('input', { bubbles: true, cancelable: false, composed: true });
  }
  target.dispatchEvent(event);
}

/** Attempt document.execCommand; returns true only if it reports success. */
export function tryExecCommand(doc: Document, commandId: string, value?: string): boolean {
  try {
    if (typeof doc.execCommand !== 'function') return false;
    if (value === undefined) return doc.execCommand(commandId, false) === true;
    return doc.execCommand(commandId, false, value) === true;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Input / textarea raw state                                                 */
/* -------------------------------------------------------------------------- */

export interface InputRawState {
  value: string;
  start: number | null;
  end: number | null;
}

export function readInputRaw(el: HTMLInputElement | HTMLTextAreaElement): InputRawState {
  let start: number | null = null;
  let end: number | null = null;
  try {
    const s = el.selectionStart;
    const e = el.selectionEnd;
    if (typeof s === 'number' && typeof e === 'number') {
      start = s;
      end = e;
    }
  } catch {
    start = null;
    end = null;
  }
  return { value: el.value, start, end };
}

/* -------------------------------------------------------------------------- */
/* Contenteditable selection helpers                                          */
/* -------------------------------------------------------------------------- */

export interface EditableSelection {
  inside: boolean;
  collapsed: boolean;
  offset: number | null;
}

/** Caret offset relative to the root start, in UTF-16 code units of Range text. */
export function readEditableSelection(root: HTMLElement): EditableSelection {
  const doc = root.ownerDocument;
  const sel = typeof doc.getSelection === 'function' ? doc.getSelection() : null;
  if (!sel || sel.rangeCount === 0) return { inside: false, collapsed: false, offset: null };
  let range: Range;
  try {
    range = sel.getRangeAt(0);
  } catch {
    return { inside: false, collapsed: false, offset: null };
  }
  const inside = root.contains(range.startContainer) && root.contains(range.endContainer);
  const collapsed = range.collapsed;
  if (!inside || !collapsed) return { inside, collapsed, offset: null };
  const pre = doc.createRange();
  pre.selectNodeContents(root);
  try {
    pre.setEnd(range.startContainer, range.startOffset);
  } catch {
    return { inside: true, collapsed, offset: null };
  }
  return { inside: true, collapsed, offset: pre.toString().length };
}

/** Full text of a contenteditable root as measured by Range (for plain check). */
export function measureEditableRangeText(root: HTMLElement): string {
  const doc = root.ownerDocument;
  const range = doc.createRange();
  range.selectNodeContents(root);
  return range.toString();
}

const PLAIN_INLINE_TAGS: ReadonlySet<string> = new Set([
  'B', 'STRONG', 'I', 'EM', 'U', 'S', 'SPAN', 'A', 'CODE', 'MARK', 'SUB', 'SUP', 'SMALL', 'FONT',
]);

/**
 * True when the editable contains markup beyond simple inline phrasing
 * elements (line breaks, blocks, media, nested editables, ...). Such content
 * cannot be tracked safely via textContent + caret offset.
 */
export function hasUnsupportedEditableMarkup(root: HTMLElement): boolean {
  const elements = Array.from(root.querySelectorAll('*'));
  for (const el of elements) {
    if (!PLAIN_INLINE_TAGS.has(el.tagName)) return true;
    if (el.hasAttribute('contenteditable')) return true;
  }
  return false;
}

/** Resolve a text offset within root to a DOM (node, offset) position. */
export function resolveTextOffset(root: HTMLElement, target: number): { node: Node; offset: number } | null {
  if (target < 0) return null;
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  let remaining = target;
  let firstText: Node | null = null;
  let current = walker.nextNode();
  while (current) {
    if (!firstText) firstText = current;
    const len = current.nodeValue ? current.nodeValue.length : 0;
    if (remaining <= len) return { node: current, offset: remaining };
    remaining -= len;
    current = walker.nextNode();
  }
  if (target === 0) return { node: firstText ?? root, offset: 0 };
  if (remaining === 0) return { node: root, offset: root.childNodes.length };
  return null;
}
