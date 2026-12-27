// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ContentEditableAdapter,
  InputLikeAdapter,
  UNKNOWN_CARET,
  createFieldAdapter,
  isAtomInsertion,
  isSingleAtomDeletion,
} from '../../src/content/adapters';
import {
  TargetRejection,
  expectedAfterBackspace,
  expectedAfterType,
  isElementVisible,
  lastAtomLength,
  planHasLineBreak,
} from '../../src/content/dom';
import { addContentEditable, addInput, addTextarea, backspaceOp, cleanupDom, makePlan, replayOps, setCaretInEditable, typeOp } from './helpers';

function installExecCommand(
  impl: (commandId: string, showUI?: boolean, value?: string) => boolean,
): ReturnType<typeof vi.fn> {
  const spy = vi.fn(impl);
  Object.defineProperty(document, 'execCommand', {
    value: spy,
    configurable: true,
    writable: true,
  });
  return spy;
}

function removeExecCommand(): void {
  delete (document as unknown as { execCommand?: unknown }).execCommand;
}

function expectRejection(fn: () => unknown): TargetRejection {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(TargetRejection);
    return error as TargetRejection;
  }
  throw new Error('Expected TargetRejection to be thrown');
}

function newAdapter(el: Element): InputLikeAdapter | ContentEditableAdapter {
  const adapter = createFieldAdapter(el);
  expect(adapter).toBeInstanceOf(InputLikeAdapter);
  return adapter as InputLikeAdapter;
}

beforeEach(() => {
  cleanupDom();
  removeExecCommand();
});

afterEach(() => {
  removeExecCommand();
  cleanupDom();
});

describe('pure editing helpers', () => {
  it('expectedAfterType inserts at the caret and advances it', () => {
    expect(expectedAfterType({ value: '', caret: 0 }, 'a')).toEqual({ value: 'a', caret: 1 });
    expect(expectedAfterType({ value: 'ac', caret: 1 }, 'b')).toEqual({ value: 'abc', caret: 2 });
    expect(expectedAfterType({ value: 'ab', caret: 2 }, '\n')).toEqual({ value: 'ab\n', caret: 3 });
  });

  it('expectedAfterBackspace deletes exactly one preceding atom', () => {
    expect(expectedAfterBackspace({ value: 'abc', caret: 3 })).toEqual({ value: 'ab', caret: 2 });
    expect(expectedAfterBackspace({ value: 'abc', caret: 2 })).toEqual({ value: 'ac', caret: 1 });
    expect(expectedAfterBackspace({ value: 'abc', caret: 0 })).toBeNull();
  });

  it('lastAtomLength handles ASCII, surrogate pairs and combining graphemes', () => {
    expect(lastAtomLength('abc')).toBe(1);
    expect(lastAtomLength('a😀')).toBe(2);
    expect(lastAtomLength('ae\u0301')).toBe(2);
    expect(expectedAfterBackspace({ value: 'a😀', caret: 3 })).toEqual({ value: 'a', caret: 1 });
  });

  it('planHasLineBreak detects newlines in plan text and type ops', () => {
    expect(planHasLineBreak(makePlan([typeOp('a', 10), typeOp('\n', 10)]))).toBe(true);
    expect(planHasLineBreak(makePlan([typeOp('a', 10)], 'a\nb'))).toBe(true);
    expect(planHasLineBreak(makePlan([typeOp('a', 10), typeOp(' ', 10)]))).toBe(false);
  });
});

describe('value-only edit structure helpers', () => {
  it('isAtomInsertion accepts only exact single-atom insertions', () => {
    expect(isAtomInsertion('ab', 'Xab', 'X')).toBe(true);
    expect(isAtomInsertion('ab', 'aXb', 'X')).toBe(true);
    expect(isAtomInsertion('ab', 'abX', 'X')).toBe(true);
    expect(isAtomInsertion('aa', 'aaa', 'a')).toBe(true);
    expect(isAtomInsertion('a😀', 'a😀X', 'X')).toBe(true);
    expect(isAtomInsertion('ab', 'ab', 'X')).toBe(false);
    expect(isAtomInsertion('ab', 'aXbY', 'X')).toBe(false);
    expect(isAtomInsertion('ab', 'aYb', 'X')).toBe(false);
    expect(isAtomInsertion('ab', 'ba', 'X')).toBe(false);
    expect(isAtomInsertion('ab', 'Xab', '')).toBe(false);
  });

  it('isSingleAtomDeletion accepts only removal of one grapheme cluster', () => {
    expect(isSingleAtomDeletion('abc', 'bc')).toBe(true);
    expect(isSingleAtomDeletion('abc', 'ac')).toBe(true);
    expect(isSingleAtomDeletion('abc', 'ab')).toBe(true);
    expect(isSingleAtomDeletion('aaa', 'aa')).toBe(true);
    expect(isSingleAtomDeletion('a😀b', 'ab')).toBe(true);
    expect(isSingleAtomDeletion('ae\u0301b', 'ab')).toBe(true);
    expect(isSingleAtomDeletion('abc', 'abc')).toBe(false);
    expect(isSingleAtomDeletion('abc', 'a')).toBe(false);
    expect(isSingleAtomDeletion('abc', 'cba')).toBe(false);
    expect(isSingleAtomDeletion('', '')).toBe(false);
  });
});

describe('target validation and labels', () => {
  it('rejects password inputs explicitly', () => {
    installExecCommand(() => false);
    const input = addInput({ type: 'password' });
    const rejection = expectRejection(() => createFieldAdapter(input));
    expect(rejection.reasonCode).toBe('unsupported-target');
    expect(rejection.message).toMatch(/password fields are not supported/i);
  });

  it('rejects unsupported input types', () => {
    for (const type of ['number', 'checkbox', 'radio', 'hidden', 'file', 'date', 'color', 'range']) {
      const input = addInput({ type });
      const rejection = expectRejection(() => createFieldAdapter(input));
      expect(rejection.reasonCode, type).toBe('unsupported-target');
      expect(rejection.message, type).toMatch(/unsupported input type/i);
    }
  });

  it('rejects disabled and read-only inputs and textareas', () => {
    const disabledInput = addInput();
    disabledInput.disabled = true;
    let rejection = expectRejection(() => createFieldAdapter(disabledInput));
    expect(rejection.reasonCode).toBe('target-readonly');
    expect(rejection.message).toMatch(/disabled/i);
    disabledInput.remove();

    const readOnlyInput = addInput();
    readOnlyInput.readOnly = true;
    rejection = expectRejection(() => createFieldAdapter(readOnlyInput));
    expect(rejection.reasonCode).toBe('target-readonly');
    expect(rejection.message).toMatch(/read-only/i);
    readOnlyInput.remove();

    const disabledTextarea = addTextarea();
    disabledTextarea.disabled = true;
    rejection = expectRejection(() => createFieldAdapter(disabledTextarea));
    expect(rejection.reasonCode).toBe('target-readonly');
    disabledTextarea.remove();

    const readOnlyTextarea = addTextarea();
    readOnlyTextarea.readOnly = true;
    rejection = expectRejection(() => createFieldAdapter(readOnlyTextarea));
    expect(rejection.reasonCode).toBe('target-readonly');
  });

  it('rejects aria-disabled fields and reports them as non-editable at runtime', () => {
    const input = addInput();
    input.setAttribute('aria-disabled', 'true');
    let rejection = expectRejection(() => createFieldAdapter(input));
    expect(rejection.reasonCode).toBe('target-readonly');
    expect(rejection.message).toMatch(/disabled/i);

    const textarea = addTextarea();
    textarea.setAttribute('aria-disabled', 'true');
    rejection = expectRejection(() => createFieldAdapter(textarea));
    expect(rejection.reasonCode).toBe('target-readonly');

    const editable = addContentEditable({ text: 'hi' });
    editable.setAttribute('aria-disabled', 'true');
    rejection = expectRejection(() => createFieldAdapter(editable));
    expect(rejection.reasonCode).toBe('target-readonly');

    const runtimeInput = addInput();
    const adapter = createFieldAdapter(runtimeInput);
    runtimeInput.setAttribute('aria-disabled', 'true');
    expect(adapter.checkEditable()?.reasonCode).toBe('target-readonly');

    const runtimeEditable = addContentEditable({ text: 'hi' });
    const ceAdapter = createFieldAdapter(runtimeEditable);
    runtimeEditable.setAttribute('aria-disabled', 'true');
    expect(ceAdapter.checkEditable()?.reasonCode).toBe('target-readonly');

    const allowed = addInput();
    allowed.setAttribute('aria-disabled', 'false');
    expect(createFieldAdapter(allowed).kind).toBe('input');
  });

  it('rejects non-editable elements, buttons, selects and body', () => {
    for (const tag of ['div', 'span', 'button', 'select', 'a'] as const) {
      const el = document.createElement(tag);
      document.body.appendChild(el);
      const rejection = expectRejection(() => createFieldAdapter(el));
      expect(rejection.reasonCode, tag).toBe('unsupported-target');
    }
    const rejection = expectRejection(() => createFieldAdapter(document.body));
    expect(rejection.reasonCode).toBe('unsupported-target');
  });

  it('rejects nested contenteditable elements', () => {
    const outer = addContentEditable({ text: 'outer' });
    const inner = document.createElement('div');
    inner.setAttribute('contenteditable', 'true');
    inner.textContent = 'inner';
    outer.appendChild(inner);
    const rejection = expectRejection(() => createFieldAdapter(inner));
    expect(rejection.reasonCode).toBe('unsupported-target');
    // The editing host itself is accepted.
    expect(createFieldAdapter(outer)).toBeInstanceOf(ContentEditableAdapter);
  });

  it('produces generic labels only', () => {
    const text = addInput({ value: 'secret value', id: 'ssn' });
    text.placeholder = 'Social security number';
    expect(createFieldAdapter(text).label).toBe('input[type=text]');
    expect(createFieldAdapter(text).label).not.toContain('secret');
    expect(createFieldAdapter(text).label).not.toContain('ssn');

    const email = addInput({ type: 'email' });
    expect(createFieldAdapter(email).label).toBe('input[type=email]');
    for (const type of ['search', 'url', 'tel'] as const) {
      const el = addInput({ type });
      expect(createFieldAdapter(el).label).toBe(`input[type=${type}]`);
    }
    expect(createFieldAdapter(addTextarea()).label).toBe('textarea');
    const ce = addContentEditable({ text: 'page text here' });
    const ceAdapter = createFieldAdapter(ce);
    expect(ceAdapter.label).toBe('contenteditable');
    expect(ceAdapter.label).not.toContain('page text');
  });
});

describe('InputLikeAdapter capture and preflight', () => {
  it('captures value and collapsed caret', () => {
    const input = addInput({ value: 'hello' });
    input.setSelectionRange(2, 2);
    const adapter = newAdapter(input);
    expect(adapter.capture()).toEqual({ value: 'hello', caret: 2 });
  });

  it('rejects a non-collapsed selection at lock', () => {
    const input = addInput({ value: 'hello' });
    input.setSelectionRange(1, 4);
    const adapter = newAdapter(input);
    const rejection = expectRejection(() => adapter.capture());
    expect(rejection.reasonCode).toBe('selection-moved');
    expect(rejection.message).toMatch(/selected/i);
  });

  it('rejects newline plans for single-line inputs before any edit', () => {
    const input = addInput();
    const adapter = newAdapter(input);
    const plan = makePlan([typeOp('a', 10), typeOp('\n', 10), typeOp('b', 10)]);
    const rejection = expectRejection(() => adapter.preflight(plan));
    expect(rejection.reasonCode).toBe('unsupported-target');
    expect(rejection.message).toMatch(/line breaks/i);
    expect(input.value).toBe('');
  });

  it('allows newline plans for textareas and rejects them for single-line inputs', () => {
    const textarea = addTextarea();
    const adapter = newAdapter(textarea);
    const plan = makePlan([typeOp('a', 10), typeOp('\n', 10), typeOp('b', 10)]);
    expect(() => adapter.preflight(plan)).not.toThrow();
    const inputAdapter = newAdapter(addInput());
    expect(() => inputAdapter.preflight(plan)).toThrow(TargetRejection);
  });

  it('rejects plans that exceed maxlength before editing', () => {
    const input = addInput({ value: 'abc' });
    input.maxLength = 6;
    const adapter = newAdapter(input);
    const plan = makePlan([typeOp('d', 10), typeOp('e', 10), typeOp('f', 10), typeOp('g', 10)]);
    const rejection = expectRejection(() => adapter.preflight(plan));
    expect(rejection.reasonCode).toBe('unsupported-target');
    expect(rejection.message).toMatch(/maximum length of 6/i);
    expect(input.value).toBe('abc');
  });

  it('rejects plans whose peak length exceeds maxlength even when the final text fits', () => {
    const input = addInput();
    input.maxLength = 5;
    const adapter = newAdapter(input);
    // Typing "Hellox", then correcting the stray "x" with a backspace:
    // the final text "Hello" is 5 chars, but the intermediate peak is 6.
    const plan = makePlan(
      [
        typeOp('H', 5),
        typeOp('e', 5),
        typeOp('l', 5),
        typeOp('l', 5),
        typeOp('o', 5),
        typeOp('x', 5),
        backspaceOp(5),
      ],
      'Hello',
    );
    const rejection = expectRejection(() => adapter.preflight(plan));
    expect(rejection.reasonCode).toBe('unsupported-target');
    expect(rejection.message).toMatch(/maximum length of 5/i);
    expect(rejection.message).toMatch(/up to 6 characters at its peak/i);
    expect(input.value).toBe('');
  });
});

describe('InputLikeAdapter edits via fallback (setRangeText + InputEvent)', () => {
  it('types characters at the end of a field', () => {
    const input = addInput();
    const adapter = newAdapter(input);
    let state = adapter.capture();
    for (const ch of ['H', 'i']) {
      const result = adapter.type(ch, state);
      expect(result.ok).toBe(true);
      if (result.ok) state = result.state;
    }
    expect(input.value).toBe('Hi');
    expect(state).toEqual({ value: 'Hi', caret: 2 });
    expect(input.selectionStart).toBe(2);
    expect(input.selectionEnd).toBe(2);
    expect(adapter.verify(state)).toBeNull();
  });

  it('inserts at a mid-field caret and deletes exactly one preceding character', () => {
    const input = addInput({ value: 'ac' });
    input.setSelectionRange(1, 1);
    const adapter = newAdapter(input);
    let state = adapter.capture();
    const typed = adapter.type('b', state);
    expect(typed.ok).toBe(true);
    if (!typed.ok) return;
    state = typed.state;
    expect(input.value).toBe('abc');
    expect(state).toEqual({ value: 'abc', caret: 2 });

    const deleted = adapter.backspace(state);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    state = deleted.state;
    expect(input.value).toBe('ac');
    expect(input.selectionStart).toBe(1);
    expect(state).toEqual({ value: 'ac', caret: 1 });
  });

  it('dispatches bubbling InputEvents with the right inputType and data', () => {
    const input = addInput({ value: 'ab' });
    input.setSelectionRange(2, 2);
    const adapter = newAdapter(input);
    let state = adapter.capture();
    const events: InputEvent[] = [];
    document.body.addEventListener('input', (event) => {
      events.push(event as InputEvent);
    });
    const typed = adapter.type('c', state);
    expect(typed.ok).toBe(true);
    if (typed.ok) state = typed.state;
    const deleted = adapter.backspace(state);
    expect(deleted.ok).toBe(true);
    expect(events).toHaveLength(2);
    expect(events[0]?.inputType).toBe('insertText');
    expect(events[0]?.data).toBe('c');
    expect(events[0]?.bubbles).toBe(true);
    expect(events[1]?.inputType).toBe('deleteContentBackward');
    expect(events[1]?.data).toBeNull();
  });

  it('supports newlines in a textarea through the fallback path', () => {
    const textarea = addTextarea();
    const adapter = newAdapter(textarea);
    let state = adapter.capture();
    for (const ch of ['a', '\n', 'b']) {
      const result = adapter.type(ch, state);
      expect(result.ok).toBe(true);
      if (result.ok) state = result.state;
    }
    expect(textarea.value).toBe('a\nb');
    expect(state).toEqual({ value: 'a\nb', caret: 3 });
    expect(adapter.verify(state)).toBeNull();
  });

  it('falls back when execCommand returns false or throws', () => {
    const input = addInput();
    const adapter = newAdapter(input);
    let state = adapter.capture();
    installExecCommand(() => false);
    let result = adapter.type('a', state);
    expect(result.ok).toBe(true);
    if (result.ok) state = result.state;
    installExecCommand(() => {
      throw new Error('denied');
    });
    result = adapter.type('b', state);
    expect(result.ok).toBe(true);
    if (result.ok) state = result.state;
    expect(input.value).toBe('ab');
  });

  it('uses and verifies the native execCommand path first', () => {
    const input = addInput({ value: 'ac' });
    input.setSelectionRange(1, 1);
    const adapter = newAdapter(input);
    let state = adapter.capture();
    const exec = installExecCommand((command, _ui, value) => {
      const start = input.selectionStart ?? 0;
      const end = input.selectionEnd ?? start;
      if (command === 'insertText') {
        input.setRangeText(value ?? '', start, end, 'end');
        return true;
      }
      if (command === 'delete') {
        input.setRangeText('', start - 1, start, 'end');
        return true;
      }
      return false;
    });
    const typed = adapter.type('b', state);
    expect(typed.ok).toBe(true);
    if (typed.ok) state = typed.state;
    expect(exec).toHaveBeenCalledWith('insertText', false, 'b');
    const deleted = adapter.backspace(state);
    expect(deleted.ok).toBe(true);
    if (deleted.ok) state = deleted.state;
    expect(exec).toHaveBeenCalledWith('delete', false);
    expect(input.value).toBe('ac');
    expect(state).toEqual({ value: 'ac', caret: 1 });
  });

  it('falls back when native execCommand claims success but changes nothing', () => {
    const input = addInput();
    const adapter = newAdapter(input);
    const state = adapter.capture();
    installExecCommand(() => true);
    const result = adapter.type('x', state);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.state).toEqual({ value: 'x', caret: 1 });
    expect(input.value).toBe('x');
  });

  it('aborts verification-failed when the native command modifies the field differently', () => {
    const input = addInput({ value: 'ab' });
    input.setSelectionRange(2, 2);
    const adapter = newAdapter(input);
    const state = adapter.capture();
    installExecCommand(() => {
      input.value = 'abZ!';
      input.setSelectionRange(4, 4);
      return true;
    });
    const result = adapter.type('c', state);
    expect(result).toEqual({
      ok: false,
      reasonCode: 'verification-failed',
      message: expect.stringMatching(/rejected or modified/i) as unknown as string,
    });
    expect(input.value).toBe('abZ!');
  });

  it('aborts verification-failed when a page listener reverts the fallback edit', () => {
    const input = addInput({ value: 'ab' });
    input.setSelectionRange(2, 2);
    const adapter = newAdapter(input);
    const state = adapter.capture();
    input.addEventListener('input', () => {
      input.value = 'ab';
      input.setSelectionRange(2, 2);
    });
    const result = adapter.type('c', state);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reasonCode).toBe('verification-failed');
      expect(result.message).toMatch(/modified or rejected/i);
    }
    expect(input.value).toBe('ab');
  });

  it('verify() detects value changes and caret movement, including selections', () => {
    const input = addInput({ value: 'hello' });
    input.setSelectionRange(5, 5);
    const adapter = newAdapter(input);
    const state = adapter.capture();
    expect(adapter.verify(state)).toBeNull();

    input.setSelectionRange(3, 3);
    const moved = adapter.verify(state);
    expect(moved?.reasonCode).toBe('selection-moved');

    input.setSelectionRange(2, 4);
    expect(adapter.verify(state)?.reasonCode).toBe('selection-moved');

    input.setSelectionRange(5, 5);
    input.value = 'hello!';
    const valueChanged = adapter.verify(state);
    expect(valueChanged?.reasonCode).toBe('verification-failed');
  });

  it('refuses to edit when the live state does not match the expected state', () => {
    const input = addInput({ value: 'ab' });
    input.setSelectionRange(2, 2);
    const adapter = newAdapter(input);
    const state = adapter.capture();
    input.value = 'abx';
    input.setSelectionRange(3, 3);
    const result = adapter.type('c', state);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasonCode).toBe('verification-failed');
    expect(input.value).toBe('abx');
  });

  it('checkEditable() reports disabled, read-only and type changes', () => {
    const input = addInput({ value: 'ab' });
    const adapter = newAdapter(input);
    expect(adapter.checkEditable()).toBeNull();

    input.readOnly = true;
    expect(adapter.checkEditable()?.reasonCode).toBe('target-readonly');
    expect(adapter.checkEditable()?.message).toMatch(/read-only/i);
    input.readOnly = false;

    input.disabled = true;
    expect(adapter.checkEditable()?.reasonCode).toBe('target-readonly');
    expect(adapter.checkEditable()?.message).toMatch(/disabled/i);
    input.disabled = false;

    input.type = 'password';
    const changed = adapter.checkEditable();
    expect(changed?.reasonCode).toBe('lock-lost');
    expect(changed?.message).toMatch(/changed type/i);
    expect(adapter.checkEditable()).not.toBeNull();
  });

  it('textarea newline insertion always uses the verified fallback (never execCommand)', () => {
    const textarea = addTextarea();
    const adapter = newAdapter(textarea);
    let state = adapter.capture();
    const exec = installExecCommand(() => true);
    const NL = String.fromCharCode(10);
    const result = adapter.type(NL, state);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    state = result.state;
    expect(exec).not.toHaveBeenCalled();
    expect(textarea.value).toBe(NL);
    expect(state).toEqual({ value: NL, caret: 1 });
    const typed = adapter.type('a', state);
    expect(typed.ok).toBe(true);
    expect(exec).toHaveBeenCalledWith('insertText', false, 'a');
  });
});

describe('InputLikeAdapter email (no selection API, value-only tracking)', () => {
  it('capture() returns the value with an unknown caret sentinel', () => {
    const email = addInput({ type: 'email', value: 'ab' });
    const adapter = newAdapter(email);
    expect(adapter.capture()).toEqual({ value: 'ab', caret: UNKNOWN_CARET });
  });

  it('types and backspaces at the browser-internal caret with structural verification', () => {
    const email = addInput({ type: 'email', value: 'ab' });
    let caret = 1;
    const exec = installExecCommand((command, _ui, value) => {
      if (command === 'insertText') {
        const atom = value ?? '';
        email.value = email.value.slice(0, caret) + atom + email.value.slice(caret);
        caret += atom.length;
        return true;
      }
      if (command === 'delete') {
        if (caret <= 0) return false;
        email.value = email.value.slice(0, caret - 1) + email.value.slice(caret);
        caret -= 1;
        return true;
      }
      return false;
    });
    const adapter = newAdapter(email);
    let state = adapter.capture();
    expect(state).toEqual({ value: 'ab', caret: UNKNOWN_CARET });

    const typed = adapter.type('X', state);
    expect(typed.ok).toBe(true);
    if (!typed.ok) return;
    state = typed.state;
    expect(email.value).toBe('aXb');
    expect(state).toEqual({ value: 'aXb', caret: UNKNOWN_CARET });
    expect(exec).toHaveBeenLastCalledWith('insertText', false, 'X');
    expect(adapter.verify(state)).toBeNull();

    const deleted = adapter.backspace(state);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    state = deleted.state;
    expect(email.value).toBe('ab');
    expect(state).toEqual({ value: 'ab', caret: UNKNOWN_CARET });
    expect(exec).toHaveBeenLastCalledWith('delete', false);
    expect(adapter.verify(state)).toBeNull();
  });

  it('verify() checks only the value because no caret is exposed', () => {
    const email = addInput({ type: 'email', value: 'ab' });
    const adapter = newAdapter(email);
    const state = adapter.capture();
    expect(adapter.verify(state)).toBeNull();
    email.value = 'abx';
    const failure = adapter.verify(state);
    expect(failure?.reasonCode).toBe('verification-failed');
    expect(failure?.message).toBe('The locked field was modified outside Typegait.');
  });

  it('aborts when the native command fails, does nothing, or produces an unexpected value', () => {
    const email = addInput({ type: 'email', value: 'ab' });
    const adapter = newAdapter(email);
    const state = adapter.capture();

    installExecCommand(() => false);
    let result = adapter.type('c', state);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasonCode).toBe('verification-failed');
    expect(email.value).toBe('ab');

    installExecCommand(() => true);
    result = adapter.type('c', state);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/rejected or modified/i);
    expect(email.value).toBe('ab');

    installExecCommand((_command, _ui, value) => {
      email.value = `ZZ${value ?? ''}`;
      return true;
    });
    result = adapter.type('c', state);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/rejected or modified/i);
    expect(email.value).toBe('ZZc');

    // Value drift before the edit is rejected without calling execCommand.
    email.value = 'changed';
    const exec = installExecCommand(() => true);
    result = adapter.type('c', state);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toBe('The field state changed before typing.');
    expect(exec).not.toHaveBeenCalled();
    expect(email.value).toBe('changed');
  });

  it('backspace rejects deletions that are not exactly one preceding grapheme', () => {
    const email = addInput({ type: 'email', value: 'abc' });
    const adapter = newAdapter(email);
    const state = adapter.capture();

    installExecCommand(() => {
      email.value = 'a';
      return true;
    });
    let result = adapter.backspace(state);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/rejected or modified/i);
    expect(email.value).toBe('a');

    email.value = 'abc';
    installExecCommand(() => true); // caret at start / no-op
    result = adapter.backspace(state);
    expect(result.ok).toBe(false);
    expect(email.value).toBe('abc');
  });

  it('backspace on an empty email fails verification', () => {
    const email = addInput({ type: 'email', value: '' });
    const adapter = newAdapter(email);
    const state = adapter.capture();
    const exec = installExecCommand(() => true);
    const result = adapter.backspace(state);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toMatch(/Backspace could not be applied/);
    expect(exec).not.toHaveBeenCalled();
  });
});

describe('ContentEditableAdapter', () => {
  function makeEditable(text: string, caret: number): { el: HTMLDivElement; adapter: ContentEditableAdapter } {
    const el = addContentEditable({ text });
    setCaretInEditable(el, caret);
    const adapter = createFieldAdapter(el);
    expect(adapter).toBeInstanceOf(ContentEditableAdapter);
    return { el, adapter: adapter as ContentEditableAdapter };
  }

  it('captures textContent and caret offset relative to the root', () => {
    const { adapter } = makeEditable('hello', 3);
    expect(adapter.capture()).toEqual({ value: 'hello', caret: 3 });
  });

  it('rejects non-collapsed selections, selections outside the root and rich markup', () => {
    const el = addContentEditable({ text: 'hello' });
    const adapter = createFieldAdapter(el) as ContentEditableAdapter;
    // No selection at all.
    window.getSelection()?.removeAllRanges();
    let rejection = expectRejection(() => adapter.capture());
    expect(rejection.reasonCode).toBe('selection-moved');

    // Selection in another element.
    const other = addContentEditable({ text: 'other' });
    setCaretInEditable(other, 1);
    rejection = expectRejection(() => adapter.capture());
    expect(rejection.reasonCode).toBe('selection-moved');

    // Non-collapsed selection inside the root.
    const range = document.createRange();
    range.setStart(el.firstChild as Node, 1);
    range.setEnd(el.firstChild as Node, 3);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    rejection = expectRejection(() => adapter.capture());
    expect(rejection.reasonCode).toBe('selection-moved');
    expect(rejection.message).toMatch(/selected/i);

    // Rich markup (line break) cannot be measured consistently.
    const rich = addContentEditable({ html: 'a<br>b' });
    setCaretInEditable(rich, 1);
    const richAdapter = createFieldAdapter(rich) as ContentEditableAdapter;
    rejection = expectRejection(() => richAdapter.capture());
    expect(rejection.reasonCode).toBe('unsupported-target');
  });

  it('accepts an empty contenteditable with caret at root start', () => {
    const el = addContentEditable({ text: '' });
    setCaretInEditable(el, 0);
    const adapter = createFieldAdapter(el) as ContentEditableAdapter;
    expect(adapter.capture()).toEqual({ value: '', caret: 0 });
  });

  it('rejects newline plans before any edit', () => {
    const { el, adapter } = makeEditable('', 0);
    const plan = makePlan([typeOp('a', 10), typeOp('\n', 10)]);
    const rejection = expectRejection(() => adapter.preflight(plan));
    expect(rejection.reasonCode).toBe('unsupported-target');
    expect(rejection.message).toMatch(/line breaks/i);
    expect(el.textContent).toBe('');
  });

  it('falls back to Range insertion and deletion with verification', () => {
    const { el, adapter } = makeEditable('ac', 1);
    let state = adapter.capture();
    const events: InputEvent[] = [];
    el.addEventListener('input', (event) => {
      events.push(event as InputEvent);
    });

    const typed = adapter.type('b', state);
    expect(typed.ok).toBe(true);
    if (!typed.ok) return;
    state = typed.state;
    expect(el.textContent).toBe('abc');
    expect(state).toEqual({ value: 'abc', caret: 2 });
    expect(adapter.verify(state)).toBeNull();

    const deleted = adapter.backspace(state);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    state = deleted.state;
    expect(el.textContent).toBe('ac');
    expect(state).toEqual({ value: 'ac', caret: 1 });
    expect(adapter.verify(state)).toBeNull();

    expect(events).toHaveLength(2);
    expect(events[0]?.inputType).toBe('insertText');
    expect(events[0]?.data).toBe('b');
    expect(events[0]?.bubbles).toBe(true);
    expect(events[1]?.inputType).toBe('deleteContentBackward');
    expect(events[1]?.data).toBeNull();
  });

  it('types into an empty contenteditable and then deletes', () => {
    const { el, adapter } = makeEditable('', 0);
    let state = adapter.capture();
    for (const ch of ['a', 'b']) {
      const result = adapter.type(ch, state);
      expect(result.ok).toBe(true);
      if (result.ok) state = result.state;
    }
    expect(el.textContent).toBe('ab');
    expect(state).toEqual({ value: 'ab', caret: 2 });
    const deleted = adapter.backspace(state);
    expect(deleted.ok).toBe(true);
    if (deleted.ok) state = deleted.state;
    expect(el.textContent).toBe('a');
    expect(state).toEqual({ value: 'a', caret: 1 });
  });

  it('uses the native execCommand path first when it verifies', () => {
    const { el, adapter } = makeEditable('abcd', 2);
    let state = adapter.capture();
    const exec = installExecCommand((command, _ui, value) => {
      if (command === 'insertText' && value === 'X') {
        el.textContent = 'abXcd';
        setCaretInEditable(el, 3);
        return true;
      }
      if (command === 'delete') {
        el.textContent = 'abcd';
        setCaretInEditable(el, 2);
        return true;
      }
      return false;
    });
    const typed = adapter.type('X', state);
    expect(typed.ok).toBe(true);
    if (!typed.ok) return;
    state = typed.state;
    expect(exec).toHaveBeenCalledWith('insertText', false, 'X');
    expect(state).toEqual({ value: 'abXcd', caret: 3 });
    expect(el.textContent).toBe('abXcd');

    const deleted = adapter.backspace(state);
    expect(deleted.ok).toBe(true);
    if (deleted.ok) state = deleted.state;
    expect(exec).toHaveBeenCalledWith('delete', false);
    expect(el.textContent).toBe('abcd');
    expect(state).toEqual({ value: 'abcd', caret: 2 });
  });

  it('aborts when the native command corrupts the editable', () => {
    const { el, adapter } = makeEditable('abcd', 2);
    const state = adapter.capture();
    installExecCommand(() => {
      el.textContent = 'totally different';
      setCaretInEditable(el, 3);
      return true;
    });
    const result = adapter.type('X', state);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasonCode).toBe('verification-failed');
  });

  it('aborts verification-failed when a page listener rewrites the fallback edit', () => {
    const { el, adapter } = makeEditable('abcd', 2);
    const state = adapter.capture();
    el.addEventListener('input', () => {
      el.textContent = 'abcd';
      setCaretInEditable(el, 2);
    });
    const result = adapter.type('X', state);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reasonCode).toBe('verification-failed');
      expect(result.message).toMatch(/modified or rejected/i);
    }
    expect(el.textContent).toBe('abcd');
  });

  it('does not edit outside the locked root when the selection escapes', () => {
    const { el, adapter } = makeEditable('abcd', 2);
    const state = adapter.capture();
    const other = addContentEditable({ text: 'other' });
    setCaretInEditable(other, 0);
    const result = adapter.type('X', state);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reasonCode).toBe('verification-failed');
    expect(el.textContent).toBe('abcd');
    expect(other.textContent).toBe('other');
  });

  it('verify() detects text and selection drift', () => {
    const { el, adapter } = makeEditable('hello', 5);
    const state = adapter.capture();
    expect(adapter.verify(state)).toBeNull();

    setCaretInEditable(el, 2);
    expect(adapter.verify(state)?.reasonCode).toBe('selection-moved');

    setCaretInEditable(el, 5);
    el.textContent = 'hello!';
    setCaretInEditable(el, 6);
    expect(adapter.verify(state)?.reasonCode).toBe('verification-failed');
  });

  it('checkEditable() reports when the editable root is no longer editable', () => {
    const { el, adapter } = makeEditable('ab', 2);
    expect(adapter.checkEditable()).toBeNull();
    el.setAttribute('contenteditable', 'false');
    const failure = adapter.checkEditable();
    expect(failure?.reasonCode).toBe('target-readonly');
    expect(failure?.message).toMatch(/no longer editable/i);
  });
});

describe('isElementVisible', () => {
  it('uses computed style fallback when checkVisibility is unavailable', () => {
    const input = addInput();
    expect(isElementVisible(input)).toBe(true);
    input.style.display = 'none';
    expect(isElementVisible(input)).toBe(false);
    input.style.display = '';
    input.style.visibility = 'hidden';
    expect(isElementVisible(input)).toBe(false);
    input.style.visibility = '';
    input.hidden = true;
    expect(isElementVisible(input)).toBe(false);
    input.hidden = false;
    input.remove();
    expect(isElementVisible(input)).toBe(false);
  });

  it('honors native checkVisibility when present', () => {
    const input = addInput();
    const checkVisibility = vi.fn(() => false);
    Object.defineProperty(input, 'checkVisibility', { value: checkVisibility, configurable: true });
    expect(isElementVisible(input)).toBe(false);
    expect(checkVisibility).toHaveBeenCalled();
  });
});

describe('replay sanity for plan builders', () => {
  it('replayOps matches appended and deleted text', () => {
    expect(
      replayOps([
        typeOp('a', 1),
        typeOp('b', 1),
        { id: 'b', kind: 'backspace', role: 'correction', delayMs: 1, eventId: 'evt-b' },
        typeOp('c', 1),
      ]),
    ).toBe('ac');
  });
});
