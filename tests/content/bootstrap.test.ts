// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTENT_GLOBAL_FLAG, bootstrapContentScript } from '../../src/content/bootstrap';
import type { ContentController } from '../../src/content/controller';
import type { ChromeMock } from './helpers';
import { cleanupDom, installChromeMock } from './helpers';

let mock: ChromeMock;

function resetGlobalFlag(): void {
  delete (globalThis as Record<string, unknown>)[CONTENT_GLOBAL_FLAG];
}

beforeEach(() => {
  cleanupDom();
  resetGlobalFlag();
  mock = installChromeMock();
});

afterEach(() => {
  resetGlobalFlag();
  delete (globalThis as { chrome?: unknown }).chrome;
  cleanupDom();
  vi.resetModules();
});

describe('content script bootstrap', () => {
  it('initializes exactly once and stores the controller behind the global flag', () => {
    const first = bootstrapContentScript();
    expect(first).not.toBeNull();
    expect((globalThis as Record<string, unknown>)[CONTENT_GLOBAL_FLAG]).toEqual({
      controller: first,
    });
    expect(mock.chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);

    const second = bootstrapContentScript();
    expect(second).toBeNull();
    expect(mock.chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
    expect((globalThis as Record<string, unknown>)[CONTENT_GLOBAL_FLAG]).toEqual({
      controller: first,
    });
    first!.dispose();
  });

  it('registers a single synchronous message listener that answers TG_PING and returns false', () => {
    const controller = bootstrapContentScript();
    expect(controller).not.toBeNull();
    expect(mock.listeners).toHaveLength(1);
    const listener = mock.listeners[0]!;

    let response: unknown;
    const sendResponse = vi.fn((value?: unknown) => {
      response = value;
    });
    const returned = listener({ type: 'TG_PING' }, {}, sendResponse);
    expect(returned).toBe(false);
    expect(sendResponse).toHaveBeenCalledTimes(1);
    expect(response).toEqual({ ok: true, ready: true, phase: 'idle' });

    // Unknown messages are ignored without a response.
    const ignoredResponse = vi.fn();
    expect(listener({ type: 'TG_NOT_A_REAL_MESSAGE' }, {}, ignoredResponse)).toBe(false);
    expect(listener(null, {}, ignoredResponse)).toBe(false);
    expect(ignoredResponse).not.toHaveBeenCalled();
    controller!.dispose();
  });

  it('drives a message end-to-end through the registered listener and controller', () => {
    const controller = bootstrapContentScript()!;
    const listener = mock.listeners[0]!;
    let armResponse: unknown;
    expect(listener({ type: 'TG_ARM', sessionId: 'bad-arm', countdownMs: 0, plan: null }, {}, (value?: unknown) => {
      armResponse = value;
    })).toBe(false);
    expect(armResponse).toMatchObject({ ok: false, phase: 'idle', error: 'Missing plan.' });

    const pingResponse = vi.fn();
    listener({ type: 'TG_PING' }, {}, pingResponse);
    expect(pingResponse).toHaveBeenCalledWith({ ok: true, ready: true, phase: 'idle' });
    controller.dispose();
  });

  it('works without chrome.runtime.onMessage (returns controller, no listener)', () => {
    delete (globalThis as { chrome?: unknown }).chrome;
    const controller = bootstrapContentScript();
    expect(controller).not.toBeNull();
    expect((globalThis as Record<string, unknown>)[CONTENT_GLOBAL_FLAG]).toEqual({ controller });
    expect(bootstrapContentScript()).toBeNull();
    controller!.dispose();
  });

  it('main.ts entry auto-bootstraps once and re-evaluation is idempotent', async () => {
    vi.resetModules();
    const main = await import('../../src/content/main');
    expect(main.CONTENT_GLOBAL_FLAG).toBe('__typegaitContentScriptInitialized');
    expect(mock.chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
    const stored = (globalThis as Record<string, unknown>)[CONTENT_GLOBAL_FLAG] as {
      controller: ContentController;
    };
    expect(stored?.controller).toBeInstanceOf(main.ContentController);
    expect(stored.controller.getPhase()).toBe('idle');

    // A second bootstrapped entry (simulating script re-injection) is a no-op.
    vi.resetModules();
    const mainAgain = await import('../../src/content/main');
    expect(mainAgain.ContentController).not.toBe(main.ContentController); // fresh module instance
    expect(mock.chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
    const storedAgain = (globalThis as Record<string, unknown>)[CONTENT_GLOBAL_FLAG] as {
      controller: ContentController;
    };
    expect(storedAgain.controller).toBe(stored.controller);

    // The one listener answers from the existing controller.
    const sendResponse = vi.fn();
    expect(mock.listeners[0]!({ type: 'TG_PING' }, {}, sendResponse)).toBe(false);
    expect(sendResponse).toHaveBeenCalledWith({ ok: true, ready: true, phase: 'idle' });

    stored.controller.dispose();
  });
});
