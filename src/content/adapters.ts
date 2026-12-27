import type { Plan } from '../core/types';
import type { GuardFailure } from './types';
import type { FieldState, EditResult } from './types';
import {
  SUPPORTED_INPUT_TYPES,
  TargetRejection,
  dispatchInputEvent,
  expectedAfterBackspace,
  expectedAfterType,
  hasUnsupportedEditableMarkup,
  isContentEditableElement,
  isEditingHost,
  isAriaDisabled,
  isInputElement,
  isTextAreaElement,
  lastAtomLength,
  measureEditableRangeText,
  planHasLineBreak,
  readEditableSelection,
  readInputRaw,
  resolveTextOffset,
  tryExecCommand,
} from './dom';

/**
 * Sentinel caret stored in FieldState for fields that do not expose a
 * selection API (currently input[type=email] in Chromium). Those fields are
 * tracked by exact value and verified structurally after each native edit.
 */
export const UNKNOWN_CARET = -1;

/** True when `after` is exactly `before` with `atom` inserted once at some index. */
export function isAtomInsertion(before: string, after: string, atom: string): boolean {
  if (atom.length === 0) return false;
  if (after.length !== before.length + atom.length) return false;
  let firstDiff = 0;
  while (firstDiff < before.length && before.charCodeAt(firstDiff) === after.charCodeAt(firstDiff)) {
    firstDiff += 1;
  }
  for (let i = 0; i <= firstDiff; i += 1) {
    if (
      after.startsWith(atom, i) &&
      after.slice(i + atom.length) === before.slice(i)
    ) {
      return true;
    }
  }
  return false;
}

/** True when `after` is exactly `before` with one grapheme cluster deleted. */
export function isSingleAtomDeletion(before: string, after: string): boolean {
  const removedLen = before.length - after.length;
  if (removedLen <= 0) return false;
  let start = 0;
  const max = after.length;
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  const end = start + removedLen;
  if (end > before.length) return false;
  if (after.slice(start) !== before.slice(end)) return false;
  const removed = before.slice(start, end);
  return removed.length === removedLen && lastAtomLength(removed) === removed.length;
}

export interface FieldAdapter {
  readonly kind: 'input' | 'textarea' | 'contenteditable';
  /** Generic type label only, e.g. input[type=text], textarea, contenteditable. */
  readonly label: string;
  /** Runtime guard: still editable, not disabled/readOnly, same type. */
  checkEditable(): GuardFailure | null;
  /** Capture initial state; throws TargetRejection when locking is unsafe. */
  capture(): FieldState;
  /** Reject incompatible plans before any edit; throws TargetRejection. */
  preflight(plan: Plan): void;
  /** Compare live value + selection against the expected state. */
  verify(expected: FieldState): GuardFailure | null;
  type(atom: string, expected: FieldState): EditResult;
  backspace(expected: FieldState): EditResult;
}

function failVerification(message = 'The field rejected or modified the edit.'): EditResult {
  return { ok: false, reasonCode: 'verification-failed', message };
}

/* -------------------------------------------------------------------------- */
/* Input / textarea adapter                                                   */
/* -------------------------------------------------------------------------- */

export class InputLikeAdapter implements FieldAdapter {
  readonly kind: 'input' | 'textarea';
  readonly label: string;
  private readonly inputType: string | null;

  constructor(
    private readonly el: HTMLInputElement | HTMLTextAreaElement,
    kind: 'input' | 'textarea',
    inputType: string | null,
  ) {
    this.kind = kind;
    this.inputType = inputType;
    this.label = kind === 'input' ? `input[type=${inputType ?? 'text'}]` : 'textarea';
  }

  checkEditable(): GuardFailure | null {
    if (this.el.disabled || isAriaDisabled(this.el)) {
      return { reasonCode: 'target-readonly', message: 'The locked field was disabled.' };
    }
    if (this.el.readOnly) {
      return { reasonCode: 'target-readonly', message: 'The locked field became read-only.' };
    }
    if (this.el.tagName !== (this.kind === 'input' ? 'INPUT' : 'TEXTAREA')) {
      return { reasonCode: 'lock-lost', message: 'The locked field was replaced.' };
    }
    if (this.kind === 'input') {
      const currentType = ((this.el as HTMLInputElement).type || 'text').toLowerCase();
      if (currentType !== this.inputType || !SUPPORTED_INPUT_TYPES.has(currentType)) {
        return { reasonCode: 'lock-lost', message: 'The locked field changed type.' };
      }
    }
    return null;
  }

  /**
   * Chromium does not implement selectionStart/selectionEnd/setSelectionRange
   * for input[type=email] (they return null / throw InvalidStateError). Email
   * fields therefore use value-only tracking through native editing commands.
   */
  private get selectionApiAvailable(): boolean {
    return !(this.kind === 'input' && this.inputType === 'email');
  }

  capture(): FieldState {
    const raw = readInputRaw(this.el);
    if (!this.selectionApiAvailable) {
      return { value: raw.value, caret: UNKNOWN_CARET };
    }
    if (raw.start === null || raw.end === null) {
      throw new TargetRejection('unsupported-target', 'The caret position in this field cannot be read.');
    }
    if (raw.start !== raw.end) {
      throw new TargetRejection(
        'selection-moved',
        'Text is selected in the field. Place the caret without selecting text and try again.',
      );
    }
    return { value: raw.value, caret: raw.start };
  }

  preflight(plan: Plan): void {
    if (this.kind === 'input' && planHasLineBreak(plan)) {
      throw new TargetRejection(
        'unsupported-target',
        'This plan contains line breaks, which are not supported in single-line inputs.',
      );
    }
    const max = this.el.maxLength;
    if (typeof max === 'number' && max >= 0) {
      // Track the peak length across every op, not just the final net length:
      // a typo that is corrected later can temporarily exceed maxLength.
      let length = Math.max(0, this.el.value.length);
      let peak = length;
      for (const op of plan.ops) {
        if (op.kind === 'type') {
          length += op.text.length;
          if (length > peak) peak = length;
        } else if (op.kind === 'backspace') {
          length = Math.max(0, length - 1);
        }
      }
      if (peak > max) {
        const needed =
          peak > length
            ? `up to ${peak} characters at its peak`
            : `${length}`;
        throw new TargetRejection(
          'unsupported-target',
          `This field has a maximum length of ${max} characters, but the plan needs ${needed}.`,
        );
      }
    }
  }

  verify(expected: FieldState): GuardFailure | null {
    const raw = readInputRaw(this.el);
    if (raw.value !== expected.value) {
      return { reasonCode: 'verification-failed', message: 'The locked field was modified outside Typegait.' };
    }
    if (!this.selectionApiAvailable) return null;
    if (
      raw.start === null ||
      raw.end === null ||
      raw.start !== raw.end ||
      raw.start !== expected.caret
    ) {
      return { reasonCode: 'selection-moved', message: 'The caret moved inside the locked field.' };
    }
    return null;
  }

  type(atom: string, expected: FieldState): EditResult {
    if (!this.selectionApiAvailable) return this.typeByValue(atom, expected);
    const next = expectedAfterType(expected, atom);
    const doc = this.el.ownerDocument;
    if (!this.matches(expected)) {
      return failVerification('The field state changed before typing.');
    }
    // 1. Native editing command. Line breaks always use the verified fallback
    //    below so newline normalization is identical across engines.
    if (!/[\r\n]/.test(atom)) tryExecCommand(doc, 'insertText', atom);
    if (this.matches(next)) return { ok: true, state: next };
    if (!this.matches(expected)) return failVerification('The field rejected or modified the edit.');
    // 2. Fallback: setRangeText + InputEvent.
    if (typeof this.el.setRangeText !== 'function') return failVerification();
    try {
      this.el.setRangeText(atom, expected.caret, expected.caret, 'end');
      this.setSelection(next.caret);
    } catch {
      return failVerification();
    }
    if (!this.matches(next)) return failVerification();
    dispatchInputEvent(this.el, 'insertText', atom);
    if (this.matches(next)) return { ok: true, state: next };
    return failVerification('The page modified or rejected the edit.');
  }

  backspace(expected: FieldState): EditResult {
    if (!this.selectionApiAvailable) return this.backspaceByValue(expected);
    const next = expectedAfterBackspace(expected);
    if (!next) return failVerification('Backspace could not be applied at the current caret.');
    const doc = this.el.ownerDocument;
    if (!this.matches(expected)) {
      return failVerification('The field state changed before deleting.');
    }
    // 1. Native editing command (Blink's DOM 'delete' at a collapsed caret
    //    deletes the preceding character, i.e. Backspace).
    tryExecCommand(doc, 'delete');
    if (this.matches(next)) return { ok: true, state: next };
    if (!this.matches(expected)) return failVerification('The field rejected or modified the edit.');
    // 2. Fallback: setRangeText + InputEvent.
    if (typeof this.el.setRangeText !== 'function') return failVerification();
    try {
      this.el.setRangeText('', next.caret, expected.caret, 'end');
      this.setSelection(next.caret);
    } catch {
      return failVerification();
    }
    if (!this.matches(next)) return failVerification();
    dispatchInputEvent(this.el, 'deleteContentBackward', null);
    if (this.matches(next)) return { ok: true, state: next };
    return failVerification('The page modified or rejected the edit.');
  }

  /**
   * Value-only typing for fields without a selection API (input[type=email]).
   * The browser inserts at its internal caret; the result must be exactly the
   * previous value with `atom` inserted once, otherwise the session aborts.
   */
  private typeByValue(atom: string, expected: FieldState): EditResult {
    if (atom.length === 0 || /[\r\n]/.test(atom)) return failVerification();
    const before = expected.value;
    if (this.el.value !== before) return failVerification('The field state changed before typing.');
    tryExecCommand(this.el.ownerDocument, 'insertText', atom);
    const after = this.el.value;
    if (after === before) return failVerification('The field rejected or modified the edit.');
    if (!isAtomInsertion(before, after, atom)) {
      return failVerification('The field rejected or modified the edit.');
    }
    return { ok: true, state: { value: after, caret: UNKNOWN_CARET } };
  }

  /** Value-only backspace for fields without a selection API (input[type=email]). */
  private backspaceByValue(expected: FieldState): EditResult {
    const before = expected.value;
    if (this.el.value !== before) return failVerification('The field state changed before deleting.');
    if (before.length === 0) return failVerification('Backspace could not be applied at the current caret.');
    tryExecCommand(this.el.ownerDocument, 'delete');
    const after = this.el.value;
    if (after === before) return failVerification('The field rejected or modified the edit.');
    if (!isSingleAtomDeletion(before, after)) {
      return failVerification('The field rejected or modified the edit.');
    }
    return { ok: true, state: { value: after, caret: UNKNOWN_CARET } };
  }

  private setSelection(caret: number): void {
    this.el.selectionStart = caret;
    this.el.selectionEnd = caret;
  }

  private matches(state: FieldState): boolean {
    const raw = readInputRaw(this.el);
    return raw.value === state.value && raw.start === state.caret && raw.end === state.caret;
  }
}

/* -------------------------------------------------------------------------- */
/* Contenteditable adapter                                                    */
/* -------------------------------------------------------------------------- */

export class ContentEditableAdapter implements FieldAdapter {
  readonly kind = 'contenteditable' as const;
  readonly label = 'contenteditable';

  constructor(private readonly el: HTMLElement) {}

  checkEditable(): GuardFailure | null {
    if (!isContentEditableElement(this.el)) {
      return { reasonCode: 'target-readonly', message: 'The locked field is no longer editable.' };
    }
    if (isAriaDisabled(this.el)) {
      return { reasonCode: 'target-readonly', message: 'The locked field was disabled.' };
    }
    const parent = this.el.parentElement;
    if (parent && isContentEditableElement(parent)) {
      return { reasonCode: 'lock-lost', message: 'The locked field is no longer a plain editable root.' };
    }
    if (hasUnsupportedEditableMarkup(this.el)) {
      return { reasonCode: 'lock-lost', message: 'The locked field content is no longer plain text.' };
    }
    return null;
  }

  capture(): FieldState {
    const sel = readEditableSelection(this.el);
    if (!sel.inside) {
      throw new TargetRejection(
        'selection-moved',
        'Place the caret inside the contenteditable field before the countdown ends.',
      );
    }
    if (!sel.collapsed) {
      throw new TargetRejection(
        'selection-moved',
        'Text is selected in the field. Place the caret without selecting text and try again.',
      );
    }
    const text = this.el.textContent ?? '';
    if (hasUnsupportedEditableMarkup(this.el) || measureEditableRangeText(this.el) !== text) {
      throw new TargetRejection(
        'unsupported-target',
        'This contenteditable field contains formatting or line breaks that Typegait cannot verify safely.',
      );
    }
    if (sel.offset === null || sel.offset < 0 || sel.offset > text.length) {
      throw new TargetRejection('selection-moved', 'The caret position inside the contenteditable field could not be verified.');
    }
    return { value: text, caret: sel.offset };
  }

  preflight(plan: Plan): void {
    if (planHasLineBreak(plan)) {
      throw new TargetRejection(
        'unsupported-target',
        'This plan contains line breaks, which are not supported in contenteditable fields.',
      );
    }
  }

  verify(expected: FieldState): GuardFailure | null {
    const text = this.el.textContent ?? '';
    if (text !== expected.value) {
      return { reasonCode: 'verification-failed', message: 'The locked field was modified outside Typegait.' };
    }
    if (!this.selectionAt(expected.caret)) {
      return { reasonCode: 'selection-moved', message: 'The caret moved inside the locked field.' };
    }
    return null;
  }

  type(atom: string, expected: FieldState): EditResult {
    const next = expectedAfterType(expected, atom);
    const doc = this.el.ownerDocument;
    if (!this.matches(expected)) {
      return failVerification('The field state changed before typing.');
    }
    // 1. Native editing command.
    tryExecCommand(doc, 'insertText', atom);
    if (this.matches(next)) return { ok: true, state: next };
    if (!this.matches(expected)) return failVerification('The field rejected or modified the edit.');
    // 2. Fallback: Range insertion + InputEvent.
    const sel = typeof doc.getSelection === 'function' ? doc.getSelection() : null;
    if (!sel || sel.rangeCount === 0) return failVerification();
    let range: Range;
    try {
      range = sel.getRangeAt(0);
    } catch {
      return failVerification();
    }
    if (!range.collapsed || !this.el.contains(range.startContainer)) return failVerification();
    try {
      const node = doc.createTextNode(atom);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch {
      return failVerification();
    }
    if (!this.matches(next)) return failVerification();
    dispatchInputEvent(this.el, 'insertText', atom);
    if (this.matches(next)) return { ok: true, state: next };
    return failVerification('The page modified or rejected the edit.');
  }

  backspace(expected: FieldState): EditResult {
    const next = expectedAfterBackspace(expected);
    if (!next) return failVerification('Backspace could not be applied at the current caret.');
    const doc = this.el.ownerDocument;
    if (!this.matches(expected)) {
      return failVerification('The field state changed before deleting.');
    }
    // 1. Native editing command.
    tryExecCommand(doc, 'delete');
    if (this.matches(next)) return { ok: true, state: next };
    if (!this.matches(expected)) return failVerification('The field rejected or modified the edit.');
    // 2. Fallback: Range deletion + InputEvent.
    const sel = typeof doc.getSelection === 'function' ? doc.getSelection() : null;
    if (!sel) return failVerification();
    const startPos = resolveTextOffset(this.el, next.caret);
    const endPos = resolveTextOffset(this.el, expected.caret);
    if (!startPos || !endPos) return failVerification();
    try {
      const range = doc.createRange();
      range.setStart(startPos.node, startPos.offset);
      range.setEnd(endPos.node, endPos.offset);
      range.deleteContents();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch {
      return failVerification();
    }
    if (!this.matches(next)) return failVerification();
    dispatchInputEvent(this.el, 'deleteContentBackward', null);
    if (this.matches(next)) return { ok: true, state: next };
    return failVerification('The page modified or rejected the edit.');
  }

  private selectionAt(caret: number): boolean {
    const sel = readEditableSelection(this.el);
    return sel.inside && sel.collapsed && sel.offset === caret;
  }

  private matches(state: FieldState): boolean {
    return (this.el.textContent ?? '') === state.value && this.selectionAt(state.caret);
  }
}

/* -------------------------------------------------------------------------- */
/* Factory                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Build the adapter for an active element. Throws TargetRejection with a clear
 * reason and message for password fields, disabled/read-only fields,
 * unsupported input types, nested contenteditable and non-editable elements.
 */
export function createFieldAdapter(el: Element): FieldAdapter {
  if (isInputElement(el)) {
    const type = (el.type || 'text').toLowerCase();
    if (type === 'password') {
      throw new TargetRejection(
        'unsupported-target',
        'Password fields are not supported. Typegait never types into password fields.',
      );
    }
    if (!SUPPORTED_INPUT_TYPES.has(type)) {
      throw new TargetRejection(
        'unsupported-target',
        `Unsupported input type "${type}". Typegait supports text, search, email, url, and tel inputs, textareas, and plain contenteditable fields.`,
      );
    }
    if (el.disabled || isAriaDisabled(el)) {
      throw new TargetRejection('target-readonly', 'The selected field is disabled.');
    }
    if (el.readOnly) throw new TargetRejection('target-readonly', 'The selected field is read-only.');
    return new InputLikeAdapter(el, 'input', type);
  }
  if (isTextAreaElement(el)) {
    if (el.disabled || isAriaDisabled(el)) {
      throw new TargetRejection('target-readonly', 'The selected field is disabled.');
    }
    if (el.readOnly) throw new TargetRejection('target-readonly', 'The selected field is read-only.');
    return new InputLikeAdapter(el, 'textarea', null);
  }
  if (el instanceof HTMLElement && isContentEditableElement(el)) {
    if (isAriaDisabled(el)) {
      throw new TargetRejection('target-readonly', 'The selected field is disabled.');
    }
    if (!isEditingHost(el)) {
      throw new TargetRejection(
        'unsupported-target',
        'This contenteditable field is nested inside another editable region and is not supported.',
      );
    }
    return new ContentEditableAdapter(el);
  }
  throw new TargetRejection(
    'unsupported-target',
    'This element is not a supported editable text field. Click a text input, textarea, or plain contenteditable field.',
  );
}
