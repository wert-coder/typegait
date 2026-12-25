// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContentController, yieldToMain } from '../../src/content/controller';
import { PROFILE_PRESETS, generatePlan } from '../../src/core';
import type { Plan } from '../../src/core/types';
import type { ChromeMock } from './helpers';
import { addInput, cleanupDom, installChromeMock, lastState, send } from './helpers';

let mock: ChromeMock;
let controller: ContentController;

class ManualPort1 {
  onmessage: ((event: MessageEvent) => void) | null = null;
  close = vi.fn();
}

let yieldQueue: ManualPort1[] = [];

class ManualMessageChannel {
  port1 = new ManualPort1();
  port2 = {
    postMessage: (_data: unknown): void => {
      yieldQueue.push(this.port1);
    },
    close: vi.fn(),
  };
}

function stubManualChannel(): void {
  yieldQueue = [];
  vi.stubGlobal('MessageChannel', ManualMessageChannel as unknown as typeof MessageChannel);
}

async function flushOneYield(): Promise<void> {
  const port = yieldQueue.shift();
  if (!port) throw new Error('No pending instant yield');
  const handler = port.onmessage;
  port.onmessage = null;
  handler?.(new MessageEvent('message'));
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

async function flushAllYields(): Promise<void> {
  let guard = 0;
  while (yieldQueue.length > 0) {
    guard += 1;
    if (guard > 10_000) throw new Error('Instant loop did not settle');
    await flushOneYield();
  }
}

const LONG_TEXT =
  'Instant mode types every planned slip, correction, rewind and pause in one quick burst, without waiting for any delay at all. '.repeat(
    6,
  );

function instantPlan(text: string, seed = 7): Plan {
  const preset = PROFILE_PRESETS.find((candidate) => candidate.id === 'instant')!;
  return generatePlan({
    text,
    timing: {
      ...preset.timing,
      mistakeRatePer100Chars: 5,
      rewriteRatePer100Words: 8,
      distractionRatePer100Words: 2,
    },
    seed,
  });
}

function armPlan(plan: Plan, sessionId: string, countdownMs = 0): void {
  const result = send(controller, { type: 'TG_ARM', plan, countdownMs, sessionId });
  expect(result.response).toMatchObject({ ok: true, phase: 'countdown' });
}

beforeEach(() => {
  cleanupDom();
  yieldQueue = [];
  mock = installChromeMock();
  controller = new ContentController();
});

afterEach(() => {
  controller.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cleanupDom();
  delete (globalThis as { chrome?: unknown }).chrome;
});

describe('yieldToMain', () => {
  it('uses MessageChannel.postMessage instead of timers', async () => {
    const spy = vi.spyOn(globalThis, 'setTimeout');
    let posted = 0;
    class InlineChannel {
      port1 = {
        onmessage: null as ((event: MessageEvent) => void) | null,
        close: vi.fn(),
      };
      port2 = {
        postMessage: (): void => {
          posted += 1;
          const port = this.port1;
          queueMicrotask(() => port.onmessage?.(new MessageEvent('message')));
        },
        close: vi.fn(),
      };
    }
    vi.stubGlobal('MessageChannel', InlineChannel as unknown as typeof MessageChannel);

    await yieldToMain();

    expect(posted).toBe(1);
    expect(spy).not.toHaveBeenCalled();
  });

  it('falls back to setTimeout(0) when MessageChannel is unavailable', async () => {
    vi.stubGlobal('MessageChannel', undefined);
    const spy = vi.spyOn(globalThis, 'setTimeout');

    await yieldToMain();

    expect(spy).toHaveBeenCalledWith(expect.any(Function), 0);
  });
});

describe('instant execution', () => {
  it('runs the full plan (mistakes, backspaces, rewinds, pauses) without timer pacing', async () => {
    vi.useFakeTimers();
    stubManualChannel();
    const input = addInput({ focus: true });
    const plan = instantPlan(LONG_TEXT);
    expect(plan.stats.mistakes).toBeGreaterThan(0);
    expect(plan.stats.rewinds).toBeGreaterThan(0);
    expect(plan.stats.pauseOps).toBeGreaterThan(0);
    expect(plan.ops.length).toBeGreaterThan(500);
    expect(plan.ops.every((op) => op.delayMs === 0)).toBe(true);

    armPlan(plan, 'instant-full');
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getPhase()).toBe('active');
    // Execution waits for the non-timer yield, not a 50ms initial settle.
    expect(input.value).toBe('');

    await flushOneYield();
    expect(controller.getPhase()).toBe('active');
    expect(input.value.length).toBeGreaterThan(0);
    expect(input.value.length).toBeLessThan(plan.text.length);

    await flushAllYields();
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe(plan.text);

    const expectedMetrics = {
      typedOps: plan.ops.filter((op) => op.kind === 'type').length,
      backspaces: plan.ops.filter((op) => op.kind === 'backspace').length,
      mistakesCorrected: plan.ops.filter((op) => op.kind === 'backspace' && op.role === 'correction').length,
    };
    const done = lastState(mock)!;
    expect(done.phase).toBe('completed');
    expect(done.metrics).toEqual(expectedMetrics);
    // Fake timers never advanced after countdown, so every op completed on
    // MessageChannel yields alone — no timer paced the plan.
  });

  it('pauses at a batch boundary and Continue finishes the remaining plan', async () => {
    vi.useFakeTimers();
    stubManualChannel();
    const input = addInput({ focus: true });
    const plan = instantPlan(LONG_TEXT, 11);

    armPlan(plan, 'instant-pause');
    await vi.advanceTimersByTimeAsync(0);
    await flushOneYield();
    expect(controller.getPhase()).toBe('active');
    const firstBatch = input.value;
    expect(firstBatch.length).toBeGreaterThan(0);
    expect(firstBatch.length).toBeLessThan(plan.text.length);

    const paused = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(paused.response).toMatchObject({ ok: true, phase: 'paused' });
    expect(controller.getPhase()).toBe('paused');
    // A stale yield from the previous loop must not resume typing.
    if (yieldQueue.length > 0) await flushOneYield();
    expect(controller.getPhase()).toBe('paused');
    expect(input.value).toBe(firstBatch);

    const mid = send(controller, { type: 'TG_GET_STATE' }).response as { ok: boolean; state: { phase: string; sessionId: string } };
    expect(mid.ok).toBe(true);
    expect(mid.state).toMatchObject({ phase: 'paused', sessionId: 'instant-pause' });

    const continued = send(controller, { type: 'TG_TOGGLE_PAUSE' });
    expect(continued.response).toMatchObject({ ok: true, phase: 'active' });
    expect(yieldQueue.length).toBeGreaterThan(0);
    await flushAllYields();
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe(plan.text);

    // Terminal state is retained for panel hydration until the next session,
    // while a fresh controller reports an idle null state.
    expect(send(controller, { type: 'TG_GET_STATE' }).response).toMatchObject({
      ok: true,
      state: { phase: 'completed', sessionId: 'instant-pause' },
    });
    const idle = new ContentController();
    expect(send(idle, { type: 'TG_GET_STATE' }).response).toEqual({ ok: true, state: null });
    idle.dispose();
  });

  it('still guards the locked field: a safety abort stops instantly and Continue resumes it', async () => {
    vi.useFakeTimers();
    stubManualChannel();
    const input = addInput({ focus: true });
    const other = addInput({ id: 'other-input', focus: false });
    const plan = instantPlan(LONG_TEXT, 13);

    armPlan(plan, 'instant-guard');
    await vi.advanceTimersByTimeAsync(0);
    await flushOneYield();
    const partial = input.value;
    expect(partial.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan(plan.text.length);

    other.focus();
    expect(controller.getPhase()).toBe('aborted');
    const aborted = lastState(mock)!;
    expect(aborted).toMatchObject({ phase: 'aborted', reasonCode: 'focus-change', resumable: true });
    // Flushing the in-flight yield never types into the wrong field.
    if (yieldQueue.length > 0) await flushOneYield();
    expect(other.value).toBe('');
    expect(input.value).toBe(partial);
    expect(controller.getPhase()).toBe('aborted');

    // Explicit Continue re-verifies the same field and resumes the plan.
    input.focus();
    input.setSelectionRange(partial.length, partial.length);
    const resumed = send(controller, { type: 'TG_RESUME' });
    expect(resumed.response).toMatchObject({ ok: true, phase: 'active' });
    await flushAllYields();
    expect(controller.getPhase()).toBe('completed');
    expect(input.value).toBe(plan.text);
    expect(other.value).toBe('');
  });

  it('stops instantly on user abort without applying remaining ops', async () => {
    vi.useFakeTimers();
    stubManualChannel();
    const input = addInput({ focus: true });
    const plan = instantPlan(LONG_TEXT, 17);

    armPlan(plan, 'instant-stop');
    await vi.advanceTimersByTimeAsync(0);
    await flushOneYield();
    const partial = input.value;
    expect(partial.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan(plan.text.length);

    send(controller, { type: 'TG_ABORT', reason: 'user' });
    expect(controller.getPhase()).toBe('aborted');
    if (yieldQueue.length > 0) await flushOneYield();
    await vi.advanceTimersByTimeAsync(2000);
    expect(controller.getPhase()).toBe('aborted');
    expect(input.value).toBe(partial);
    const state = lastState(mock)!;
    expect(state).toMatchObject({ phase: 'aborted', reasonCode: 'user' });
    expect(state.resumable).toBeUndefined();
  });
});
