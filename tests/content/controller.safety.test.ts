// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ContentController,
  INITIAL_SETTLE_MS,
  isAbortingKeydown,
  isExtensionCommandCombo,
} from '../../src/content/controller';
import { UNKNOWN_CARET } from '../../src/content/adapters';
import type { PlanOp } from '../../src/core/types';
import type { ChromeMock } from './helpers';
import {
  addContentEditable,
  addInput,
  addTextarea,
  armMessage,
  backspaceOp,
  cleanupDom,
  dispatchKeydown,
  installChromeMock,
  lastState,
  resetOpSeq,
  send,
  setCaretInEditable,
  setDocumentVisibility,
  typeOp,
} from './helpers';

let mock: ChromeMock;
let controller: ContentController;

function hudHost(): HTMLElement | null {
  return document.getElementById('typegait-hud-host');
}

function hudEl(testId: string): HTMLElement {
  const el = hudHost()?.shadowRoot?.querySelector(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`HUD element not found: ${testId}`);
  return el as HTMLElement;
}

function hudStatus(): string {
  return hudEl('hud-status').textContent ?? '';
}

interface ArmResult {
  ok: boolean;
  phase: string;
  error?: string;
}

function arm(ops: PlanOp[], options: Parameters<typeof armMessage>[1] = {}): ArmResult {
  return send(controller, armMessage(ops, options)).response as ArmResult;
}

/** Arms + finishes countdown for the focused element (already focused). */
async function activate(ops: PlanOp[], sessionId = 'sess-safety'): Promise<void> {
  const response = arm(ops, { countdownMs: 0, sessionId });
  expect(response.ok).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(controller.getPhase()).toBe('active');
}

/** Focused text input with optional starting value and collapsed caret. */
function focusedInput(options: { value?: string; caret?: number; id?: string } = {}): HTMLInputElement {
  const input = addInput({ value: options.value ?? '', id: options.id ?? 'locked-input' });
  if (options.value !== undefined) input.setSelectionRange(options.caret ?? options.value.length, options.caret ?? options.value.length);
  return input;
}

function dispatchSelectionChange(): void {
  document.dispatchEvent(new Event('selectionchange', { bubbles: true }));
}

function countMessages(): number {
  return mock.allMessages.length;
}

/** Advances time while no new state should be emitted and no DOM change may happen. */
async function expectQuiet(ms: number, before = countMessages()): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  expect(mock.allMessages.length).toBe(before);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  cleanupDom();
  resetOpSeq();
  setDocumentVisibility('visible');
  delete (document as unknown as { execCommand?: unknown }).execCommand;
  mock = installChromeMock();
  controller = new ContentController();
});

afterEach(() => {
  controller.dispose();
  setDocumentVisibility('visible');
  delete (document as unknown as { execCommand?: unknown }).execCommand;
  vi.useRealTimers();
  cleanupDom();
  delete (globalThis as { chrome?: unknown }).chrome;
});

/* -------------------------------------------------------------------------- */
/* Keyboard classification                                                    */
/* -------------------------------------------------------------------------- */

describe('keydown classification helpers', () => {
  it('recognizes only the Alt+Shift+P / Alt+Shift+X extension combos', () => {
    expect(isExtensionCommandCombo({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyP', key: 'P' })).toBe(true);
    expect(isExtensionCommandCombo({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyX', key: 'X' })).toBe(true);
    expect(isExtensionCommandCombo({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: '', key: 'p' })).toBe(true);
    expect(isExtensionCommandCombo({ altKey: false, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyP', key: 'P' })).toBe(false);
    expect(isExtensionCommandCombo({ altKey: true, shiftKey: false, ctrlKey: false, metaKey: false, code: 'KeyP', key: 'p' })).toBe(false);
    expect(isExtensionCommandCombo({ altKey: true, shiftKey: true, ctrlKey: true, metaKey: false, code: 'KeyP', key: 'P' })).toBe(false);
    expect(isExtensionCommandCombo({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyA', key: 'a' })).toBe(false);
  });

  it('treats modifiers as harmless and printable/editing keys as typing input', () => {
    for (const key of ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph', '']) {
      expect(isAbortingKeydown({ altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, code: '', key }), key).toBe(false);
    }
    for (const key of ['a', 'Z', '1', ' ', '.', 'Backspace', 'Enter', 'Tab', 'Delete']) {
      expect(isAbortingKeydown({ altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, code: '', key }), key).toBe(true);
    }
    for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape', 'F1', 'Dead', 'Process', 'Unidentified']) {
      expect(isAbortingKeydown({ altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, code: '', key }), key).toBe(false);
    }
    expect(isAbortingKeydown({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyP', key: 'P' })).toBe(false);
    expect(isAbortingKeydown({ altKey: false, shiftKey: true, ctrlKey: false, metaKey: false, code: 'KeyP', key: 'P' })).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Focus changes                                                              */
/* -------------------------------------------------------------------------- */

describe('focus-change abort', () => {
  it('freezes partial typing and never touches the newly focused field', async () => {
    const input = focusedInput();
    const other = addInput({ id: 'other-input', focus: false });
    await activate([typeOp('a', 150), typeOp('b', 150), typeOp('c', 150)], 'focus-1');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 150);
    expect(input.value).toBe('a');
    expect(controller.getPhase()).toBe('active');

    other.focus();
    expect(document.activeElement).toBe(other);
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state).toMatchObject({
      sessionId: 'focus-1',
      phase: 'aborted',
      reasonCode: 'focus-change',
      message: 'Focus moved away from the locked field.',
      targetLabel: 'input[type=text]',
      currentOpIndex: 1,
      planOpCount: 3,
      metrics: { mistakesCorrected: 0, backspaces: 0, typedOps: 1 },
    });
    expect(state.elapsedMs).toBe(INITIAL_SETTLE_MS + 150);
    expect(hudStatus()).toBe('Stopped: Focus moved away from the locked field. · input[type=text]');
    expect(hudEl('hud').getAttribute('data-reason-code')).toBe('focus-change');
    expect(input.value).toBe('a');
    expect(other.value).toBe('');

    // Hard abort: nothing continues, no retry, no relock, no state spam.
    const after = countMessages();
    await expectQuiet(5000, after);
    expect(input.value).toBe('a');
    expect(other.value).toBe('');
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.currentOpIndex).toBe(1);
  });

  it('aborts with focus-change when the field is blurred to the body', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 400), typeOp('b', 400)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    input.blur();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('focus-change');
    expect(input.value).toBe('');
    await expectQuiet(1000, countMessages());
    expect(input.value).toBe('');
  });

  it('aborts with focus-change when focusin targets another element', async () => {
    const input = focusedInput();
    const other = addInput({ id: 'elsewhere', focus: false });
    await activate([typeOp('a', 400)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    other.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: input }));
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('focus-change');
    expect(input.value).toBe('');
    expect(other.value).toBe('');
  });

  it('ignores window blur (focusout without focus moving off the locked field)', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 60), typeOp('b', 60)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    // Simulates window blur (e.g. clicking the side panel): relatedTarget is
    // null while document.activeElement stays on the locked input.
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    window.dispatchEvent(new Event('blur'));
    expect(document.activeElement).toBe(input);
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(40 + 60);
    expect(input.value).toBe('ab');
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('ignores focusin on the locked field itself and within the target', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 60)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: null }));
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(40);
    expect(input.value).toBe('a');
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('ignores HUD-internal focus events and trusted keydowns targeting HUD controls', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 100), typeOp('b', 100)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    const pauseBtn = hudEl('hud-pause');
    const status = hudEl('hud-status');
    pauseBtn.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    status.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: null }));
    dispatchKeydown(pauseBtn, { key: 'a', code: 'KeyA' });
    dispatchKeydown(pauseBtn, { key: 'Backspace', code: 'Backspace' });
    expect(controller.getPhase()).toBe('active');
    expect(document.activeElement).toBe(input);
    await vi.advanceTimersByTimeAsync(80 + 100);
    expect(input.value).toBe('ab');
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('aborts focus-change on contenteditable when focus moves elsewhere', async () => {
    const ce = addContentEditable({ text: '', focus: true });
    setCaretInEditable(ce, 0);
    const other = addInput({ id: 'other-input', focus: false });
    await activate([typeOp('a', 200), typeOp('b', 200)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    other.focus();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('focus-change');
    expect(lastState(mock)!.targetLabel).toBe('contenteditable');
    await expectQuiet(1000, countMessages());
    expect(ce.textContent).toBe('');
    expect(other.value).toBe('');
  });
});

/* -------------------------------------------------------------------------- */
/* Selection / value drift                                                    */
/* -------------------------------------------------------------------------- */

describe('selection and value drift', () => {
  it('aborts with selection-moved when the caret moves inside the locked field', async () => {
    const input = focusedInput({ value: 'hello' });
    await activate([typeOp('X', 300), typeOp('Y', 300)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    input.setSelectionRange(2, 2);
    dispatchSelectionChange();
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.reasonCode).toBe('selection-moved');
    expect(state.message).toBe('The caret moved inside the locked field.');
    expect(hudStatus()).toBe('Stopped: The caret moved inside the locked field. · input[type=text]');
    await expectQuiet(2000, countMessages());
    expect(input.value).toBe('hello');
    expect(input.selectionStart).toBe(2);
  });

  it('aborts with selection-moved when text is selected inside the locked field', async () => {
    const input = focusedInput({ value: 'hello' });
    await activate([typeOp('X', 300)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    input.setSelectionRange(1, 4);
    dispatchSelectionChange();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('selection-moved');
    await expectQuiet(1000, countMessages());
    expect(input.value).toBe('hello');
  });

  it('aborts with verification-failed when the value changes outside Typegait', async () => {
    const input = focusedInput({ value: 'hello' });
    await activate([typeOp('X', 300)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    input.value = 'hacked'; // programmatic change, no input event
    dispatchSelectionChange();
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.reasonCode).toBe('verification-failed');
    expect(state.message).toBe('The locked field was modified outside Typegait.');
    await expectQuiet(1000, countMessages());
    expect(input.value).toBe('hacked'); // never overwritten by Typegait
  });

  it('catches value drift without any event at the next op guard', async () => {
    const input = focusedInput({ value: 'ab' });
    await activate([typeOp('X', 200), typeOp('Y', 200)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    input.value = 'ab!'; // eventless external edit; caret stays 2
    await vi.advanceTimersByTimeAsync(150);
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('verification-failed');
    expect(input.value).toBe('ab!');
    await expectQuiet(1000, countMessages());
    expect(input.value).toBe('ab!');
  });

  it('catches caret drift at the next op guard even without selectionchange', async () => {
    const input = focusedInput({ value: 'hello' });
    await activate([typeOp('X', 200), typeOp('Y', 200)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    input.setSelectionRange(1, 1);
    await vi.advanceTimersByTimeAsync(150);
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('selection-moved');
    expect(input.value).toBe('hello');
  });

  it('aborts with selection-moved when the contenteditable caret moves', async () => {
    const ce = addContentEditable({ text: 'hello' });
    setCaretInEditable(ce, 5);
    await activate([typeOp('X', 300)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    setCaretInEditable(ce, 2);
    dispatchSelectionChange();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('selection-moved');
    expect(lastState(mock)!.message).toBe('The caret moved inside the locked field.');
    await expectQuiet(1000, countMessages());
    expect(ce.textContent).toBe('hello');
  });

  it('aborts with selection-moved when a contenteditable selection escapes its root', async () => {
    const ce = addContentEditable({ text: 'hello' });
    setCaretInEditable(ce, 5);
    const other = addContentEditable({ text: 'other', id: 'other-ce', focus: false });
    await activate([typeOp('X', 300)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    setCaretInEditable(other, 1); // selection leaves the locked root, focus stays on ce
    dispatchSelectionChange();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('selection-moved');
    expect(ce.textContent).toBe('hello');
    expect(other.textContent).toBe('other');
  });

  it('aborts with verification-failed when contenteditable text is modified externally', async () => {
    const ce = addContentEditable({ text: 'hello' });
    setCaretInEditable(ce, 5);
    await activate([typeOp('X', 300)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    ce.textContent = 'hello!';
    setCaretInEditable(ce, 6);
    dispatchSelectionChange();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('verification-failed');
    expect(lastState(mock)!.message).toBe('The locked field was modified outside Typegait.');
    expect(ce.textContent).toBe('hello!');
  });
});

/* -------------------------------------------------------------------------- */
/* Unexpected input detection                                                 */
/* -------------------------------------------------------------------------- */

describe('external input detection', () => {
  it('aborts with input-detected when an input event fires in the locked field', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 150), typeOp('b', 150)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 150);
    expect(input.value).toBe('a');
    input.value = 'aZ';
    input.setSelectionRange(2, 2);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.reasonCode).toBe('input-detected');
    expect(state.message).toBe('Unexpected input detected in the locked field.');
    expect(state.currentOpIndex).toBe(1);
    expect(hudStatus()).toBe('Stopped: Unexpected input detected in the locked field. · input[type=text]');
    await expectQuiet(3000, countMessages());
    expect(input.value).toBe('aZ');
  });

  it('ignores input events on other fields and outside the locked target', async () => {
    const input = focusedInput();
    const other = addInput({ id: 'other-input', focus: false });
    await activate([typeOp('A', 30), typeOp('B', 30)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 10);
    other.value = 'unrelated';
    other.dispatchEvent(new Event('input', { bubbles: true }));
    document.dispatchEvent(new Event('input', { bubbles: true }));
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(50);
    expect(input.value).toBe('AB');
    expect(other.value).toBe('unrelated');
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('ignores its own fallback InputEvents and completes normally', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 20), typeOp('b', 20), typeOp('c', 20), backspaceOp(20), typeOp('d', 20)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100);
    expect(input.value).toBe('abd');
    const final = lastState(mock)!;
    expect(final.phase).toBe('completed');
    expect(final.message).toBe('Done');
    expect(final.reasonCode).toBeUndefined();
    expect(final.metrics).toEqual({ mistakesCorrected: 1, backspaces: 1, typedOps: 4 });
  });

  it('hard-aborts with verification-failed if a page listener changes the value during fallback input', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 80), typeOp('b', 80)], 'page-listener');
    input.addEventListener('input', () => {
      // The page rejects our edit by rewriting the field inside the event.
      input.value = '';
      input.setSelectionRange(0, 0);
    });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 80);
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.sessionId).toBe('page-listener');
    expect(state.reasonCode).toBe('verification-failed');
    expect(state.message).toBe('The page modified or rejected the edit.');
    expect(state.currentOpIndex).toBe(0);
    expect(state.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 0 });
    expect(input.value).toBe('');
    await expectQuiet(2000, countMessages());
    expect(input.value).toBe('');
  });
});

/* -------------------------------------------------------------------------- */
/* Trusted keyboard input                                                     */
/* -------------------------------------------------------------------------- */

describe('unexpected trusted keyboard input', () => {
  it('ignores untrusted keydowns, modifier keys and the extension shortcut combos', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 80), typeOp('b', 80)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 10);

    // Synthetic (untrusted) keydowns never abort.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', bubbles: true, cancelable: true }));

    // Trusted modifier-only keydowns are not typing.
    for (const [key, code] of [
      ['Shift', 'ShiftLeft'],
      ['Control', 'ControlLeft'],
      ['Alt', 'AltLeft'],
      ['Meta', 'MetaLeft'],
      ['CapsLock', 'CapsLock'],
    ] as const) {
      dispatchKeydown(input, { key, code });
    }

    // Alt+Shift+P / Alt+Shift+X belong to Typegait command shortcuts.
    dispatchKeydown(input, { key: 'P', code: 'KeyP', altKey: true, shiftKey: true });
    dispatchKeydown(input, { key: 'X', code: 'KeyX', altKey: true, shiftKey: true });

    // Navigation keys are not typing; caret movement is caught via selectionchange instead.
    dispatchKeydown(input, { key: 'ArrowLeft', code: 'ArrowLeft' });
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(150);
    expect(input.value).toBe('ab');
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('aborts with input-detected on trusted printable and editing keys', async () => {
    const keys: Array<{ key: string; code: string }> = [
      { key: 'a', code: 'KeyA' },
      { key: 'Z', code: 'KeyZ' },
      { key: '7', code: 'Digit7' },
      { key: ' ', code: 'Space' },
      { key: '.', code: 'Period' },
      { key: 'Backspace', code: 'Backspace' },
      { key: 'Enter', code: 'Enter' },
      { key: 'Tab', code: 'Tab' },
      { key: 'Delete', code: 'Delete' },
    ];
    for (const { key, code } of keys) {
      cleanupDom();
      setDocumentVisibility('visible');
      const input = focusedInput();
      await activate([typeOp('x', 400), typeOp('y', 400)], `key-${code}`);
      await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);

      dispatchKeydown(input, { key, code });
      expect(controller.getPhase(), key).toBe('aborted');
      const state = lastState(mock)!;
      expect(state.reasonCode, key).toBe('input-detected');
      expect(state.message, key).toBe('Keyboard input detected');
      expect(state.sessionId, key).toBe(`key-${code}`);
      expect(hudStatus()).toBe('Stopped: Keyboard input detected · input[type=text]');
      const after = countMessages();
      await expectQuiet(1000, after);
      expect(input.value, key).toBe('');
    }
  });

  it('aborts with input-detected on Shift+letter (not an extension combo)', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 400)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    dispatchKeydown(input, { key: 'P', code: 'KeyP', shiftKey: true });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('input-detected');
  });

  it('aborts with input-detected on trusted keydown while paused', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 400), typeOp('b', 400)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('paused');
    dispatchKeydown(input, { key: 'q', code: 'KeyQ' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('input-detected');
    expect(lastState(mock)!.message).toBe('Keyboard input detected');
    await expectQuiet(2000, countMessages());
    expect(input.value).toBe('');
  });

  it('aborts with input-detected on a trusted keydown dispatched above the field', async () => {
    focusedInput();
    await activate([typeOp('a', 400)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    dispatchKeydown(document, { key: 'k', code: 'KeyK' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('input-detected');
    expect(lastState(mock)!.message).toBe('Keyboard input detected');
  });
});

/* -------------------------------------------------------------------------- */
/* Visibility and navigation                                                  */
/* -------------------------------------------------------------------------- */

describe('page visibility (persistence) and navigation aborts', () => {
  it('keeps typing while the page is hidden and completes normally', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 200), typeOp('b', 200)], 'vis-active');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 210);
    expect(input.value).toBe('a');
    setDocumentVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getPhase()).toBe('active');
    expect(lastState(mock)!.phase).toBe('active');

    await vi.advanceTimersByTimeAsync(250);
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe('ab');
    const state = lastState(mock)!;
    expect(state.phase).toBe('completed');
    expect(state.reasonCode).toBeUndefined();
    setDocumentVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe('ab');
  });

  it('ignores visibilitychange while the page stays visible', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 40), typeOp('b', 40)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(60);
    expect(input.value).toBe('ab');
    expect(lastState(mock)!.phase).toBe('completed');
    // Even hidden after completion does nothing.
    setDocumentVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('keeps countdown and paused sessions alive while hidden', async () => {
    const input = addInput({ focus: true });
    arm([typeOp('a', 200)], { countdownMs: 1000, sessionId: 'vis-countdown' });
    setDocumentVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getPhase()).toBe('countdown');
    await vi.advanceTimersByTimeAsync(1000 + INITIAL_SETTLE_MS + 250);
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe('a');

    // Paused phase survives hidden/visible transitions too.
    cleanupDom();
    setDocumentVisibility('visible');
    const input2 = focusedInput();
    await activate([typeOp('a', 200), typeOp('b', 200)], 'vis-paused');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('paused');
    setDocumentVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getPhase()).toBe('paused');
    expect(lastState(mock)!.sessionId).toBe('vis-paused');
    expect(lastState(mock)!.phase).toBe('paused');
    await vi.advanceTimersByTimeAsync(2000);
    expect(input2.value).toBe('');

    setDocumentVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(500);
    expect(controller.getPhase()).toBe('completed');
    expect(input2.value).toBe('ab');
  });

  it('aborts with navigation on pagehide and beforeunload while running', async () => {
    for (const eventName of ['pagehide', 'beforeunload'] as const) {
      cleanupDom();
      setDocumentVisibility('visible');
      const input = focusedInput();
      await activate([typeOp('a', 300), typeOp('b', 300)], `nav-${eventName}`);
      await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
      window.dispatchEvent(new Event(eventName));
      expect(controller.getPhase(), eventName).toBe('aborted');
      const state = lastState(mock)!;
      expect(state.reasonCode, eventName).toBe('navigation');
      expect(state.message, eventName).toBe('The page is navigating away.');
      await expectQuiet(2000, countMessages());
      expect(input.value, eventName).toBe('');
    }
  });

  it('aborts with navigation on pagehide during countdown and ignores it after completion', async () => {
    addInput({ focus: true });
    arm([typeOp('a', 100)], { countdownMs: 1000, sessionId: 'nav-countdown' });
    window.dispatchEvent(new Event('pagehide'));
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)).toMatchObject({
      sessionId: 'nav-countdown',
      reasonCode: 'navigation',
      message: 'The page is navigating away.',
    });
    expect(lastState(mock)!.targetLabel).toBeUndefined();

    // After completion, navigation events are ignored.
    cleanupDom();
    const input = focusedInput();
    await activate([typeOp('x', 20)], 'nav-after');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    expect(controller.getPhase()).toBe('completed');
    const after = countMessages();
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('beforeunload'));
    await expectQuiet(1000, after);
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe('x');
  });
});

/* -------------------------------------------------------------------------- */
/* Target loss / lock integrity                                               */
/* -------------------------------------------------------------------------- */

describe('target loss and lock integrity', () => {
  it('aborts with target-gone promptly when the locked field is removed (MutationObserver)', async () => {
    const wrapper = document.createElement('div');
    document.body.appendChild(wrapper);
    const input = addInput({ value: 'ab', focus: false });
    wrapper.appendChild(input);
    input.focus();
    input.setSelectionRange(2, 2);
    await activate([typeOp('X', 500), typeOp('Y', 500)], 'removed');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    const el = controller.getHud(); // HUD unrelated
    expect(el.mounted).toBe(true);

    // Remove an ancestor, not just the input itself.
    wrapper.remove();
    await vi.advanceTimersByTimeAsync(0); // flush MutationObserver microtask
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.reasonCode).toBe('target-gone');
    expect(state.message).toBe('The locked field was removed from the page.');
    expect(state.sessionId).toBe('removed');
    await expectQuiet(2000, countMessages());
    expect(input.value).toBe('ab');

    // Detached field never receives edits even if reinserted later.
    document.body.appendChild(wrapper);
    await expectQuiet(2000, countMessages());
    expect(input.value).toBe('ab');
  });

  it('aborts with target-gone via the guard if removal is unseen by the observer', async () => {
    const input = focusedInput();
    await activate([typeOp('X', 100)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    // Simulate a detached field whose observer notification has not run yet.
    input.remove();
    expect(controller.getPhase()).toBe('active'); // MutationObserver is async
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('target-gone');
  });

  it('aborts with target-readonly when the field becomes read-only mid-session', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 40), typeOp('b', 300)], 'ro');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 40 + 20);
    expect(input.value).toBe('a');
    input.readOnly = true;
    await vi.advanceTimersByTimeAsync(280);
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.reasonCode).toBe('target-readonly');
    expect(state.message).toBe('The locked field became read-only.');
    expect(state.currentOpIndex).toBe(1);
    expect(input.value).toBe('a');
    await expectQuiet(1000, countMessages());
    expect(input.value).toBe('a');
  });

  it('aborts with target-readonly when the field becomes disabled mid-session', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 400)], 'disabled');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    input.disabled = true;
    await vi.advanceTimersByTimeAsync(380);
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('target-readonly');
    expect(lastState(mock)!.message).toBe('The locked field was disabled.');
    expect(input.value).toBe('');
  });

  it('aborts with lock-lost when the field changes type or becomes hidden', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 300)], 'type-change');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    input.type = 'password';
    await vi.advanceTimersByTimeAsync(280);
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('lock-lost');
    expect(lastState(mock)!.message).toBe('The locked field changed type.');
    expect(input.value).toBe('');

    cleanupDom();
    const hiddenInput = focusedInput();
    await activate([typeOp('b', 300)], 'hidden-field');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    hiddenInput.style.display = 'none';
    await vi.advanceTimersByTimeAsync(280);
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('lock-lost');
    expect(lastState(mock)!.message).toBe('The locked field is no longer visible.');
    expect(hiddenInput.value).toBe('');
  });

  it('aborts with target-readonly when a contenteditable is no longer editable', async () => {
    const ce = addContentEditable({ text: '' });
    setCaretInEditable(ce, 0);
    await activate([typeOp('a', 300)], 'ce-ro');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    ce.setAttribute('contenteditable', 'false');
    await vi.advanceTimersByTimeAsync(280);
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('target-readonly');
    expect(lastState(mock)!.message).toBe('The locked field is no longer editable.');
    await expectQuiet(1000, countMessages());
    expect(ce.textContent).toBe('');
  });

  it('aborts with lock-lost when a contenteditable gains rich markup mid-session', async () => {
    const ce = addContentEditable({ text: 'ab' });
    setCaretInEditable(ce, 2);
    await activate([typeOp('X', 300)], 'ce-rich');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    const br = document.createElement('br');
    ce.appendChild(br);
    await vi.advanceTimersByTimeAsync(280);
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('lock-lost');
    expect(lastState(mock)!.message).toBe('The locked field content is no longer plain text.');
    expect(ce.textContent).not.toContain('X');
  });
});

/* -------------------------------------------------------------------------- */
/* Capture / preflight errors                                                 */
/* -------------------------------------------------------------------------- */

describe('target capture and plan preflight errors', () => {
  async function finishCountdown(): Promise<void> {
    await vi.advanceTimersByTimeAsync(1); // countdownMs 0 timer
  }

  function expectErrorState(expected: { reasonCode: string; message: string | RegExp; targetLabel?: string }): void {
    expect(controller.getPhase()).toBe('error');
    const state = lastState(mock)!;
    expect(state.phase).toBe('error');
    expect(state.reasonCode).toBe(expected.reasonCode);
    if (typeof expected.message === 'string') expect(state.message).toBe(expected.message);
    else expect(state.message).toMatch(expected.message);
    if (expected.targetLabel === undefined) expect(state.targetLabel).toBeUndefined();
    else expect(state.targetLabel).toBe(expected.targetLabel);
    expect(state.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 0 });
    expect(hudEl('hud').getAttribute('data-phase')).toBe('error');
    expect(hudEl('hud').getAttribute('data-reason-code')).toBe(expected.reasonCode);
    expect(hudStatus()).toMatch(/^Error: /);
    expect((hudEl('hud-dismiss') as HTMLButtonElement).hidden).toBe(false);
    expect((hudEl('hud-stop') as HTMLButtonElement).disabled).toBe(true);
    expect((hudEl('hud-pause') as HTMLButtonElement).disabled).toBe(true);
  }

  it('errors with unsupported-target when no editable field is focused', async () => {
    arm([typeOp('a', 50)], { countdownMs: 0, sessionId: 'err-body' });
    expect(controller.getPhase()).toBe('countdown');
    expect(hudStatus()).toBe('Click a field… 0');
    await finishCountdown();
    expectErrorState({
      reasonCode: 'unsupported-target',
      message: 'No editable text field is focused. Click a text input, textarea, or plain contenteditable field and try again.',
    });
    await expectQuiet(1000, countMessages());
    expect(controller.getPhase()).toBe('error');
  });

  it('errors with unsupported-target for a hidden field at capture without edits', async () => {
    const input = focusedInput({ value: 'keep' });
    input.style.display = 'none';
    expect(document.activeElement).toBe(input);
    arm([typeOp('a', 50)], { countdownMs: 0, sessionId: 'err-hidden' });
    await finishCountdown();
    expectErrorState({
      reasonCode: 'unsupported-target',
      message: 'The selected field is hidden or not rendered.',
    });
    expect(input.value).toBe('keep');
    await expectQuiet(1000, countMessages());
    expect(input.value).toBe('keep');
  });

  it('errors with unsupported-target for password fields without touching them', async () => {
    const password = addInput({ type: 'password', value: 'hunter2' });
    password.setSelectionRange(7, 7);
    arm([typeOp('a', 50)], { countdownMs: 0, sessionId: 'err-password' });
    await finishCountdown();
    expectErrorState({
      reasonCode: 'unsupported-target',
      message: 'Password fields are not supported. Typegait never types into password fields.',
    });
    expect(password.value).toBe('hunter2');
    await expectQuiet(1000, countMessages());
    expect(password.value).toBe('hunter2');
  });

  it('errors with unsupported-target for unsupported input types and non-editable elements', async () => {
    const number = addInput({ type: 'number', id: 'num' });
    arm([typeOp('a', 50)], { countdownMs: 0, sessionId: 'err-number' });
    await finishCountdown();
    expectErrorState({
      reasonCode: 'unsupported-target',
      message: /Unsupported input type "number"/,
    });
    number.remove();

    const div = document.createElement('div');
    div.tabIndex = 0;
    document.body.appendChild(div);
    div.focus();
    arm([typeOp('a', 50)], { countdownMs: 0, sessionId: 'err-div' });
    await finishCountdown();
    expectErrorState({
      reasonCode: 'unsupported-target',
      message: /not a supported editable text field/i,
    });
  });

  it('errors with target-readonly for disabled and read-only fields at capture', async () => {
    const input = focusedInput();
    arm([typeOp('a', 50)], { countdownMs: 100, sessionId: 'err-ro-1' });
    input.readOnly = true;
    await vi.advanceTimersByTimeAsync(100);
    expectErrorState({
      reasonCode: 'target-readonly',
      message: 'The selected field is read-only.',
    });

    input.readOnly = false;
    input.focus();
    arm([typeOp('a', 50)], { countdownMs: 100, sessionId: 'err-disabled' });
    input.disabled = true;
    await vi.advanceTimersByTimeAsync(100);
    expectErrorState({
      reasonCode: 'target-readonly',
      message: 'The selected field is disabled.',
    });
    expect(input.value).toBe('');
  });

  it('errors with selection-moved when text is selected at capture (input and contenteditable)', async () => {
    const input = focusedInput({ value: 'hello' });
    input.setSelectionRange(1, 4);
    arm([typeOp('a', 50)], { countdownMs: 0, sessionId: 'err-sel-input' });
    await finishCountdown();
    expectErrorState({
      reasonCode: 'selection-moved',
      message: 'Text is selected in the field. Place the caret without selecting text and try again.',
    });
    expect(input.value).toBe('hello');

    cleanupDom();
    const ce = addContentEditable({ text: 'hello' });
    const range = document.createRange();
    range.setStart(ce.firstChild as Node, 1);
    range.setEnd(ce.firstChild as Node, 4);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    arm([typeOp('a', 50)], { countdownMs: 0, sessionId: 'err-sel-ce' });
    await finishCountdown();
    expectErrorState({
      reasonCode: 'selection-moved',
      message: /selected/i,
    });
    expect(ce.textContent).toBe('hello');
  });

  it('errors with unsupported-target on newline plans before any edit in a single-line input', async () => {
    const input = focusedInput();
    arm([typeOp('a', 30), typeOp('\n', 30), typeOp('b', 30)], { countdownMs: 0, sessionId: 'err-newline' });
    await finishCountdown();
    expectErrorState({
      reasonCode: 'unsupported-target',
      message: 'This plan contains line breaks, which are not supported in single-line inputs.',
    });
    await expectQuiet(1000, countMessages());
    expect(input.value).toBe('');
    expect(input.selectionStart).toBe(0);
  });

  it('errors with unsupported-target when the plan exceeds maxlength', async () => {
    const input = focusedInput({ value: 'ab' });
    input.maxLength = 4;
    arm([typeOp('c', 20), typeOp('d', 20), typeOp('e', 20)], { countdownMs: 0, sessionId: 'err-max' });
    await finishCountdown();
    expectErrorState({
      reasonCode: 'unsupported-target',
      message: 'This field has a maximum length of 4 characters, but the plan needs 5.',
    });
    await expectQuiet(1000, countMessages());
    expect(input.value).toBe('ab');
  });

  it('errors with unsupported-target when a corrected typo peaks above maxlength', async () => {
    const input = focusedInput();
    input.maxLength = 5;
    // Typing "Hellox" then backspacing: finishes at "Hello" (5), peaks at 6.
    arm(
      [
        typeOp('H', 20),
        typeOp('e', 20),
        typeOp('l', 20),
        typeOp('l', 20),
        typeOp('o', 20),
        typeOp('x', 20),
        backspaceOp(20),
      ],
      { countdownMs: 0, sessionId: 'err-max-peak' },
    );
    await finishCountdown();
    expectErrorState({
      reasonCode: 'unsupported-target',
      message: 'This field has a maximum length of 5 characters, but the plan needs up to 6 characters at its peak.',
    });
    await expectQuiet(1000, countMessages());
    expect(input.value).toBe('');
  });

  it('errors with unsupported-target for rich contenteditable at capture', async () => {
    const ce = addContentEditable({ html: 'a<br>b' });
    setCaretInEditable(ce, 1);
    arm([typeOp('x', 50)], { countdownMs: 0, sessionId: 'err-rich-ce' });
    await finishCountdown();
    expectErrorState({
      reasonCode: 'unsupported-target',
      message: /contenteditable field contains formatting or line breaks/i,
    });
    expect(ce.textContent).toBe('ab');
  });

  it('lets the user change focus during countdown, capturing whatever field is focused at the end', async () => {
    // Start with the body focused.
    arm([typeOp('a', 40)], { countdownMs: 500, sessionId: 'countdown-focus' });
    expect(controller.getPhase()).toBe('countdown');
    const input = addInput({ value: 'pre', focus: false });
    input.setSelectionRange(0, 0);
    await vi.advanceTimersByTimeAsync(200);
    expect(controller.getPhase()).toBe('countdown');
    input.focus();
    expect(controller.getPhase()).toBe('countdown');
    await vi.advanceTimersByTimeAsync(299);
    expect(controller.getPhase()).toBe('countdown');
    expect(input.value).toBe('pre');
    await vi.advanceTimersByTimeAsync(1);
    expect(controller.getPhase()).toBe('active');
    expect(lastState(mock)).toMatchObject({
      sessionId: 'countdown-focus',
      phase: 'active',
      targetLabel: 'input[type=text]',
      currentOpIndex: 0,
    });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 40);
    expect(input.value).toBe('apre');
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('ignores typing, focus changes, keydowns and input events during countdown, capturing existing content', async () => {
    const input = focusedInput();
    const other = addInput({ id: 'other-during', focus: false });
    arm([typeOp('X', 40)], { countdownMs: 500, sessionId: 'countdown-ignore' });
    expect(controller.getPhase()).toBe('countdown');

    // Synthetic user activity during countdown never aborts it.
    await vi.advanceTimersByTimeAsync(100);
    input.value = 'ab';
    input.setSelectionRange(2, 2);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    dispatchKeydown(input, { key: 'a', code: 'KeyA' });
    dispatchKeydown(input, { key: 'Backspace', code: 'Backspace' });
    expect(controller.getPhase()).toBe('countdown');
    other.focus();
    expect(controller.getPhase()).toBe('countdown');
    input.focus();
    expect(controller.getPhase()).toBe('countdown');
    await vi.advanceTimersByTimeAsync(400);

    expect(controller.getPhase()).toBe('active');
    expect(lastState(mock)).toMatchObject({
      phase: 'active',
      targetLabel: 'input[type=text]',
      currentOpIndex: 0,
      metrics: { mistakesCorrected: 0, backspaces: 0, typedOps: 0 },
      elapsedMs: 0,
    });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 40);
    expect(input.value).toBe('abX');
    expect(other.value).toBe('');
    const final = lastState(mock)!;
    expect(final.phase).toBe('completed');
    expect(final.message).toBe('Done');
    expect(final.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 1 });
  });

  it('supports error recovery: dismiss HUD, then a new arm works', async () => {
    arm([typeOp('a', 50)], { countdownMs: 0, sessionId: 'recover-err' });
    await finishCountdown();
    expect(controller.getPhase()).toBe('error');
    expect(send(controller, { type: 'TG_DISMISS_HUD' }).response).toMatchObject({ ok: true, dismissed: true });
    expect(hudHost()).toBeNull();

    const input = focusedInput();
    arm([typeOp('b', 30)], { countdownMs: 0, sessionId: 'recover-ok' });
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 30);
    expect(input.value).toBe('b');
    expect(lastState(mock)).toMatchObject({ sessionId: 'recover-ok', phase: 'completed', message: 'Done' });
  });
});

/* -------------------------------------------------------------------------- */
/* Phone / email adapter integration                                          */
/* -------------------------------------------------------------------------- */

describe('email field integration (value-only tracking)', () => {
  it('types and corrects in an email input through native commands', async () => {
    const email = addInput({ type: 'email', value: 'ab', id: 'email-target' });
    // Emulate Chromium's internal caret (email inputs expose no selection API).
    let caret = 2;
    const exec = vi.fn((command: string, _ui?: boolean, value?: string) => {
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
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true, writable: true });

    await activate(
      [typeOp('c', 60), backspaceOp(60), typeOp('!', 60)],
      'email-session',
    );
    expect(lastState(mock)).toMatchObject({
      sessionId: 'email-session',
      phase: 'active',
      targetLabel: 'input[type=email]',
      lockLevel: 'exact-field',
    });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 59);
    expect(email.value).toBe('ab');
    await vi.advanceTimersByTimeAsync(1);
    expect(email.value).toBe('abc');
    await vi.advanceTimersByTimeAsync(60);
    expect(email.value).toBe('ab');
    await vi.advanceTimersByTimeAsync(60);
    expect(email.value).toBe('ab!');
    const final = lastState(mock)!;
    expect(final.phase).toBe('completed');
    expect(final.message).toBe('Done');
    expect(final.targetLabel).toBe('input[type=email]');
    expect(final.metrics).toEqual({ mistakesCorrected: 1, backspaces: 1, typedOps: 2 });
    expect(exec).toHaveBeenCalledWith('insertText', false, 'c');
    expect(exec).toHaveBeenCalledWith('delete', false);
    expect(UNKNOWN_CARET).toBeLessThan(0);
  });

  it('aborts with verification-failed when native commands are unavailable for email', async () => {
    const email = addInput({ type: 'email', value: 'ab', id: 'email-noexec' });
    await activate([typeOp('c', 60)], 'email-noexec');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 60);
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.reasonCode).toBe('verification-failed');
    expect(state.message).toBe('The field rejected or modified the edit.');
    expect(email.value).toBe('ab');
    await expectQuiet(1000, countMessages());
    expect(email.value).toBe('ab');
  });

  it('aborts with verification-failed when the email value changes externally', async () => {
    const email = addInput({ type: 'email', value: 'ab', id: 'email-external' });
    const exec = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true, writable: true });
    await activate([typeOp('c', 100), typeOp('d', 100)], 'email-ext');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    email.value = 'external';
    dispatchSelectionChange();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('verification-failed');
    expect(lastState(mock)!.message).toBe('The locked field was modified outside Typegait.');
    expect(email.value).toBe('external');
    expect(exec).not.toHaveBeenCalled();
    await expectQuiet(1000, countMessages());
    expect(email.value).toBe('external');
  });
});

/* -------------------------------------------------------------------------- */
/* External abort reasons                                                     */
/* -------------------------------------------------------------------------- */

describe('TG_ABORT reason mapping', () => {
  const cases: Array<{ msg: Record<string, unknown>; reasonCode: string; message: string }> = [
    {
      msg: { type: 'TG_ABORT', reason: 'Active tab changed', external: true },
      reasonCode: 'tab-or-window-changed',
      message: 'The active tab or window changed.',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'Tab closed', external: true },
      reasonCode: 'tab-or-window-changed',
      message: 'The active tab or window changed.',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'Window focus changed', external: true },
      reasonCode: 'tab-or-window-changed',
      message: 'The active tab or window changed.',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'Window lost focus', external: true },
      reasonCode: 'tab-or-window-changed',
      message: 'The active tab or window changed.',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'Page navigated', external: true },
      reasonCode: 'navigation',
      message: 'The page is navigating away.',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'Emergency shortcut' },
      reasonCode: 'external',
      message: 'Stopped by Typegait (Emergency shortcut).',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'Emergency shortcut', external: true },
      reasonCode: 'external',
      message: 'Stopped by Typegait (Emergency shortcut).',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'external' },
      reasonCode: 'external',
      message: 'Stopped by Typegait.',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'visibility-hidden' },
      reasonCode: 'visibility-hidden',
      message: 'The page became hidden.',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'timeout' },
      reasonCode: 'timeout',
      message: 'The session timed out.',
    },
    {
      msg: { type: 'TG_ABORT', reason: 'user' },
      reasonCode: 'user',
      message: 'Stopped by user.',
    },
    {
      msg: { type: 'TG_ABORT' },
      reasonCode: 'user',
      message: 'Stopped by user.',
    },
    {
      msg: { type: 'TG_ABORT', external: true },
      reasonCode: 'external',
      message: 'Stopped by Typegait.',
    },
  ];

  it('maps human-readable and canonical background reasons to abort codes', async () => {
    for (const testCase of cases) {
      cleanupDom();
      setDocumentVisibility('visible');
      const input = focusedInput();
      await activate([typeOp('a', 200), typeOp('b', 200)], 'abort-ext');
      await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
      const response = send(controller, testCase.msg);
      expect(response.returned, JSON.stringify(testCase.msg)).toBe(false);
      expect(response.response, JSON.stringify(testCase.msg)).toEqual({ ok: true, phase: 'aborted' });
      expect(controller.getPhase(), JSON.stringify(testCase.msg)).toBe('aborted');
      const state = lastState(mock)!;
      expect(state.phase, JSON.stringify(testCase.msg)).toBe('aborted');
      expect(state.reasonCode, JSON.stringify(testCase.msg)).toBe(testCase.reasonCode);
      expect(state.message, JSON.stringify(testCase.msg)).toBe(testCase.message);
      expect(hudStatus(), JSON.stringify(testCase.msg)).toBe(`Stopped: ${testCase.message} · input[type=text]`);
      const after = countMessages();
      await expectQuiet(1000, after);
      expect(input.value).toBe('');
    }
  });

  it('ignores TG_ABORT outside running phases and while idle', () => {
    const idle = send(controller, { type: 'TG_ABORT', reason: 'Active tab changed', external: true });
    expect(idle).toEqual({ returned: false, responded: true, response: { ok: true, phase: 'idle' } });
    expect(mock.allMessages).toHaveLength(0);
    expect(controller.getPhase()).toBe('idle');
  });
});

/* -------------------------------------------------------------------------- */
/* Listener lifecycle                                                         */
/* -------------------------------------------------------------------------- */

describe('listener lifecycle and cleanup', () => {
  it('removes all safety listeners after terminal phases', async () => {
    const input = focusedInput();
    const leftover = [
      typeOp('a', 40),
      typeOp('b', 40),
      typeOp('c', 40),
      typeOp('d', 40),
      typeOp('e', 40),
    ];
    await activate(leftover, 'terminal-cleanup');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    // Abort via focus change, then mutate everything; no further states may be emitted.
    const other = addInput({ id: 'other-cleanup', focus: false });
    other.focus();
    expect(controller.getPhase()).toBe('aborted');
    const after = countMessages();

    other.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    dispatchKeydown(input, { key: 'x', code: 'KeyX' });
    setDocumentVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('beforeunload'));
    document.dispatchEvent(new Event('selectionchange'));
    input.remove();
    await vi.advanceTimersByTimeAsync(5000);
    expect(mock.allMessages.length).toBe(after);
    expect(controller.getPhase()).toBe('aborted');
    expect(controller.getState()!.reasonCode).toBe('focus-change');
  });

  it('re-attaches listeners for a fresh arm after an abort', async () => {
    focusedInput();
    await activate([typeOp('a', 400)], 'first-run');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    send(controller, { type: 'TG_ABORT' });
    expect(controller.getPhase()).toBe('aborted');
    await expectQuiet(500, countMessages());

    cleanupDom();
    setDocumentVisibility('visible');
    const second = focusedInput({ id: 'second-input' });
    const other = addInput({ id: 'second-other', focus: false });
    await activate([typeOp('b', 400)], 'second-run');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    other.focus();
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.sessionId).toBe('second-run');
    expect(state.reasonCode).toBe('focus-change');
    expect(second.value).toBe('');
    expect(other.value).toBe('');
  });

  it('dispose() tears down the session, hides the HUD and detaches listeners', async () => {
    const input = focusedInput();
    await activate([typeOp('a', 400)], 'dispose-me');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    expect(hudHost()).not.toBeNull();
    const before = mock.allMessages.length;
    controller.dispose();
    expect(controller.getPhase()).toBe('idle');
    expect(controller.getState()).toBeNull();
    expect(hudHost()).toBeNull();
    expect(send(controller, { type: 'TG_PING' }).response).toEqual({ ok: true, ready: true, phase: 'idle' });

    dispatchKeydown(input, { key: 'a', code: 'KeyA' });
    setDocumentVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    document.dispatchEvent(new Event('selectionchange'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(mock.allMessages.length).toBe(before);
    expect(input.value).toBe('');
  });
});

/* -------------------------------------------------------------------------- */
/* Messaging resilience                                                       */
/* -------------------------------------------------------------------------- */

describe('state messaging resilience', () => {
  it('keeps working when chrome.runtime.sendMessage throws or rejects', async () => {
    const input = focusedInput();
    mock.chrome.runtime.sendMessage.mockImplementationOnce(() => {
      throw new Error('Extension context invalidated');
    });
    mock.chrome.runtime.sendMessage.mockImplementationOnce(() => Promise.reject(new Error('Receiving end does not exist')));
    // Armed state emission throws, countdown tick rejects.
    const response = arm([typeOp('a', 40)], { countdownMs: 100, sessionId: 'resilient' });
    expect(response.ok).toBe(true);
    expect(controller.getPhase()).toBe('countdown');
    await vi.advanceTimersByTimeAsync(100);
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 40);
    expect(input.value).toBe('a');
    expect(controller.getPhase()).toBe('completed');
    expect(controller.getState()!.message).toBe('Done');
    // Flush rejected promise handlers.
    await Promise.resolve();
    await Promise.resolve();
  });

  it('works with no chrome runtime available at all', async () => {
    delete (globalThis as { chrome?: unknown }).chrome;
    const input = focusedInput();
    const response = arm([typeOp('b', 30)], { countdownMs: 0, sessionId: 'no-chrome' });
    expect(response.ok).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 30);
    expect(input.value).toBe('b');
    expect(controller.getPhase()).toBe('completed');
    expect(controller.getState()!.message).toBe('Done');
    expect(send(controller, { type: 'TG_PING' }).response).toEqual({ ok: true, ready: true, phase: 'completed' });
  });
});
