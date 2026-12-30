// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentController } from '../../src/content/controller';
import { PICKER_HOST_ID } from '../../src/content/picker';
import type { PickCancelledMessage, PickMessage } from '../../src/shared/messages';
import type { ChromeMock } from './helpers';
import {
  addContentEditable,
  addInput,
  addTextarea,
  cleanupDom,
  installChromeMock,
  lastState,
  makePlan,
  resetOpSeq,
  send,
  stateMessages,
  typeOp,
} from './helpers';

let mock: ChromeMock;
let controller: ContentController;

interface PickResponse {
  ok: boolean;
  phase: string;
  sessionId?: string;
  error?: string;
}

function pickMessage(
  ops: Parameters<typeof makePlan>[0],
  options: { countdownMs?: number; sessionId?: string; text?: string } = {},
): PickMessage {
  return {
    type: 'TG_PICK',
    plan: makePlan(ops, options.text),
    countdownMs: options.countdownMs ?? 1000,
    sessionId: options.sessionId ?? 'sess-pick',
  };
}

function pick(ops: Parameters<typeof makePlan>[0], options: Parameters<typeof pickMessage>[1] = {}): PickResponse {
  return send(controller, pickMessage(ops, options)).response as PickResponse;
}

function pickerRoot(): ShadowRoot | null {
  return (document.getElementById(PICKER_HOST_ID)?.shadowRoot as ShadowRoot | null) ?? null;
}

function pickerEl(testId: string): HTMLElement {
  const el = pickerRoot()?.querySelector(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`Picker element not found: ${testId}`);
  return el as HTMLElement;
}

function pickerRootEl(): HTMLElement {
  return pickerEl('field-picker');
}

function hover(target: EventTarget): void {
  target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));
}

function pressAndClick(target: HTMLElement, options: { focus?: boolean } = {}): void {
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  if (options.focus !== false) target.focus();
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function escapeKey(target: EventTarget = window): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}

function cancelledMessages(): PickCancelledMessage[] {
  return mock.allMessages.filter(
    (message): message is PickCancelledMessage =>
      !!message && typeof message === 'object' && (message as PickCancelledMessage).type === 'TG_PICK_CANCELLED',
  );
}

function hudExists(): boolean {
  return document.getElementById('typegait-hud-host') != null;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  cleanupDom();
  resetOpSeq();
  delete (document as unknown as { execCommand?: unknown }).execCommand;
  mock = installChromeMock();
  controller = new ContentController();
});

afterEach(() => {
  controller.dispose();
  vi.useRealTimers();
  cleanupDom();
  delete (globalThis as { chrome?: unknown }).chrome;
});

describe('field picker entry and cancellation', () => {
  it('enters picking without focusing, locking, mounting the HUD, or emitting countdown', () => {
    const input = addInput({ focus: false });
    const response = pick([typeOp('a', 10)]);
    expect(response).toEqual({ ok: true, phase: 'picking', sessionId: 'sess-pick' });
    expect(controller.getPhase()).toBe('picking');
    expect(controller.isPickerActive()).toBe(true);
    expect(controller.isHudMounted()).toBe(false);
    expect(document.activeElement).not.toBe(input);
    expect(input.value).toBe('');
    expect(stateMessages(mock).map((state) => state.phase)).toEqual(['picking']);
    expect(hudExists()).toBe(false);
    expect(pickerRootEl().getAttribute('data-state')).toBe('ready');
  });

  it('forwards the explicit panel theme to the picker overlay and HUD', async () => {
    const input = addInput({ focus: false });
    const message: PickMessage = {
      ...pickMessage([typeOp('a', 10)]),
      countdownMs: 0,
      theme: 'dark',
    };
    expect(send(controller, message).response).toMatchObject({ ok: true, phase: 'picking' });
    expect(pickerRootEl().getAttribute('data-theme')).toBe('dark');

    // An invalid theme value is ignored (fallback to prefers-color-scheme).
    send(controller, { type: 'TG_CANCEL_PICK' });
    expect(send(controller, { ...message, theme: 'neon' as 'dark' }).response).toMatchObject({ ok: true });
    expect(pickerRootEl().hasAttribute('data-theme')).toBe(false);
    send(controller, { type: 'TG_CANCEL_PICK' });

    send(controller, message);
    pressAndClick(input);
    await vi.advanceTimersByTimeAsync(0);
    const hud = document.getElementById('typegait-hud-host')?.shadowRoot?.querySelector('[data-testid="hud"]');
    expect(hud?.getAttribute('data-theme')).toBe('dark');
  });

  it('rejects concurrent pick requests while picking or running without replacing the session', async () => {
    const second = pick([typeOp('b', 10)], { sessionId: 'sess-2' });
    expect(second.ok).toBe(true);

    const busy = pick([typeOp('c', 10)], { sessionId: 'sess-3' });
    expect(busy).toMatchObject({ ok: false, phase: 'picking', error: 'busy' });
    expect(controller.getPhase()).toBe('picking');
    expect(lastState(mock)?.sessionId).toBe('sess-2');

    // Cancel, then pick and advance into active to verify busy while running.
    send(controller, { type: 'TG_CANCEL_PICK' });
    expect(controller.getPhase()).toBe('idle');

    const input = addInput({ focus: false });
    pick([typeOp('x', 10)], { countdownMs: 0, sessionId: 'sess-run' });
    pressAndClick(input);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('active');

    const busyRunning = pick([typeOp('d', 10)], { sessionId: 'sess-4' });
    expect(busyRunning).toMatchObject({ ok: false, phase: 'active', error: 'busy' });
  });

  it('cancels on Escape, removes the picker overlay, and broadcasts TG_PICK_CANCELLED', () => {
    pick([typeOp('a', 10)], { sessionId: 'sess-esc' });
    expect(pickerRoot()).not.toBeNull();

    escapeKey(window);

    expect(controller.getPhase()).toBe('idle');
    expect(controller.isPickerActive()).toBe(false);
    expect(pickerRoot()).toBeNull();
    expect(document.getElementById(PICKER_HOST_ID)).toBeNull();
    expect(cancelledMessages()).toEqual([{ type: 'TG_PICK_CANCELLED', sessionId: 'sess-esc' }]);
    expect(controller.getState()).toBeNull();
  });

  it('cancels from the side panel via TG_CANCEL_PICK', () => {
    pick([typeOp('a', 10)], { sessionId: 'sess-panel' });
    const result = send(controller, { type: 'TG_CANCEL_PICK' });
    expect(result.response).toEqual({ ok: true, phase: 'idle', sessionId: 'sess-panel' });
    expect(controller.getPhase()).toBe('idle');
    expect(cancelledMessages()).toEqual([{ type: 'TG_PICK_CANCELLED', sessionId: 'sess-panel' }]);

    // A second cancel is a harmless no-op.
    const again = send(controller, { type: 'TG_CANCEL_PICK' });
    expect(again.response).toEqual({ ok: false, phase: 'idle' });
    expect(cancelledMessages()).toHaveLength(1);
  });

  it('treats TG_ABORT during picking as a cancellation without starting anything', () => {
    pick([typeOp('a', 10)], { sessionId: 'sess-abort' });
    const result = send(controller, { type: 'TG_ABORT', reason: 'user' });
    expect(result.response).toEqual({ ok: true, phase: 'idle' });
    expect(cancelledMessages()).toEqual([{ type: 'TG_PICK_CANCELLED', sessionId: 'sess-abort' }]);
    expect(pickerRoot()).toBeNull();
  });

  it('ignores pause and speed messages while picking', () => {
    pick([typeOp('a', 10)]);
    expect(send(controller, { type: 'TG_TOGGLE_PAUSE' }).response).toEqual({ ok: false, phase: 'picking', ignored: true });
    expect(send(controller, { type: 'TG_SET_SPEED', factor: 2 }).response).toEqual({
      ok: false,
      speedFactor: 1,
      phase: 'picking',
    });
    expect(controller.getPhase()).toBe('picking');
  });

  it('rejects malformed pick messages without starting the picker', () => {
    const base = pickMessage([typeOp('a', 10)]);
    for (const message of [
      { ...base, sessionId: '' },
      { ...base, countdownMs: -1 },
      { ...base, plan: undefined },
      { ...base, plan: { ...base.plan, ops: [] } },
    ]) {
      const result = send(controller, message);
      expect(result.responded).toBe(true);
      expect((result.response as PickResponse).ok).toBe(false);
      expect(controller.getPhase()).toBe('idle');
      expect(document.getElementById(PICKER_HOST_ID)).toBeNull();
    }
  });
});

describe('hover preview and invalid-field reasons before start', () => {
  it('highlights valid fields green and explains invalid ones before any click', () => {
    const input = addInput({ focus: false });
    const password = addInput({ id: 'password-input', type: 'password', focus: false });
    pick([typeOp('a', 10)]);

    hover(input);
    expect(pickerRootEl().getAttribute('data-state')).toBe('valid');
    expect(pickerEl('picker-highlight').hidden).toBe(false);
    expect(pickerEl('picker-highlight').getAttribute('data-kind')).toBe('valid');
    expect(pickerEl('picker-banner').textContent).toBe('Click to type here.');
    expect(pickerEl('picker-reason').hidden).toBe(true);

    hover(password);
    expect(pickerRootEl().getAttribute('data-state')).toBe('invalid');
    expect(pickerEl('picker-highlight').getAttribute('data-kind')).toBe('invalid');
    expect(pickerEl('picker-reason').hidden).toBe(false);
    expect(pickerEl('picker-reason').textContent).toMatch(/password fields are not supported/i);
    expect(pickerEl('picker-banner').textContent).toMatch(/cannot be used/i);

    // Hovering non-editable page content clears the preview.
    hover(document.body);
    expect(pickerRootEl().getAttribute('data-state')).toBe('ready');
    expect(pickerEl('picker-highlight').hidden).toBe(true);
    expect(pickerEl('picker-reason').hidden).toBe(true);
  });

  it('shows the plan-specific reason for a field that fails preflight (maxLength)', () => {
    const short = addInput({ focus: false });
    short.maxLength = 3;
    pick([typeOp('hello', 10)]);

    hover(short);
    expect(pickerRootEl().getAttribute('data-state')).toBe('invalid');
    expect(pickerEl('picker-reason').textContent).toMatch(/maximum length of 3 characters/i);
  });

  it('explains rich or multiline contenteditable markup and accepts plain contenteditable', () => {
    const rich = addContentEditable({ focus: false, html: 'hello<br>world' });
    const plain = addContentEditable({ id: 'plain-ce', focus: false, text: 'hello' });
    pick([typeOp('!', 10)]);

    hover(rich);
    expect(pickerRootEl().getAttribute('data-state')).toBe('invalid');
    expect(pickerEl('picker-reason').textContent).toMatch(/formatting or line breaks/i);

    hover(plain);
    expect(pickerRootEl().getAttribute('data-state')).toBe('valid');
  });

  it('explains unsupported input types, readonly and disabled fields', () => {
    const number = addInput({ id: 'number', type: 'number', focus: false });
    const readonly = addInput({ id: 'readonly', focus: false });
    readonly.readOnly = true;
    const disabled = addInput({ id: 'disabled', focus: false });
    disabled.disabled = true;
    pick([typeOp('1', 10)]);

    hover(number);
    expect(pickerEl('picker-reason').textContent).toMatch(/unsupported input type "number"/i);
    hover(readonly);
    expect(pickerEl('picker-reason').textContent).toMatch(/read-only/i);
    hover(disabled);
    expect(pickerEl('picker-reason').textContent).toMatch(/disabled/i);
  });

  it('rejects a click on an invalid field without leaving picking or editing it', () => {
    const password = addInput({ id: 'password-input', type: 'password', focus: false });
    pick([typeOp('secret', 10)]);

    pressAndClick(password);
    expect(controller.getPhase()).toBe('picking');
    expect(password.value).toBe('');
    expect(pickerRootEl().getAttribute('data-state')).toBe('invalid');
    expect(pickerEl('picker-reason').textContent).toMatch(/password fields are not supported/i);
    expect(stateMessages(mock).map((state) => state.phase)).toEqual(['picking']);
    expect(controller.isHudMounted()).toBe(false);
  });

  it('shows a generic explanation when clicking non-editable content', () => {
    pick([typeOp('a', 10)]);
    pressAndClick(document.body);
    expect(controller.getPhase()).toBe('picking');
    expect(pickerEl('picker-banner').textContent).toMatch(/not a text field/i);
  });

  it('explains a selected-text click and stays picking until the caret is placed', async () => {
    const input = addInput({ value: 'existing', focus: false });
    pick([typeOp('a', 10)], { countdownMs: 0 });

    input.focus();
    input.setSelectionRange(0, 4);
    pressAndClick(input, { focus: false });
    expect(controller.getPhase()).toBe('picking');
    expect(pickerEl('picker-reason').textContent).toMatch(/text is selected/i);

    // Second click with a collapsed caret is accepted.
    input.setSelectionRange(4, 4);
    pressAndClick(input, { focus: false });
    expect(controller.getPhase()).toBe('countdown');
    expect(pickerRoot()).toBeNull();
  });

  it('lets the page focus the clicked field but blocks page click handlers during picking', async () => {
    const input = addInput({ focus: false });
    let pageClicks = 0;
    input.addEventListener('click', () => {
      pageClicks += 1;
    });
    pick([typeOp('hi', 10)], { countdownMs: 0 });

    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(pageClicks).toBe(0);
    input.focus();
    input.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(pageClicks).toBe(0);
    expect(controller.getPhase()).toBe('countdown');

    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('active');
  });
});

describe('picked field countdown and exact-field lock', () => {
  it('starts the countdown only after a valid click, then types into the picked field', async () => {
    const other = addInput({ id: 'other-input', focus: true });
    const target = addInput({ id: 'target-input', focus: false });
    pick([typeOp('a', 10), typeOp('b', 10)], { countdownMs: 1000 });

    // Nothing starts while picking, even if a field is focused.
    other.focus();
    await vi.advanceTimersByTimeAsync(1500);
    expect(controller.getPhase()).toBe('picking');
    expect(target.value).toBe('');
    expect(other.value).toBe('');

    pressAndClick(target);
    expect(controller.getPhase()).toBe('countdown');
    expect(controller.isHudMounted()).toBe(true);
    expect(pickerRoot()).toBeNull();

    // Countdown does not run long enough until timers advance.
    await vi.advanceTimersByTimeAsync(900);
    expect(controller.getPhase()).toBe('countdown');
    expect(target.value).toBe('');

    await vi.advanceTimersByTimeAsync(100);
    expect(controller.getPhase()).toBe('active');
    expect(lastState(mock)?.targetLabel).toBe('input[type=text]');

    await vi.advanceTimersByTimeAsync(5000);
    expect(controller.getPhase()).toBe('completed');
    expect(target.value).toBe('ab');
    expect(other.value).toBe('');
  });

  it('locks the picked field instead of whatever is focused when the countdown ends', async () => {
    const picked = addInput({ id: 'picked', focus: false });
    const other = addInput({ id: 'other', focus: false });
    pick([typeOp('x', 10)], { countdownMs: 500 });

    pressAndClick(picked);
    expect(controller.getPhase()).toBe('countdown');

    // Focus moves during the countdown: finishCountdown must not latch onto `other`.
    other.focus();
    send(controller, { type: 'TG_SET_SPEED', factor: 1 });
    await vi.advanceTimersByTimeAsync(600);

    expect(controller.getPhase()).toBe('error');
    const state = lastState(mock);
    expect(state?.reasonCode).toBe('focus-change');
    expect(state?.message).toMatch(/nothing was typed/i);
    expect(state?.resumable).toBeUndefined();
    expect(picked.value).toBe('');
    expect(other.value).toBe('');
  });

  it('fails safely before editing when the picked field disappears during the countdown', async () => {
    const picked = addInput({ focus: false });
    pick([typeOp('x', 10)], { countdownMs: 500 });
    pressAndClick(picked);
    picked.remove();
    await vi.advanceTimersByTimeAsync(600);
    expect(controller.getPhase()).toBe('error');
    expect(lastState(mock)?.reasonCode).toBe('target-gone');
    expect(lastState(mock)?.resumable).toBeUndefined();
  });

  it('rejects a click when the field cannot keep focus', () => {
    const input = addInput({ focus: false });
    input.focus = () => {
      /* simulate a field that refuses focus */
    };
    pick([typeOp('x', 10)]);
    // mousedown does not focus (jsdom), and focus() is a no-op, so activeElement stays body.
    pressAndClick(input, { focus: false });
    expect(controller.getPhase()).toBe('picking');
    expect(pickerEl('picker-reason').textContent).toMatch(/could not be focused/i);
    expect(input.value).toBe('');
  });

  it('accepts a textarea on the picked click and completes', async () => {
    const textarea = addTextarea({ focus: false });
    pick([typeOp('ok', 10)], { countdownMs: 0 });
    pressAndClick(textarea);
    await vi.advanceTimersByTimeAsync(5000);
    expect(controller.getPhase()).toBe('completed');
    expect(textarea.value).toBe('ok');
  });

  it('pauses and resumes a picker countdown before the target is locked', async () => {
    const input = addInput({ focus: false });
    pick([typeOp('z', 10)], { countdownMs: 1000 });
    pressAndClick(input);

    await vi.advanceTimersByTimeAsync(400);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('paused');
    expect(lastState(mock)?.countdownRemainingMs).toBeGreaterThan(0);
    const remaining = lastState(mock)?.countdownRemainingMs ?? 0;

    await vi.advanceTimersByTimeAsync(2000);
    expect(controller.getPhase()).toBe('paused');
    expect(input.value).toBe('');

    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('countdown');
    await vi.advanceTimersByTimeAsync(Math.max(0, remaining - 20));
    expect(controller.getPhase()).toBe('countdown');
    await vi.advanceTimersByTimeAsync(20);
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(3000);
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe('z');
  });
});
