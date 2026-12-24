// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentController, INITIAL_SETTLE_MS } from '../../src/content/controller';
import type { ChromeMock } from './helpers';
import {
  addContentEditable,
  addInput,
  addTextarea,
  armMessage,
  backspaceOp,
  cleanupDom,
  installChromeMock,
  lastState,
  pauseOp,
  resetOpSeq,
  send,
  setCaretInEditable,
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

function hudStatus(): string {
  return hudEl('hud-status').textContent ?? '';
}

function hudRootExists(): boolean {
  return document.querySelector('#typegait-hud-host')?.shadowRoot != null;
}

interface ArmResponse {
  ok: boolean;
  phase: string;
  sessionId?: string;
  error?: string;
}

function arm(ops: Parameters<typeof armMessage>[0], options: Parameters<typeof armMessage>[1] = {}): ArmResponse {
  return send(controller, armMessage(ops, options)).response as ArmResponse;
}

/** Focuses an input, arms a 0ms countdown and lets capture + settle finish. */
async function startActive(ops: Parameters<typeof armMessage>[0], options: Parameters<typeof armMessage>[1] = {}): Promise<HTMLInputElement> {
  const input = addInput({ focus: true });
  const response = arm(ops, { countdownMs: 0, ...options });
  expect(response.ok).toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(controller.getPhase()).toBe('active');
  return input;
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

describe('message handling basics', () => {
  it('answers TG_PING synchronously with the current phase and returns false', () => {
    const result = send(controller, { type: 'TG_PING' });
    expect(result.returned).toBe(false);
    expect(result.responded).toBe(true);
    expect(result.response).toEqual({ ok: true, ready: true, phase: 'idle' });
  });

  it('ignores unknown or malformed messages without responding', () => {
    for (const message of [null, undefined, 'TG_PING', 42, {}, { type: 'SOMETHING_ELSE' }]) {
      const result = send(controller, message);
      expect(result.returned).toBe(false);
      expect(result.responded).toBe(false);
    }
    expect(stateMessages(mock)).toHaveLength(0);
  });

  it('does not mount the HUD or send state before a session starts', () => {
    expect(hudRootExists()).toBe(false);
    expect(stateMessages(mock)).toHaveLength(0);
    expect(controller.getState()).toBeNull();
  });
});

describe('TG_ARM validation', () => {
  it('rejects malformed arm messages without starting a session', () => {
    const base = armMessage([typeOp('a', 10)], { countdownMs: 500 });
    const cases: Array<[string, unknown]> = [
      ['missing sessionId', { ...base, sessionId: '' }],
      ['negative countdown', { ...base, countdownMs: -1 }],
      ['NaN countdown', { ...base, countdownMs: Number.NaN }],
      ['missing plan', { ...base, plan: undefined }],
      ['empty ops', { ...base, plan: { ...base.plan, ops: [] } }],
      ['missing plan text', { ...base, plan: { ...base.plan, text: undefined } }],
      ['negative delay', { ...base, plan: { ...base.plan, ops: [{ id: 'x', kind: 'pause', reason: 'comma', delayMs: -5 }] } }],
      ['NaN delay', { ...base, plan: { ...base.plan, ops: [{ id: 'x', kind: 'pause', reason: 'comma', delayMs: Number.NaN }] } }],
      ['unknown op kind', { ...base, plan: { ...base.plan, ops: [{ id: 'x', kind: 'click', delayMs: 5 }] } }],
      ['empty type text', { ...base, plan: { ...base.plan, ops: [{ id: 'x', kind: 'type', text: '', role: 'target', delayMs: 5 }] } }],
    ];
    for (const [label, message] of cases) {
      const result = send(controller, message);
      expect(result.returned, label).toBe(false);
      expect(result.responded, label).toBe(true);
      const response = result.response as ArmResponse;
      expect(response.ok, label).toBe(false);
      expect(typeof response.error, label).toBe('string');
      expect(controller.getPhase(), label).toBe('idle');
    }
    expect(stateMessages(mock)).toHaveLength(0);
    expect(hudRootExists()).toBe(false);
  });
});

describe('countdown, capture and completion', () => {
  it('runs a full typing plan into an input with countdown, pause op, backspace and metrics', async () => {
    const input = addInput({ focus: true });
    const ops = [
      typeOp('H', 100),
      typeOp('i', 150),
      pauseOp(200),
      backspaceOp(120, 'correction'),
      typeOp('!', 100),
    ];
    const armed = arm(ops, { countdownMs: 1000, sessionId: 'sess-full' });
    expect(armed).toEqual({ ok: true, phase: 'countdown', sessionId: 'sess-full' });

    // Immediate countdown state + HUD.
    let state = lastState(mock)!;
    expect(state).toMatchObject({
      sessionId: 'sess-full',
      phase: 'countdown',
      planOpCount: 5,
      currentOpIndex: 0,
      lockLevel: 'exact-field',
      speedFactor: 1,
      countdownRemainingMs: 1000,
      elapsedMs: 0,
      metrics: { mistakesCorrected: 0, backspaces: 0, typedOps: 0 },
    });
    expect(state.targetLabel).toBeUndefined();
    expect(hudRootExists()).toBe(true);
    expect(hudStatus()).toBe('Click a field… 1');
    expect(send(controller, { type: 'TG_PING' }).response).toEqual({ ok: true, ready: true, phase: 'countdown' });

    // Halfway through the countdown: still counting, no edits yet.
    await vi.advanceTimersByTimeAsync(500);
    expect(controller.getPhase()).toBe('countdown');
    state = lastState(mock)!;
    expect(state.phase).toBe('countdown');
    expect(state.countdownRemainingMs).toBeLessThanOrEqual(600);
    expect(state.countdownRemainingMs).toBeGreaterThan(0);
    expect(input.value).toBe('');
    expect(input.selectionStart).toBe(0);

    // Countdown end captures the target and enters active.
    await vi.advanceTimersByTimeAsync(500);
    expect(controller.getPhase()).toBe('active');
    state = lastState(mock)!;
    expect(state.phase).toBe('active');
    expect(state.targetLabel).toBe('input[type=text]');
    expect(state.lockLevel).toBe('exact-field');
    expect(state.countdownRemainingMs).toBeUndefined();
    expect(state.currentOpIndex).toBe(0);
    expect(state.elapsedMs).toBe(0);
    expect(hudStatus()).toBe('Typing input[type=text] · 0/5');
    expect(send(controller, { type: 'TG_PING' }).response).toEqual({ ok: true, ready: true, phase: 'active' });

    // Settle delay: nothing typed yet.
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS - 1);
    expect(input.value).toBe('');
    await vi.advanceTimersByTimeAsync(1);

    // Op 0: "H" after 100ms.
    await vi.advanceTimersByTimeAsync(99);
    expect(input.value).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('H');
    expect(input.selectionStart).toBe(1);
    state = lastState(mock)!;
    expect(state.phase).toBe('active');
    expect(state.currentOpIndex).toBe(1);
    expect(state.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 1 });
    expect(state.targetLabel).toBe('input[type=text]');
    // No raw page data in state messages.
    expect(JSON.stringify(mock.allMessages)).not.toContain('"H"');
    expect(hudStatus()).toBe('Typing input[type=text] · 1/5');

    // Op 1: "i" after 150ms.
    await vi.advanceTimersByTimeAsync(150);
    expect(input.value).toBe('Hi');
    expect(lastState(mock)!.currentOpIndex).toBe(2);

    // Op 2: PauseOp waits 200ms and does not touch the DOM.
    await vi.advanceTimersByTimeAsync(199);
    expect(lastState(mock)!.currentOpIndex).toBe(2);
    expect(input.value).toBe('Hi');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('Hi');
    expect(lastState(mock)!.currentOpIndex).toBe(3);

    // Op 3: backspace deletes one preceding atom.
    await vi.advanceTimersByTimeAsync(120);
    expect(input.value).toBe('H');
    expect(input.selectionStart).toBe(1);
    state = lastState(mock)!;
    expect(state.currentOpIndex).toBe(4);
    expect(state.metrics).toEqual({ mistakesCorrected: 1, backspaces: 1, typedOps: 2 });

    // Op 4: "!" completes the plan.
    await vi.advanceTimersByTimeAsync(100);
    expect(input.value).toBe('H!');
    state = lastState(mock)!;
    expect(state.phase).toBe('completed');
    expect(state.message).toBe('Done');
    expect(state.reasonCode).toBeUndefined();
    expect(state.currentOpIndex).toBe(5);
    expect(state.planOpCount).toBe(5);
    expect(state.targetLabel).toBe('input[type=text]');
    expect(state.metrics).toEqual({ mistakesCorrected: 1, backspaces: 1, typedOps: 3 });
    // Active time = 50 settle + 100 + 150 + 200 + 120 + 100 = 720ms.
    expect(state.elapsedMs).toBe(720);
    expect(hudStatus()).toBe('Done · input[type=text] · 5/5');
    expect((hudEl('hud-dismiss') as HTMLButtonElement).hidden).toBe(false);
    expect((hudEl('hud-pause') as HTMLButtonElement).disabled).toBe(true);
    expect((hudEl('hud-stop') as HTMLButtonElement).disabled).toBe(true);
    expect(send(controller, { type: 'TG_PING' }).response).toEqual({ ok: true, ready: true, phase: 'completed' });

    // Everything is quiet after completion.
    const countAfterDone = mock.allMessages.length;
    await vi.advanceTimersByTimeAsync(10000);
    expect(mock.allMessages.length).toBe(countAfterDone);
    expect(input.value).toBe('H!');

    // All emitted states carry the session id and lock level.
    for (const s of stateMessages(mock)) {
      expect(s.sessionId).toBe('sess-full');
      expect(s.lockLevel).toBe('exact-field');
      expect(typeof s.updatedAt).toBe('number');
      expect(s.metrics).toBeDefined();
    }
  });

  it('shows countdown seconds decreasing in the HUD for a longer countdown', async () => {
    addInput({ focus: true });
    arm([typeOp('a', 50)], { countdownMs: 3000 });
    expect(hudStatus()).toBe('Click a field… 3');
    await vi.advanceTimersByTimeAsync(800);
    expect(hudStatus()).toBe('Click a field… 3');
    await vi.advanceTimersByTimeAsync(300); // t=1100, remaining 1900
    expect(hudStatus()).toBe('Click a field… 2');
    await vi.advanceTimersByTimeAsync(1000); // t=2100, remaining 900
    expect(hudStatus()).toBe('Click a field… 1');
    expect(controller.getPhase()).toBe('countdown');
    await vi.advanceTimersByTimeAsync(900);
    expect(controller.getPhase()).toBe('active');
    expect(hudStatus()).toBe('Typing input[type=text] · 0/1');
  });

  it('emits throttled countdown state updates while counting down', async () => {
    addInput({ focus: true });
    arm([typeOp('a', 50)], { countdownMs: 500 });
    await vi.advanceTimersByTimeAsync(450);
    const countdownStates = stateMessages(mock).filter((s) => s.phase === 'countdown');
    expect(countdownStates.length).toBeGreaterThanOrEqual(4);
    const remaining = countdownStates.map((s) => s.countdownRemainingMs ?? -1);
    for (let i = 1; i < remaining.length; i += 1) {
      expect(remaining[i]!).toBeLessThan(remaining[i - 1]!);
    }
    expect(remaining[0]).toBe(500);
  });

  it('captures on the next tick when countdownMs is 0', async () => {
    addInput({ focus: true });
    arm([typeOp('a', 50)], { countdownMs: 0 });
    expect(controller.getPhase()).toBe('countdown');
    expect(lastState(mock)!.countdownRemainingMs).toBe(0);
    expect(hudStatus()).toBe('Click a field… 0');
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('active');
    expect(lastState(mock)!.phase).toBe('active');
  });

  it('types multiline text with newlines into a textarea', async () => {
    const textarea = addTextarea({ focus: true });
    const ops = [typeOp('F', 40), typeOp('i', 40), typeOp('\n', 40), typeOp('b', 40)];
    arm(ops, { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(lastState(mock)!.targetLabel).toBe('textarea');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 160);
    expect(textarea.value).toBe('Fi\nb');
    const final = lastState(mock)!;
    expect(final.phase).toBe('completed');
    expect(final.message).toBe('Done');
    expect(final.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 4 });
  });

  it('types into a plain contenteditable and verifies caret offsets', async () => {
    const ce = addContentEditable({ text: '' });
    setCaretInEditable(ce, 0);
    const ops = [
      typeOp('H', 40),
      typeOp('i', 40),
      typeOp(' ', 40),
      typeOp('!', 40),
      backspaceOp(40, 'correction'),
    ];
    arm(ops, { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('active');
    expect(lastState(mock)!.targetLabel).toBe('contenteditable');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 200);
    expect(ce.textContent).toBe('Hi ');
    const final = lastState(mock)!;
    expect(final.phase).toBe('completed');
    expect(final.message).toBe('Done');
    expect(final.targetLabel).toBe('contenteditable');
    expect(final.metrics).toEqual({ mistakesCorrected: 1, backspaces: 1, typedOps: 4 });
  });

  it('types into a contenteditable that already contains text, mid-content', async () => {
    const ce = addContentEditable({ text: 'ac' });
    setCaretInEditable(ce, 1);
    arm([typeOp('b', 30), backspaceOp(30), typeOp('B', 30)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 90);
    expect(ce.textContent).toBe('aBc');
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('emits progress at most every 3 ops when ops are faster than the throttle interval', async () => {
    const input = await startActive(
      Array.from({ length: 6 }, (_, i) => typeOp(String(i + 1), 10)),
      { countdownMs: 0 },
    );
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 60);
    expect(input.value).toBe('123456');
    const states = stateMessages(mock);
    const activeIndexes = states.filter((s) => s.phase === 'active').map((s) => s.currentOpIndex);
    expect(activeIndexes[0]).toBe(0);
    expect(activeIndexes).toEqual([...new Set(activeIndexes)]); // no duplicate index spam
    expect(activeIndexes.length).toBeLessThanOrEqual(5); // 0, 3, 6 (capture/index 0, 3-ops, all, completed)
    expect(lastState(mock)?.phase).toBe('completed');
    const countAfter = states.length;
    await vi.advanceTimersByTimeAsync(1000);
    expect(stateMessages(mock).length).toBe(countAfter);
  });

  it('emits a throttled trailing progress update based on elapsed time', async () => {
    const input = await startActive([typeOp('a', 60), typeOp('b', 60), typeOp('c', 60)], { countdownMs: 0 });
    // Active state emitted at t=0. Settle ends at t=50; op a fires at t=110.
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 60);
    expect(input.value).toBe('a');
    const statesAfterA = stateMessages(mock);
    expect(statesAfterA[statesAfterA.length - 1]).toMatchObject({
      phase: 'active',
      currentOpIndex: 1,
      metrics: { typedOps: 1 },
    });
    // States so far: countdown, active capture, active after op a (>=100ms since capture).
    expect(statesAfterA.length).toBe(3);

    // Op b fires at t=170: only 60ms since the last emit and 1 op -> no immediate emit,
    // a trailing timer is scheduled for t=210.
    await vi.advanceTimersByTimeAsync(60);
    expect(input.value).toBe('ab');
    expect(stateMessages(mock).length).toBe(statesAfterA.length);
    expect(lastState(mock)!.currentOpIndex).toBe(1);

    // t=210: trailing timer emits progress with index 2 (op c is not due until t=230).
    await vi.advanceTimersByTimeAsync(40);
    expect(input.value).toBe('ab');
    expect(stateMessages(mock).length).toBe(statesAfterA.length + 1);
    expect(lastState(mock)).toMatchObject({ phase: 'active', currentOpIndex: 2, metrics: { typedOps: 2 } });

    // t=230: op c fires and completion is emitted immediately, cancelling the trailing timer.
    await vi.advanceTimersByTimeAsync(20);
    expect(input.value).toBe('abc');
    expect(lastState(mock)!.phase).toBe('completed');
    const finalCount = stateMessages(mock).length;
    await vi.advanceTimersByTimeAsync(1000);
    expect(stateMessages(mock).length).toBe(finalCount);
  });
});

describe('TG_ARM concurrency and fresh sessions', () => {
  it('ignores TG_ARM while countdown, active or paused and restates current state', async () => {
    const input = addInput({ focus: true });
    const ops = [typeOp('a', 500), typeOp('b', 500)];
    expect(arm(ops, { countdownMs: 1000, sessionId: 'first' }).ok).toBe(true);

    // During countdown.
    let before = stateMessages(mock).length;
    let response = arm([typeOp('x', 10)], { countdownMs: 50, sessionId: 'second' });
    expect(response).toMatchObject({ ok: false, error: 'busy', phase: 'countdown' });
    expect(controller.getPhase()).toBe('countdown');
    expect(lastState(mock)!.sessionId).toBe('first');
    expect(stateMessages(mock).length).toBe(before + 1); // current state restated
    expect(lastState(mock)!.planOpCount).toBe(2);

    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.getPhase()).toBe('active');

    // During active.
    await vi.advanceTimersByTimeAsync(100);
    response = arm([typeOp('x', 10)], { countdownMs: 50, sessionId: 'second' });
    expect(response).toMatchObject({ ok: false, error: 'busy', phase: 'active' });
    expect(lastState(mock)!.sessionId).toBe('first');

    // During paused.
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('paused');
    response = arm([typeOp('x', 10)], { countdownMs: 50, sessionId: 'second' });
    expect(response).toMatchObject({ ok: false, error: 'busy', phase: 'paused' });
    expect(controller.getPhase()).toBe('paused');
    expect(lastState(mock)!.sessionId).toBe('first');
    expect(input.value).toBe('');

    // Finish the original session to completion.
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(lastState(mock)!.phase).toBe('completed');
    expect(input.value).toBe('ab');
  });

  it('starts a fresh session after terminal phase, resets speed factor and replaces the old HUD', async () => {
    const input = await startActive([typeOp('a', 1000), typeOp('b', 1000)], { countdownMs: 0, sessionId: 'one' });
    expect(send(controller, { type: 'TG_SET_SPEED', factor: 1.5 }).response).toMatchObject({ speedFactor: 1.5 });
    send(controller, { type: 'TG_ABORT' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.speedFactor).toBe(1.5);
    expect(lastState(mock)!.sessionId).toBe('one');
    expect(hudStatus()).toContain('Stopped');

    // New arm is accepted.
    const second = arm([typeOp('X', 50)], { countdownMs: 2000, sessionId: 'two' });
    expect(second).toEqual({ ok: true, phase: 'countdown', sessionId: 'two' });
    const state = lastState(mock)!;
    expect(state).toMatchObject({
      sessionId: 'two',
      phase: 'countdown',
      countdownRemainingMs: 2000,
      speedFactor: 1,
      planOpCount: 1,
      currentOpIndex: 0,
      elapsedMs: 0,
      metrics: { mistakesCorrected: 0, backspaces: 0, typedOps: 0 },
    });
    expect(state.targetLabel).toBeUndefined();
    expect(state.message).toBeUndefined();
    expect(state.reasonCode).toBeUndefined();
    expect(hudStatus()).toBe('Click a field… 2');
    // Old session's plan must not continue; aborting "one" did not type into the input.
    expect(input.value).toBe('');

    // Old pending timers cannot fire; new countdown ends, new plan runs and completes.
    await vi.advanceTimersByTimeAsync(2000);
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    expect(input.value).toBe('X');
    const final = lastState(mock)!;
    expect(final.sessionId).toBe('two');
    expect(final.phase).toBe('completed');
    expect(final.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 1 });
  });

  it('starts a fresh session after a capture error', async () => {
    // First attempt locks nothing (body focused).
    arm([typeOp('a', 50)], { countdownMs: 0, sessionId: 'bad' });
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('error');
    expect(lastState(mock)!.sessionId).toBe('bad');
    expect(hudStatus()).toMatch(/^Error:/);

    addInput({ focus: true });
    expect(arm([typeOp('b', 50)], { countdownMs: 0, sessionId: 'good' }).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('active');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    expect(lastState(mock)!.sessionId).toBe('good');
    expect(lastState(mock)!.phase).toBe('completed');
    expect(controller.getState()!.message).toBe('Done');
  });

  it('resets elapsed state and metrics between sessions even after completion', async () => {
    const input = await startActive([typeOp('a', 50)], { countdownMs: 0, sessionId: 's1' });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    expect(lastState(mock)!.phase).toBe('completed');
    expect(lastState(mock)!.elapsedMs).toBe(100);
    expect(lastState(mock)!.metrics?.typedOps).toBe(1);

    const second = arm([typeOp('b', 30)], { countdownMs: 500, sessionId: 's2' });
    expect(second.ok).toBe(true);
    expect(lastState(mock)).toMatchObject({
      sessionId: 's2',
      phase: 'countdown',
      elapsedMs: 0,
      metrics: { mistakesCorrected: 0, backspaces: 0, typedOps: 0 },
    });
    expect(input.value).toBe('a');
  });
});

describe('pause and resume', () => {
  it('freezes the remaining delay while paused and continues after resume', async () => {
    const input = await startActive([typeOp('A', 1000), typeOp('B', 500)], { countdownMs: 0 });
    // Active start t=0, settle 50 -> op A wait starts at t=50.
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 300); // 300ms into A's 1000ms wait

    const beforePause = stateMessages(mock).length;
    const pauseResponse = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(pauseResponse.returned).toBe(false);
    expect(pauseResponse.response).toEqual({ ok: true, phase: 'paused' });
    expect(controller.getPhase()).toBe('paused');
    let state = lastState(mock)!;
    expect(state.phase).toBe('paused');
    expect(state.currentOpIndex).toBe(0);
    expect(state.elapsedMs).toBe(350);
    expect(state.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 0 });
    expect(hudStatus()).toBe('Paused · input[type=text] · 0/2');
    expect(hudEl('hud-pause').textContent).toBe('Continue');
    expect(hudEl('hud-pause').getAttribute('aria-pressed')).toBe('true');
    expect(stateMessages(mock).length).toBe(beforePause + 1); // immediate emission

    // Nothing advances during a very long pause; elapsed stays frozen.
    const frozenCount = stateMessages(mock).length;
    await vi.advanceTimersByTimeAsync(10000);
    expect(controller.getPhase()).toBe('paused');
    expect(input.value).toBe('');
    expect(stateMessages(mock).length).toBe(frozenCount);
    expect(controller.getState()!.elapsedMs).toBe(350);

    // Resume: immediate active emission, remaining 700ms then run at normal speed.
    const resumeResponse = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(resumeResponse.response).toEqual({ ok: true, phase: 'active' });
    state = lastState(mock)!;
    expect(state.phase).toBe('active');
    expect(state.currentOpIndex).toBe(0);
    expect(state.elapsedMs).toBe(350);
    expect(stateMessages(mock).length).toBe(frozenCount + 1);

    await vi.advanceTimersByTimeAsync(699);
    expect(input.value).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('A');
    expect(lastState(mock)!.currentOpIndex).toBe(1);
    expect(lastState(mock)!.metrics?.typedOps).toBe(1);

    await vi.advanceTimersByTimeAsync(499);
    expect(input.value).toBe('A');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('AB');
    state = lastState(mock)!;
    expect(state.phase).toBe('completed');
    expect(state.message).toBe('Done');
    // Active elapsed = 350 before pause + 700 + 500 = 1550 (pause excluded).
    expect(state.elapsedMs).toBe(1550);
  });

  it('pauses and resumes multiple times without losing or duplicating time', async () => {
    const input = await startActive([typeOp('A', 400)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100); // 300 left
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    await vi.advanceTimersByTimeAsync(500);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    await vi.advanceTimersByTimeAsync(150); // 150 left
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(input.value).toBe('');
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    await vi.advanceTimersByTimeAsync(149);
    expect(input.value).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('A');
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('pauses and continues during countdown without losing the frozen remainder', async () => {
    const input = addInput({ focus: true });
    const response = arm([typeOp('a', 50)], { countdownMs: 1000 });
    expect(response.ok).toBe(true);
    expect(controller.getPhase()).toBe('countdown');
    expect((hudEl('hud-pause') as HTMLButtonElement).disabled).toBe(false);

    await vi.advanceTimersByTimeAsync(300);
    const pause = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(pause.response).toEqual({ ok: true, phase: 'paused' });
    expect(controller.getPhase()).toBe('paused');
    let state = lastState(mock)!;
    expect(state.phase).toBe('paused');
    expect(state.countdownRemainingMs).toBeGreaterThanOrEqual(650);
    expect(state.countdownRemainingMs).toBeLessThanOrEqual(700);
    expect(hudStatus()).toBe('Paused before start');
    expect(hudEl('hud-pause').textContent).toBe('Continue');
    expect((hudEl('hud-pause') as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(input);

    // The countdown stays frozen for far longer than its original remainder.
    const countFrozen = stateMessages(mock).length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(controller.getPhase()).toBe('paused');
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(stateMessages(mock).length).toBe(countFrozen);
    expect(controller.getState()!.countdownRemainingMs).toBeGreaterThanOrEqual(650);

    // Continue restarts the countdown from the frozen remainder, then locks.
    const resume = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(resume.response).toEqual({ ok: true, phase: 'countdown' });
    state = lastState(mock)!;
    expect(state.phase).toBe('countdown');
    expect(state.countdownRemainingMs).toBeGreaterThanOrEqual(650);
    expect(hudEl('hud-pause').textContent).toBe('Pause');

    await vi.advanceTimersByTimeAsync(640);
    expect(controller.getPhase()).toBe('countdown');
    expect(input.value).toBe('');
    await vi.advanceTimersByTimeAsync(80);
    expect(controller.getPhase()).toBe('active');

    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    expect(input.value).toBe('a');
    expect(lastState(mock)!.phase).toBe('completed');

    const afterTerminal = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(afterTerminal.response).toEqual({ ok: false, phase: 'completed', ignored: true });
    expect(controller.getPhase()).toBe('completed');
    expect(lastState(mock)!.phase).toBe('completed');
    expect((hudEl('hud-pause') as HTMLButtonElement).disabled).toBe(true);
  });

  it('pauses and continues while active, then ignores pause after terminal phases', async () => {
    await startActive([typeOp('a', 50)], { countdownMs: 0 });
    const beforeActive = stateMessages(mock).length;
    const duringActive = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(duringActive.response).toEqual({ ok: true, phase: 'paused' });
    expect(stateMessages(mock).length).toBe(beforeActive + 1);
    expect(hudEl('hud-pause').textContent).toBe('Continue');
    expect(hudStatus()).toContain('Paused');
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(hudEl('hud-pause').textContent).toBe('Pause');
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    expect(lastState(mock)!.phase).toBe('completed');

    const afterTerminal = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(afterTerminal.response).toEqual({ ok: false, phase: 'completed', ignored: true });
    expect((hudEl('hud-pause') as HTMLButtonElement).disabled).toBe(true);
  });

  it('re-verifies lock and caret on resume and aborts if the caret moved while paused', async () => {
    const input = await startActive([typeOp('A', 500)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('paused');

    // Move the caret without any selectionchange event reaching the controller.
    input.value = 'z';
    input.setSelectionRange(0, 0);
    const resume = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(resume.response).toMatchObject({ ok: false, phase: 'aborted' });
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.phase).toBe('aborted');
    expect(state.reasonCode).toBe('verification-failed');
    expect(hudStatus()).toContain('Stopped');
    // Pending wait was aborted; no typing ever happens.
    await vi.advanceTimersByTimeAsync(5000);
    expect(input.value).toBe('z');
    expect(lastState(mock)!.phase).toBe('aborted');
  });

  it('aborts on resume if the caret moved while paused (same value)', async () => {
    const input = addInput({ value: 'hello' });
    input.setSelectionRange(5, 5);
    arm([typeOp('A', 500)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('paused');
    input.setSelectionRange(1, 1);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('selection-moved');
    expect(lastState(mock)!.message).toBe('The caret moved inside the locked field.');
    await vi.advanceTimersByTimeAsync(5000);
    expect(input.value).toBe('hello');
  });

  it('aborts on resume if the field became read-only while paused', async () => {
    const input = await startActive([typeOp('A', 500)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    input.readOnly = true;
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('target-readonly');
    expect(lastState(mock)!.message).toBe('The locked field became read-only.');
  });

  it('pauses and resumes from the HUD pause button without stealing focus', async () => {
    const input = await startActive([typeOp('A', 400), typeOp('B', 400)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100);

    const pauseBtn = hudEl('hud-pause') as HTMLButtonElement;
    const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
    pauseBtn.dispatchEvent(md);
    expect(md.defaultPrevented).toBe(true);
    pauseBtn.click();
    expect(controller.getPhase()).toBe('paused');
    expect(document.activeElement).toBe(input);
    expect(hudStatus()).toBe('Paused · input[type=text] · 0/2');
    await vi.advanceTimersByTimeAsync(1000);
    expect(input.value).toBe('');

    pauseBtn.click();
    expect(controller.getPhase()).toBe('active');
    expect(document.activeElement).toBe(input);
    await vi.advanceTimersByTimeAsync(300);
    expect(input.value).toBe('A');
    await vi.advanceTimersByTimeAsync(400);
    expect(input.value).toBe('AB');
    expect(lastState(mock)!.phase).toBe('completed');
  });
});

describe('abort paths', () => {
  it('aborts during countdown and never captures or types', async () => {
    const input = addInput({ focus: true });
    arm([typeOp('a', 50)], { countdownMs: 1000, sessionId: 'sess-abort' });
    const response = send(controller, { type: 'TG_ABORT' });
    expect(response).toEqual({ returned: false, responded: true, response: { ok: true, phase: 'aborted' } });
    const state = lastState(mock)!;
    expect(state).toMatchObject({
      sessionId: 'sess-abort',
      phase: 'aborted',
      reasonCode: 'user',
      message: 'Stopped by user.',
      currentOpIndex: 0,
      elapsedMs: 0,
    });
    expect(state.targetLabel).toBeUndefined();
    expect(state.metrics).toEqual({ mistakesCorrected: 0, backspaces: 0, typedOps: 0 });
    expect(hudStatus()).toBe('Stopped: Stopped by user.');
    expect((hudEl('hud-dismiss') as HTMLButtonElement).hidden).toBe(false);
    expect(send(controller, { type: 'TG_PING' }).response).toEqual({ ok: true, ready: true, phase: 'aborted' });

    const countAfter = mock.allMessages.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(controller.getPhase()).toBe('aborted');
    expect(input.value).toBe('');
    expect(mock.allMessages.length).toBe(countAfter);
  });

  it('hard-aborts mid-typing, freezes partial text and clears timers', async () => {
    const input = await startActive(
      [typeOp('a', 100), typeOp('b', 100), typeOp('c', 100), typeOp('d', 100)],
      { countdownMs: 0, sessionId: 'sess-mid' },
    );
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100 + 100); // "ab" typed, c pending
    expect(input.value).toBe('ab');

    const abortResponse = send(controller, { type: 'TG_ABORT' });
    expect(abortResponse.response).toEqual({ ok: true, phase: 'aborted' });
    const state = lastState(mock)!;
    expect(state).toMatchObject({
      phase: 'aborted',
      reasonCode: 'user',
      message: 'Stopped by user.',
      currentOpIndex: 2,
      planOpCount: 4,
      metrics: { mistakesCorrected: 0, backspaces: 0, typedOps: 2 },
    });
    expect(state.elapsedMs).toBe(250);
    expect(hudStatus()).toBe('Stopped: Stopped by user. · input[type=text]');

    const countAfter = mock.allMessages.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(input.value).toBe('ab');
    expect(lastState(mock)!.phase).toBe('aborted');
    expect(lastState(mock)!.currentOpIndex).toBe(2);
    expect(mock.allMessages.length).toBe(countAfter);

    // No auto-resume, no retry, no relock: pause toggle and further aborts are ignored.
    expect(send(controller, { type: 'TG_TOGGLE_PAUSE' }).response).toEqual({
      ok: false,
      phase: 'aborted',
      ignored: true,
    });
    const again = send(controller, { type: 'TG_ABORT' });
    expect(again.response).toEqual({ ok: true, phase: 'aborted' });
    expect(mock.allMessages.length).toBe(countAfter);
    expect(controller.abortSession('user', 'again')).toBe(false);
    expect(input.value).toBe('ab');
  });

  it('aborts from paused and never resumes afterwards', async () => {
    const input = await startActive([typeOp('a', 100), typeOp('b', 100)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 20);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(controller.getPhase()).toBe('paused');
    send(controller, { type: 'TG_ABORT' });
    expect(controller.getPhase()).toBe('aborted');
    expect(lastState(mock)!.reasonCode).toBe('user');
    const countAfter = mock.allMessages.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(input.value).toBe('');
    expect(mock.allMessages.length).toBe(countAfter);
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(input.value).toBe('');
    expect(controller.getPhase()).toBe('aborted');
  });

  it('maps background/external abort reasons to reason codes', async () => {
    const cases: Array<{ msg: Record<string, unknown>; reasonCode: string; message: string }> = [
      { msg: { type: 'TG_ABORT', reason: 'Active tab changed', external: true }, reasonCode: 'tab-or-window-changed', message: 'The active tab or window changed.' },
      { msg: { type: 'TG_ABORT', reason: 'Window focus changed', external: true }, reasonCode: 'tab-or-window-changed', message: 'The active tab or window changed.' },
      { msg: { type: 'TG_ABORT', reason: 'Window lost focus', external: true }, reasonCode: 'tab-or-window-changed', message: 'The active tab or window changed.' },
      { msg: { type: 'TG_ABORT', reason: 'Page navigated', external: true }, reasonCode: 'navigation', message: 'The page is navigating away.' },
      { msg: { type: 'TG_ABORT', reason: 'Emergency shortcut', external: true }, reasonCode: 'external', message: 'Stopped by Typegait (Emergency shortcut).' },
      { msg: { type: 'TG_ABORT', reason: 'tab-or-window-changed' }, reasonCode: 'tab-or-window-changed', message: 'The active tab or window changed.' },
      { msg: { type: 'TG_ABORT', external: true }, reasonCode: 'external', message: 'Stopped by Typegait.' },
      { msg: { type: 'TG_ABORT', reason: 'user' }, reasonCode: 'user', message: 'Stopped by user.' },
    ];
    for (const testCase of cases) {
      addInput({ focus: true });
      arm([typeOp('a', 200)], { countdownMs: 0, sessionId: 'ext' });
      await vi.advanceTimersByTimeAsync(0);
      expect(controller.getPhase(), JSON.stringify(testCase.msg)).toBe('active');
      send(controller, testCase.msg);
      const state = lastState(mock)!;
      expect(state.phase, JSON.stringify(testCase.msg)).toBe('aborted');
      expect(state.reasonCode, JSON.stringify(testCase.msg)).toBe(testCase.reasonCode);
      expect(state.message, JSON.stringify(testCase.msg)).toBe(testCase.message);
      expect(controller.getPhase()).toBe('aborted');
      cleanupDom();
    }
  });

  it('aborts when the HUD stop button is clicked and prevents mousedown focus theft', async () => {
    const input = await startActive([typeOp('a', 500), typeOp('b', 500)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100);
    const stopBtn = hudEl('hud-stop') as HTMLButtonElement;
    const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
    stopBtn.dispatchEvent(md);
    expect(md.defaultPrevented).toBe(true);
    stopBtn.click();
    expect(controller.getPhase()).toBe('aborted');
    const state = lastState(mock)!;
    expect(state.reasonCode).toBe('user');
    expect(state.message).toBe('Stopped by user.');
    expect(document.activeElement).toBe(input);
    await vi.advanceTimersByTimeAsync(5000);
    expect(input.value).toBe('');
  });
});

describe('speed factor', () => {
  it('clamps, applies, and resets to 1 on the next TG_ARM', async () => {
    await startActive([typeOp('a', 1000)], { countdownMs: 0, sessionId: 's1' });
    // During active, set speed to 9 -> clamped to 2.
    let response = send(controller, { type: 'TG_SET_SPEED', factor: 9 }).response as {
      speedFactor: number;
      ok?: boolean;
    };
    expect(response.speedFactor).toBe(2);
    await vi.advanceTimersByTimeAsync(100); // let throttled state emit
    expect(lastState(mock)!.speedFactor).toBe(2);
    // Lower clamp.
    response = send(controller, { type: 'TG_SET_SPEED', factor: 0.01 }).response as { speedFactor: number };
    expect(response.speedFactor).toBe(0.5);
    await vi.advanceTimersByTimeAsync(100);
    expect(lastState(mock)!.speedFactor).toBe(0.5);
    // Non-finite factors are ignored (keep current).
    response = send(controller, { type: 'TG_SET_SPEED', factor: Number.NaN }).response as { speedFactor: number };
    expect(response.speedFactor).toBe(0.5);
    response = send(controller, { type: 'TG_SET_SPEED', factor: 1.25 }).response as { speedFactor: number };
    expect(response.speedFactor).toBe(1.25);
    await vi.advanceTimersByTimeAsync(100);
    expect(lastState(mock)!.speedFactor).toBe(1.25);
    expect(hudStatus()).toContain('1.25×');

    send(controller, { type: 'TG_ABORT' });
    // After terminal, TG_SET_SPEED is ignored.
    response = send(controller, { type: 'TG_SET_SPEED', factor: 2 }).response as {
      speedFactor: number;
      ok?: boolean;
    };
    expect(response.ok).toBe(false);
    expect(response.speedFactor).toBe(1.25);
    expect(lastState(mock)!.speedFactor).toBe(1.25);

    // Fresh arm resets factor to 1.
    arm([typeOp('b', 100)], { countdownMs: 500, sessionId: 's2' });
    expect(lastState(mock)!.speedFactor).toBe(1);
  });

  it('applies a speed set during countdown to the upcoming session', async () => {
    addInput({ focus: true });
    arm([typeOp('a', 200)], { countdownMs: 100, sessionId: 's1' });
    const response = send(controller, { type: 'TG_SET_SPEED', factor: 2 }).response as { speedFactor: number; phase: string };
    expect(response).toMatchObject({ ok: true, speedFactor: 2, phase: 'countdown' });
    await vi.advanceTimersByTimeAsync(99);
    expect(controller.getPhase()).toBe('countdown');
    await vi.advanceTimersByTimeAsync(1);
    expect(controller.getPhase()).toBe('active');
    expect(lastState(mock)!.speedFactor).toBe(2);
    // settle is pinned (50ms), then the 200ms delay runs at 2x (=100ms).
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS - 1);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(99);
    expect(lastState(mock)!.phase).toBe('active');
    expect(lastState(mock)!.currentOpIndex).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(lastState(mock)!.phase).toBe('completed');
    expect(lastState(mock)!.metrics?.typedOps).toBe(1);
  });

  it('scales only the remaining portion of the current wait and all future waits', async () => {
    const input = await startActive([typeOp('A', 1000), typeOp('B', 1000)], { countdownMs: 0 });
    // t=0 active; settle done at t=50; op A wait started at t=50.
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 400); // t=450, 600 plan ms left on A
    const speed = send(controller, { type: 'TG_SET_SPEED', factor: 2 }).response as {
      speedFactor: number;
      ok: boolean;
    };
    expect(speed.speedFactor).toBe(2);
    // Remaining 600 plan ms at 2x = 300ms real.
    await vi.advanceTimersByTimeAsync(299);
    expect(input.value).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('A'); // t=750
    // Next op B: 1000 plan ms at 2x = 500ms.
    await vi.advanceTimersByTimeAsync(499);
    expect(input.value).toBe('A');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('AB'); // t=1250
    const final = lastState(mock)!;
    expect(final.phase).toBe('completed');
    expect(final.elapsedMs).toBe(1250);
  });

  it('slowing down mid-wait extends only the remaining portion', async () => {
    const input = await startActive([typeOp('A', 1000)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 500); // t=550, 500 plan ms left
    send(controller, { type: 'TG_SET_SPEED', factor: 0.5 }); // 500 plan ms -> 1000 real ms
    await vi.advanceTimersByTimeAsync(999);
    expect(input.value).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('A');
    expect(lastState(mock)!.phase).toBe('completed');
    expect(lastState(mock)!.elapsedMs).toBe(1550);
  });

  it('keeps pinned pause ops at their exact duration regardless of speed factor', async () => {
    const input = await startActive([typeOp('A', 200), pauseOp(400, { pinned: true }), typeOp('B', 200)], {
      countdownMs: 0,
    });
    send(controller, { type: 'TG_SET_SPEED', factor: 2 }); // also arms the 100ms trailing progress emit
    // settle (pinned 50) at t=50; A wait 200/2=100 -> typed at t=150.
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100);
    expect(input.value).toBe('A');
    expect(lastState(mock)!.currentOpIndex).toBe(0); // throttled: trailing emit fires at t=200
    await vi.advanceTimersByTimeAsync(50); // t=200: progress flushed; pinned pause has 350ms left
    expect(lastState(mock)!.currentOpIndex).toBe(1);
    // Pinned pause: 400ms real total (started at t=150 -> ends t=550), untouched by 2x.
    await vi.advanceTimersByTimeAsync(349);
    expect(lastState(mock)!.currentOpIndex).toBe(1);
    await vi.advanceTimersByTimeAsync(1); // t=550
    expect(lastState(mock)!.currentOpIndex).toBe(2);
    // B wait 200/2=100 -> typed at t=650.
    await vi.advanceTimersByTimeAsync(99);
    expect(input.value).toBe('A');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('AB');
    expect(lastState(mock)!.phase).toBe('completed');
    expect(lastState(mock)!.elapsedMs).toBe(650);
  });

  it('a speed change during a pinned pause does not alter the pinned remainder', async () => {
    const input = await startActive([typeOp('A', 100), pauseOp(500, { pinned: true }), typeOp('B', 100)], {
      countdownMs: 0,
    });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100); // A typed at t=150; pinned pause starts
    expect(lastState(mock)!.currentOpIndex).toBe(1);
    await vi.advanceTimersByTimeAsync(200); // 300ms of pinned pause remain
    send(controller, { type: 'TG_SET_SPEED', factor: 2 });
    await vi.advanceTimersByTimeAsync(299);
    expect(lastState(mock)!.currentOpIndex).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(lastState(mock)!.currentOpIndex).toBe(2);
    // Next op B is unpinned: 100ms plan at 2x = 50ms.
    await vi.advanceTimersByTimeAsync(49);
    expect(input.value).toBe('A');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('AB');
    expect(lastState(mock)!.phase).toBe('completed');
  });

  it('speed changes while paused are applied to the frozen remaining unpinned wait on resume', async () => {
    const input = await startActive([typeOp('A', 1000)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 200); // 800 plan ms left
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    send(controller, { type: 'TG_SET_SPEED', factor: 2 }); // 800 plan ms -> 400 real ms
    await vi.advanceTimersByTimeAsync(5000);
    expect(input.value).toBe('');
    send(controller, { type: 'TG_TOGGLE_PAUSE' });
    await vi.advanceTimersByTimeAsync(399);
    expect(input.value).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(input.value).toBe('A');
    expect(lastState(mock)!.phase).toBe('completed');
  });
});

describe('HUD dismiss', () => {
  it('removes the HUD only in terminal or idle phases', async () => {
    const input = await startActive([typeOp('a', 100)], { countdownMs: 0 });
    expect(hudRootExists()).toBe(true);
    let response = send(controller, { type: 'TG_DISMISS_HUD' }).response;
    expect(response).toMatchObject({ ok: true, dismissed: false, phase: 'active' });
    expect(hudRootExists()).toBe(true);

    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 100);
    expect(lastState(mock)!.phase).toBe('completed');
    expect(input.value).toBe('a');
    response = send(controller, { type: 'TG_DISMISS_HUD' }).response;
    expect(response).toMatchObject({ ok: true, dismissed: true, phase: 'completed' });
    expect(hudRootExists()).toBe(false);
    expect(controller.isHudMounted()).toBe(false);
    // Session state remains queryable after dismissal.
    expect(send(controller, { type: 'TG_PING' }).response).toEqual({ ok: true, ready: true, phase: 'completed' });

    // A new arm brings back a fresh HUD.
    cleanupDom();
    addInput({ focus: true });
    arm([typeOp('b', 50)], { countdownMs: 500, sessionId: 'again' });
    expect(hudRootExists()).toBe(true);
    expect(hudStatus()).toBe('Click a field… 1');
  });

  it('dismiss button on the HUD removes the HUD once terminal', async () => {
    await startActive([typeOp('a', 50)], { countdownMs: 0 });
    await vi.advanceTimersByTimeAsync(INITIAL_SETTLE_MS + 50);
    expect(lastState(mock)!.phase).toBe('completed');
    const dismiss = hudEl('hud-dismiss') as HTMLButtonElement;
    dismiss.click();
    expect(hudRootExists()).toBe(false);
  });
});
