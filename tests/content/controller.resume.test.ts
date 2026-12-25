// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentController, INITIAL_SETTLE_MS } from '../../src/content/controller';
import type { ResumeResult } from '../../src/content/controller';
import type { PlanOp } from '../../src/core/types';
import type { ChromeMock } from './helpers';
import {
  addInput,
  armMessage,
  cleanupDom,
  dispatchKeydownEvent,
  installChromeMock,
  lastState,
  resetOpSeq,
  send,
  setDocumentVisibility,
  stateMessages,
  typeOp,
} from './helpers';

let mock: ChromeMock;
let controller: ContentController;

function hudEl(testId: string): HTMLElement {
  const el = document.querySelector('#typegait-hud-host')?.shadowRoot?.querySelector(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`HUD element not found: ${testId}`);
  return el as HTMLElement;
}

function arm(
  ops: PlanOp[],
  options: Parameters<typeof armMessage>[1] = {},
): { ok: boolean; phase: string; sessionId?: string; error?: string } {
  return send(controller, armMessage(ops, options)).response as {
    ok: boolean;
    phase: string;
    sessionId?: string;
    error?: string;
  };
}

async function armActive(
  ops: PlanOp[],
  options: Parameters<typeof armMessage>[1] = {},
): Promise<HTMLInputElement> {
  const input = addInput({ focus: true });
  expect(arm(ops, { countdownMs: 0, ...options }).ok).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(controller.getPhase()).toBe('active');
  return input;
}

function resume(): ResumeResult {
  return send(controller, { type: 'TG_RESUME' }).response as ResumeResult;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  cleanupDom();
  resetOpSeq();
  setDocumentVisibility('visible');
  mock = installChromeMock();
  controller = new ContentController();
});

afterEach(() => {
  controller.dispose();
  setDocumentVisibility('visible');
  vi.useRealTimers();
  cleanupDom();
  delete (globalThis as { chrome?: unknown }).chrome;
});

describe('keyboard lock mode', () => {
  const lockTiming = { lockKeyboard: true };

  it('blocks physical keys during countdown, active typing and pause without aborting', async () => {
    const input = addInput({ focus: true });
    expect(arm([typeOp('a', 300), typeOp('b', 300)], { countdownMs: 1000, timing: lockTiming }).ok).toBe(true);
    expect(controller.getPhase()).toBe('countdown');
    expect(hudEl('hud').getAttribute('data-keyboard-lock')).toBe('on');

    // Countdown: typing keys, Backspace, Enter, Tab, arrows and Escape are all
    // cancelled before the page sees them; the countdown keeps running.
    for (const [key, code] of [
      ['a', 'KeyA'],
      ['Backspace', 'Backspace'],
      ['Enter', 'Enter'],
      ['Tab', 'Tab'],
      ['ArrowLeft', 'ArrowLeft'],
      ['Escape', 'Escape'],
    ] as const) {
      const event = dispatchKeydownEvent(input, { key, code });
      expect(event.defaultPrevented, key).toBe(true);
      expect(controller.getPhase(), key).toBe('countdown');
    }
    // Pure modifier keys pass so extension shortcuts can still form.
    const shift = dispatchKeydownEvent(input, { key: 'Shift', code: 'ShiftLeft' });
    expect(shift.defaultPrevented).toBe(false);
    // Extension command combos are left to the browser.
    const combo = dispatchKeydownEvent(input, { key: 'X', code: 'KeyX', altKey: true, shiftKey: true });
    expect(combo.defaultPrevented).toBe(false);
    expect(controller.getPhase()).toBe('countdown');

    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.getPhase()).toBe('active');
    expect(input.value).toBe('');

    const typed = dispatchKeydownEvent(input, { key: 'x', code: 'KeyX' });
    expect(typed.defaultPrevented).toBe(true);
    expect(controller.getPhase()).toBe('active');
    expect(input.value).toBe('');

    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('paused');
    const whilePaused = dispatchKeydownEvent(input, { key: 'y', code: 'KeyY' });
    expect(whilePaused.defaultPrevented).toBe(true);
    expect(controller.getPhase()).toBe('paused');

    // HUD controls stay usable: keys targeted inside the HUD shadow tree pass.
    const pauseBtn = hudEl('hud-pause');
    const onHud = dispatchKeydownEvent(pauseBtn, { key: 'a', code: 'KeyA' });
    expect(onHud.defaultPrevented).toBe(false);
    expect(controller.getPhase()).toBe('paused');
  });

  it('complete typing exactly while keys are locked, and the emergency abort still works', async () => {
    const input = addInput({ focus: true });
    expect(arm([typeOp('h', 80), typeOp('i', 80)], { countdownMs: 0, timing: lockTiming }).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 5; i += 1) {
      dispatchKeydownEvent(input, { key: 'z', code: 'KeyZ' });
    }
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 200);
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe('hi');
    const completed = lastState(mock)!;
    expect(completed.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 2 });

    cleanupDom();
    resetOpSeq();
    const other = addInput({ focus: true });
    expect(arm([typeOp('a', 500)], { countdownMs: 0, timing: lockTiming }).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('active');
    // Emergency stop message (background shortcut) still aborts immediately.
    send(controller, { type: 'TG_ABORT', reason: 'Emergency shortcut', external: true });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('external');
    expect(other.value).toBe('');
    await vi.advanceTimersByTimeAsync(3000);
    expect(other.value).toBe('');
  });

  it('keeps the old abort-on-typing behaviour when keyboard lock is off or missing', async () => {
    const input = addInput({ focus: true });
    expect(arm([typeOp('a', 500)], { countdownMs: 1000, timing: { lockKeyboard: false } }).ok).toBe(true);
    // Countdown never aborts on typing when lock is off.
    const inCountdown = dispatchKeydownEvent(input, { key: 'a', code: 'KeyA' });
    expect(inCountdown.defaultPrevented).toBe(false);
    expect(controller.getPhase()).toBe('countdown');
    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.getPhase()).toBe('active');
    expect(hudEl('hud').getAttribute('data-keyboard-lock')).toBe('off');

    const typed = dispatchKeydownEvent(input, { key: 'a', code: 'KeyA' });
    expect(typed.defaultPrevented).toBe(false);
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('input-detected');

    cleanupDom();
    const legacy = addInput({ focus: true });
    // A legacy plan without the lockKeyboard field also aborts.
    expect(arm([typeOp('a', 500)], { countdownMs: 0 }).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    dispatchKeydownEvent(legacy, { key: 'a', code: 'KeyA' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('input-detected');
  });
});

describe('resumable safety-guard aborts', () => {
  it('resumes remaining ops from currentOpIndex after Continue re-verifies the same field', async () => {
    const input = await armActive(
      [typeOp('a', 200), typeOp('b', 200), typeOp('c', 200)],
      { sessionId: 'resume-ok' },
    );
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 250);
    expect(input.value).toBe('a');
    expect(controller.getPhase()).toBe('active');

    const other = addInput({ id: 'other-input', focus: false });
    other.focus();
    expect(controller.getPhase()).toBe('aborted');
    const aborted = lastState(mock)!;
    expect(aborted).toMatchObject({
      sessionId: 'resume-ok',
      phase: 'aborted',
      reasonCode: 'focus-change',
      targetLabel: 'input[type=text]',
      currentOpIndex: 1,
      planOpCount: 3,
      resumable: true,
    });
    expect(typeof aborted.stateSeq).toBe('number');
    expect(input.value).toBe('a');
    // HUD offers Continue for the resumable abort.
    const hudResume = hudEl('hud-resume') as HTMLButtonElement;
    expect(hudResume.hidden).toBe(false);
    expect(hudResume.disabled).toBe(false);
    expect(hudResume.textContent).toBe('Continue');
    expect(hudEl('hud-detail').textContent).toMatch(/Continue/i);

    // Silent wait never auto-resumes.
    await vi.advanceTimersByTimeAsync(2000);
    expect(controller.getPhase()).toBe('aborted');
    expect(input.value).toBe('a');

    // Return focus to the exact field, then explicitly Continue.
    input.focus();
    input.setSelectionRange(1, 1);
    expect(document.activeElement).toBe(input);
    const result = resume();
    expect(result).toEqual({ ok: true, phase: 'active' });
    expect(controller.getPhase()).toBe('active');
    const resumed = lastState(mock)!;
    expect(resumed.phase).toBe('active');
    expect(resumed.currentOpIndex).toBe(1);
    expect(resumed.resumable).toBeUndefined();
    expect(resumed.reasonCode).toBeUndefined();
    expect(resumed.message).toBeUndefined();
    expect(resumed.stateSeq!).toBeGreaterThan(aborted.stateSeq!);

    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 200 + 200);
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe('abc');
    const finalState = lastState(mock)!;
    expect(finalState.phase).toBe('completed');
    expect(finalState.currentOpIndex).toBe(3);
    expect(finalState.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 3 });
    const resumedStates = stateMessages(mock).filter((state) => state.sessionId === 'resume-ok');
    expect(resumedStates.map((state) => state.phase)).toContain('completed');
  });

  it('refuses Continue safely when the value changed, dropping the snapshot', async () => {
    const input = await armActive([typeOp('a', 100), typeOp('b', 100), typeOp('c', 100)], { sessionId: 'resume-value' });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 130);
    expect(input.value).toBe('a');
    const other = addInput({ id: 'other-input', focus: false });
    other.focus();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.resumable).toBe(true);

    input.value = 'aX';
    input.focus();
    input.setSelectionRange(2, 2);
    const result = resume();
    expect(result).toMatchObject({ ok: false, phase: 'aborted', reasonCode: 'verification-failed' });
    expect(controller.getPhase()).toBe('aborted');
    const refused = lastState(mock)!;
    expect(refused.phase).toBe('aborted');
    expect(refused.reasonCode).toBe('verification-failed');
    expect(refused.resumable).toBeUndefined();
    expect(hudEl('hud-resume').hidden).toBe(true);
    const before = mock.allMessages.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(input.value).toBe('aX');
    expect(mock.allMessages.length).toBe(before);
    expect(resume()).toMatchObject({ ok: false, phase: 'aborted', error: 'Nothing to continue.' });
  });

  it('refuses Continue when the caret moved, focus is elsewhere, or the field is read-only', async () => {
    // Caret moved.
    let input = await armActive([typeOp('a', 100), typeOp('b', 100), typeOp('c', 100)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 130);
    expect(input.value).toBe('a');
    addInput({ id: 'other-input', focus: false }).focus();
    expect(controller.getPhase()).toBe('aborted');
    input.focus();
    input.setSelectionRange(0, 0);
    expect(resume()).toMatchObject({ ok: false, phase: 'aborted', reasonCode: 'selection-moved' });
    expect(controller.getPhase()).toBe('aborted');
    expect(input.value).toBe('a');
    await vi.advanceTimersByTimeAsync(2000);
    expect(input.value).toBe('a');

    // Focus stays elsewhere.
    cleanupDom();
    resetOpSeq();
    input = await armActive([typeOp('x', 100), typeOp('y', 100)], { sessionId: 'resume-focus' });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 130);
    expect(input.value).toBe('x');
    const other = addInput({ id: 'other-input', focus: false });
    other.focus();
    expect(controller.getPhase()).toBe('aborted');
    expect(resume()).toMatchObject({ ok: false, phase: 'aborted', reasonCode: 'focus-change' });
    expect(input.value).toBe('x');

    // Read-only field.
    cleanupDom();
    resetOpSeq();
    input = await armActive([typeOp('m', 100), typeOp('n', 100)], { sessionId: 'resume-readonly' });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 130);
    expect(input.value).toBe('m');
    addInput({ id: 'other-input', focus: false }).focus();
    expect(controller.getPhase()).toBe('aborted');
    input.readOnly = true;
    input.focus();
    expect(resume()).toMatchObject({ ok: false, phase: 'aborted', reasonCode: 'target-readonly' });
    expect(input.value).toBe('m');
  });

  it('resumes after input-detected only while the expected value and caret are intact', async () => {
    // Legacy plan (no lockKeyboard) aborts on trusted physical typing.
    const input = await armActive([typeOp('a', 150), typeOp('b', 150)], { sessionId: 'resume-input' });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 170);
    expect(input.value).toBe('a');
    dispatchKeydownEvent(input, { key: 'z', code: 'KeyZ' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('input-detected');
    expect(lastState(mock)!.resumable).toBe(true);
    // Synthetic keydown did not change the field: Continue finishes cleanly.
    expect(resume()).toEqual({ ok: true, phase: 'active' });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 150);
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe('ab');

    // Now a real extra character before Continue: refused.
    cleanupDom();
    resetOpSeq();
    const input2 = await armActive([typeOp('a', 150), typeOp('b', 150), typeOp('c', 150)]);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 170);
    expect(input2.value).toBe('a');
    dispatchKeydownEvent(input2, { key: 'z', code: 'KeyZ' });
    expect(controller.getPhase()).toBe('aborted');
    input2.value = 'aZ';
    input2.setSelectionRange(2, 2);
    expect(resume()).toMatchObject({ ok: false, phase: 'aborted', reasonCode: 'verification-failed' });
    expect(input2.value).toBe('aZ');
  });

  it('never keeps a snapshot for user stops, external aborts, hidden pages, or removed targets', async () => {
    // User stop.
    let input = await armActive([typeOp('a', 100), typeOp('b', 100)], { sessionId: 'stop-user' });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 120);
    send(controller, { type: 'TG_ABORT', reason: 'user' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.resumable).toBeUndefined();
    expect(hudEl('hud-resume').hidden).toBe(true);
    expect(resume()).toMatchObject({ ok: false, phase: 'aborted', error: 'Nothing to continue.' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(input.value).toBe('a');

    // External tab/window abort.
    cleanupDom();
    resetOpSeq();
    input = await armActive([typeOp('a', 100), typeOp('b', 100)], { sessionId: 'stop-ext' });
    send(controller, { type: 'TG_ABORT', reason: 'Active tab changed', external: true });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('tab-or-window-changed');
    expect(lastState(mock)!.resumable).toBeUndefined();
    expect(resume().ok).toBe(false);

    // Page hidden: typing keeps going in background tabs, and a later user
    // stop still drops any snapshot.
    cleanupDom();
    resetOpSeq();
    input = await armActive([typeOp('a', 100), typeOp('b', 100)], { sessionId: 'keep-hidden' });
    setDocumentVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getPhase()).toBe('active');
    expect(lastState(mock)!.phase).not.toBe('aborted');
    setDocumentVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(controller.getPhase()).toBe('active');
    send(controller, { type: 'TG_ABORT', reason: 'user' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('user');
    expect(lastState(mock)!.resumable).toBeUndefined();
    expect(resume().ok).toBe(false);

    // Target removed from the DOM.
    cleanupDom();
    resetOpSeq();
    input = await armActive([typeOp('a', 100), typeOp('b', 100)], { sessionId: 'stop-gone' });
    input.remove();
    await Promise.resolve();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('target-gone');
    expect(lastState(mock)!.resumable).toBeUndefined();
    expect(resume().ok).toBe(false);
  });

  it('clears any resumable snapshot when a new session is armed', async () => {
    const input = await armActive([typeOp('a', 100), typeOp('b', 100)], { sessionId: 'old' });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 120);
    addInput({ id: 'other-input', focus: false }).focus();
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.resumable).toBe(true);

    // Arm a fresh session; the old recovery snapshot is gone.
    expect(arm([typeOp('x', 100)], { countdownMs: 500, sessionId: 'new' }).ok).toBe(true);
    expect(controller.getPhase()).toBe('countdown');
    send(controller, { type: 'TG_ABORT', reason: 'user' });
    expect(lastState(mock)!.sessionId).toBe('new');
    expect(resume()).toMatchObject({ ok: false, phase: 'aborted', error: 'Nothing to continue.' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(input.value).toBe('a');
  });

  it('wires the HUD Continue button to the resumable path and rejects resume while busy', async () => {
    const input = await armActive([typeOp('a', 100), typeOp('b', 100), typeOp('c', 100)], { sessionId: 'hud-resume' });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 120);
    const other = addInput({ id: 'other-input', focus: false });
    other.focus();
    expect(controller.getPhase()).toBe('aborted');
    const abortState = lastState(mock)!;
    expect(abortState.reasonCode).toBe('focus-change');
    expect(abortState.resumable).toBe(true);
    // Clicking HUD Continue without restoring focus refuses safely.
    (hudEl('hud-resume') as HTMLButtonElement).click();
    expect(controller.getPhase()).toBe('aborted');
    const refusedState = lastState(mock)!;
    expect(refusedState.reasonCode).toBe('focus-change');
    expect(refusedState.resumable).toBeUndefined();
    expect(refusedState.stateSeq!).toBeGreaterThan(abortState.stateSeq!);

    // While a session is active, TG_RESUME is rejected as busy.
    cleanupDom();
    resetOpSeq();
    await armActive([typeOp('a', 400)], { sessionId: 'busy-resume' });
    expect(resume()).toMatchObject({ ok: false, phase: 'active', error: 'A session is already running.' });
  });
});
