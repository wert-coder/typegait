import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SESSION_STORAGE_KEY } from '../../src/shared/messages';

type Listener = (...args: unknown[]) => unknown;

interface MockEvent {
  addListener: ReturnType<typeof vi.fn>;
  removeListener: ReturnType<typeof vi.fn>;
  hasListener: ReturnType<typeof vi.fn>;
  emit: (...args: unknown[]) => void;
  listenerCount: () => number;
}

function createEvent(): MockEvent {
  const listeners: Listener[] = [];
  return {
    addListener: vi.fn((listener: Listener) => {
      listeners.push(listener);
    }),
    removeListener: vi.fn((listener: Listener) => {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    }),
    hasListener: vi.fn((listener: Listener) => listeners.includes(listener)),
    emit: (...args: unknown[]) => {
      for (const listener of [...listeners]) listener(...args);
    },
    listenerCount: () => listeners.length,
  };
}

interface MockOptions {
  initialStorage?: Record<string, unknown>;
  sidePanelRejects?: boolean;
  storageUnavailable?: boolean;
  tabsQueryRejects?: boolean;
  tabsSendMessageRejects?: boolean;
  runtimeSendMessageRejects?: boolean;
}

function createMockChrome(options: MockOptions = {}) {
  const store = new Map<string, unknown>(Object.entries(options.initialStorage ?? {}));
  const reject = (message: string) => Promise.reject(new Error(message));

  const storageSession = {
    get: vi.fn(async (key: string | string[]) => {
      if (options.storageUnavailable) throw new Error('storage unavailable');
      const keys = Array.isArray(key) ? key : [key];
      const result: Record<string, unknown> = {};
      for (const k of keys) {
        if (store.has(k)) result[k] = store.get(k);
      }
      return result;
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      if (options.storageUnavailable) throw new Error('storage unavailable');
      for (const [key, value] of Object.entries(items)) store.set(key, value);
    }),
    remove: vi.fn(async (key: string | string[]) => {
      if (options.storageUnavailable) throw new Error('storage unavailable');
      const keys = Array.isArray(key) ? key : [key];
      for (const k of keys) store.delete(k);
    }),
  };

  const events = {
    onMessage: createEvent(),
    onInstalled: createEvent(),
    onStartup: createEvent(),
    onCommand: createEvent(),
    onActivated: createEvent(),
    onRemoved: createEvent(),
    onUpdated: createEvent(),
    onFocusChanged: createEvent(),
  };

  const setPanelBehavior = vi.fn(async () => {
    if (options.sidePanelRejects) throw new Error('side panel behavior rejected');
  });

  const queryTabs = vi.fn(async (_query: unknown) => {
    if (options.tabsQueryRejects) throw new Error('no active window');
    return [{ id: 42, windowId: 10 }];
  });

  const sendMessageToTab = vi.fn(async (_tabId: number, _message: unknown) => {
    if (options.tabsSendMessageRejects) throw new Error('no receiving end');
    return undefined;
  });

  const sendRuntimeMessage = vi.fn(async (_message: unknown) => {
    if (options.runtimeSendMessageRejects) throw new Error('no extension page listening');
    return undefined;
  });

  const chromeMock = {
    sidePanel: { setPanelBehavior },
    storage: { session: storageSession },
    runtime: {
      onMessage: events.onMessage,
      onInstalled: events.onInstalled,
      onStartup: events.onStartup,
      sendMessage: sendRuntimeMessage,
    },
    tabs: {
      query: queryTabs,
      sendMessage: sendMessageToTab,
      onActivated: events.onActivated,
      onRemoved: events.onRemoved,
      onUpdated: events.onUpdated,
    },
    windows: { WINDOW_ID_NONE: -1, onFocusChanged: events.onFocusChanged },
    commands: { onCommand: events.onCommand },
  };

  return {
    chromeMock,
    store,
    events,
    setPanelBehavior,
    storageSession,
    queryTabs,
    sendMessageToTab,
    sendRuntimeMessage,
  };
}

type MockChrome = ReturnType<typeof createMockChrome>;

let mock: MockChrome;

async function loadBackground(options: MockOptions = {}): Promise<MockChrome> {
  vi.resetModules();
  mock = createMockChrome(options);
  vi.stubGlobal('chrome', mock.chromeMock);
  await import('../../src/background/main');
  await settle();
  return mock;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function stateMessage(sessionId: string, phase: string, extra: Record<string, unknown> = {}) {
  return {
    type: 'TG_STATE',
    state: {
      sessionId,
      phase,
      planOpCount: 12,
      currentOpIndex: 1,
      speedFactor: 1,
      elapsedMs: 100,
      updatedAt: 1234,
      ...extra,
    },
  };
}

function senderFor(tabId: number, windowId: number) {
  return { tab: { id: tabId, windowId } };
}

async function startSession(tabId: number, windowId: number, sessionId: string, phase = 'countdown') {
  mock.events.onMessage.emit(stateMessage(sessionId, phase), senderFor(tabId, windowId));
  await settle();
}

function lastAbortBroadcast() {
  const calls = mock.sendRuntimeMessage.mock.calls;
  return calls[calls.length - 1]?.[0] as Record<string, unknown> | undefined;
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('background: side panel behavior', () => {
  it('opens the side panel on action click at startup, install and browser startup', async () => {
    await loadBackground();
    expect(mock.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
    expect(mock.setPanelBehavior).toHaveBeenCalledTimes(1);

    mock.events.onInstalled.emit({ reason: 'install' });
    mock.events.onStartup.emit();
    await settle();
    expect(mock.setPanelBehavior).toHaveBeenCalledTimes(3);
  });

  it('swallows setPanelBehavior rejections', async () => {
    await loadBackground({ sidePanelRejects: true });
    mock.events.onInstalled.emit({ reason: 'update' });
    mock.events.onStartup.emit();
    await settle();
    expect(mock.setPanelBehavior).toHaveBeenCalledTimes(3);
  });
});

describe('background: session persistence', () => {
  it('persists only ids as JSON for countdown, active and paused phases', async () => {
    await loadBackground();

    for (const [phase, sessionId] of [
      ['countdown', 's-countdown'],
      ['active', 's-active'],
      ['paused', 's-paused'],
    ] as const) {
      mock.events.onMessage.emit(stateMessage(sessionId, phase, { targetLabel: 'secret field' }), senderFor(7, 2));
      await settle();

      const raw = mock.store.get(SESSION_STORAGE_KEY);
      expect(typeof raw).toBe('string');
      expect(JSON.parse(raw as string)).toEqual({ tabId: 7, windowId: 2, sessionId });
      expect(Object.keys(JSON.parse(raw as string))).toEqual(['tabId', 'windowId', 'sessionId']);
      expect(raw as string).not.toContain('secret field');
    }
  });

  it('ignores TG_STATE from extension pages, tabs without ids and malformed states', async () => {
    await loadBackground();

    mock.events.onMessage.emit(stateMessage('s-ext', 'active'), {});
    mock.events.onMessage.emit(stateMessage('s-notab', 'active'), { tab: {} });
    mock.events.onMessage.emit({ type: 'TG_STATE' }, senderFor(7, 2));
    mock.events.onMessage.emit({ type: 'OTHER' }, senderFor(7, 2));
    await settle();

    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(mock.storageSession.set).not.toHaveBeenCalled();
  });

  it('clears the stored session for terminal phases only when the session id matches', async () => {
    await loadBackground();
    await startSession(7, 2, 's1', 'active');
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(true);

    // A terminal message from a different session must not clear the active one.
    mock.events.onMessage.emit(stateMessage('other-session', 'completed'), senderFor(7, 2));
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(true);

    // Matching terminal message clears it.
    mock.events.onMessage.emit(stateMessage('s1', 'completed'), senderFor(7, 2));
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);

    // In-memory state is gone too: a later tab switch must not abort.
    mock.events.onActivated.emit({ tabId: 9, windowId: 2 });
    await settle();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();
  });

  it.each(['completed', 'aborted', 'error'] as const)('clears on terminal phase %s', async (phase) => {
    await loadBackground();
    await startSession(7, 2, 's-term', 'paused');
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(true);

    mock.events.onMessage.emit(stateMessage('s-term', phase), senderFor(7, 2));
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
  });

  it('restores a persisted session and still enforces tab changes', async () => {
    await loadBackground({
      initialStorage: {
        [SESSION_STORAGE_KEY]: JSON.stringify({ tabId: 7, windowId: 2, sessionId: 'restored' }),
      },
    });

    mock.events.onActivated.emit({ tabId: 8, windowId: 2 });
    await settle();

    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(7, {
      type: 'TG_ABORT',
      reason: expect.any(String),
      external: true,
    });
    expect(lastAbortBroadcast()).toMatchObject({
      type: 'TG_EXTERNAL_ABORT',
      tabId: 7,
      sessionId: 'restored',
    });
  });

  it('keeps working from memory when storage.session is unavailable', async () => {
    await loadBackground({ storageUnavailable: true });
    await startSession(7, 2, 's-mem', 'active');

    mock.events.onActivated.emit({ tabId: 8, windowId: 2 });
    await settle();

    expect(mock.sendMessageToTab).toHaveBeenCalledWith(7, {
      type: 'TG_ABORT',
      reason: expect.any(String),
      external: true,
    });
    expect(lastAbortBroadcast()).toMatchObject({
      type: 'TG_EXTERNAL_ABORT',
      tabId: 7,
      sessionId: 's-mem',
    });

    // Registration is cleared so a second event does not abort again.
    mock.sendMessageToTab.mockClear();
    mock.sendRuntimeMessage.mockClear();
    mock.events.onActivated.emit({ tabId: 9, windowId: 2 });
    await settle();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();
  });
});

describe('background: tab and window safety', () => {
  it('does not abort when the same tab is re-activated, but aborts on a different tab', async () => {
    await loadBackground();
    await startSession(7, 2, 's1', 'active');

    mock.events.onActivated.emit({ tabId: 7, windowId: 2 });
    await settle();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(true);

    mock.events.onActivated.emit({ tabId: 8, windowId: 2 });
    await settle();

    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(mock.sendMessageToTab).toHaveBeenCalledTimes(1);
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(7, {
      type: 'TG_ABORT',
      reason: 'Active tab changed',
      external: true,
    });
    expect(lastAbortBroadcast()).toMatchObject({
      type: 'TG_EXTERNAL_ABORT',
      tabId: 7,
      sessionId: 's1',
      reason: 'Active tab changed',
    });

    // A duplicate event after the abort is a no-op.
    mock.sendMessageToTab.mockClear();
    mock.sendRuntimeMessage.mockClear();
    mock.events.onActivated.emit({ tabId: 9, windowId: 2 });
    await settle();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();
  });

  it('aborts when the active tab changes to another window', async () => {
    await loadBackground();
    await startSession(7, 2, 's1', 'active');

    mock.events.onActivated.emit({ tabId: 7, windowId: 3 });
    await settle();

    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(7, expect.objectContaining({ type: 'TG_ABORT', external: true }));
    expect(lastAbortBroadcast()).toMatchObject({ type: 'TG_EXTERNAL_ABORT', tabId: 7, sessionId: 's1' });
  });

  it('aborts on window focus loss and focus change, but not when the same window keeps focus', async () => {
    await loadBackground();
    await startSession(7, 2, 's-focus', 'active');

    mock.events.onFocusChanged.emit(2);
    await settle();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();

    mock.events.onFocusChanged.emit(-1 as number); // chrome.windows.WINDOW_ID_NONE
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(7, {
      type: 'TG_ABORT',
      reason: 'Window lost focus',
      external: true,
    });
    expect(lastAbortBroadcast()).toMatchObject({
      type: 'TG_EXTERNAL_ABORT',
      tabId: 7,
      sessionId: 's-focus',
      reason: 'Window lost focus',
    });

    // Start another session and switch to a different window.
    mock.sendMessageToTab.mockClear();
    mock.sendRuntimeMessage.mockClear();
    await startSession(7, 2, 's-focus-2', 'active');
    mock.events.onFocusChanged.emit(5);
    await settle();
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(7, {
      type: 'TG_ABORT',
      reason: 'Window focus changed',
      external: true,
    });
    expect(lastAbortBroadcast()).toMatchObject({ sessionId: 's-focus-2', reason: 'Window focus changed' });
  });

  it('clears and broadcasts when the locked tab is removed, ignoring other tabs', async () => {
    await loadBackground();
    await startSession(7, 2, 's-tab', 'active');

    mock.events.onRemoved.emit(8, {});
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(true);
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();

    mock.events.onRemoved.emit(7, { windowId: 2, isWindowClosing: false });
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(mock.sendRuntimeMessage).toHaveBeenCalledTimes(1);
    expect(mock.sendRuntimeMessage).toHaveBeenCalledWith({
      type: 'TG_EXTERNAL_ABORT',
      tabId: 7,
      sessionId: 's-tab',
      reason: 'Tab closed',
    });

    // No duplicate broadcast afterwards.
    mock.events.onFocusChanged.emit(-1);
    await settle();
    expect(mock.sendRuntimeMessage).toHaveBeenCalledTimes(1);
  });

  it('aborts when the locked tab starts loading a new page', async () => {
    await loadBackground();
    await startSession(7, 2, 's-nav', 'active');

    mock.events.onUpdated.emit(7, { status: 'complete' }, {});
    mock.events.onUpdated.emit(8, { status: 'loading' }, {});
    await settle();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(true);

    mock.events.onUpdated.emit(7, { status: 'loading' }, {});
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(7, {
      type: 'TG_ABORT',
      reason: 'Page navigated',
      external: true,
    });
    expect(lastAbortBroadcast()).toMatchObject({
      type: 'TG_EXTERNAL_ABORT',
      tabId: 7,
      sessionId: 's-nav',
      reason: 'Page navigated',
    });
  });

  it('still clears state and broadcasts when tab messaging or broadcast rejects', async () => {
    await loadBackground({ tabsSendMessageRejects: true, runtimeSendMessageRejects: true });
    await startSession(7, 2, 's-reject', 'active');

    mock.events.onActivated.emit({ tabId: 8, windowId: 2 });
    await settle();

    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(7, expect.objectContaining({ type: 'TG_ABORT' }));
    expect(mock.sendRuntimeMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'TG_EXTERNAL_ABORT' }));

    mock.sendMessageToTab.mockClear();
    mock.sendRuntimeMessage.mockClear();
    mock.events.onFocusChanged.emit(-1);
    await settle();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();
  });

  it('does nothing when no session is registered', async () => {
    await loadBackground();
    mock.events.onActivated.emit({ tabId: 8, windowId: 2 });
    mock.events.onFocusChanged.emit(-1);
    mock.events.onRemoved.emit(7, {});
    mock.events.onUpdated.emit(7, { status: 'loading' }, {});
    await settle();

    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();
  });

  it('serializes concurrent tab events so only one abort happens', async () => {
    await loadBackground();
    await startSession(7, 2, 's-race', 'active');

    mock.events.onActivated.emit({ tabId: 8, windowId: 2 });
    mock.events.onFocusChanged.emit(-1);
    mock.events.onRemoved.emit(7, {});
    await settle();

    const abortCalls = mock.sendMessageToTab.mock.calls.filter(
      ([, message]) => (message as { type?: string }).type === 'TG_ABORT',
    );
    expect(abortCalls).toHaveLength(1);
    const broadcasts = mock.sendRuntimeMessage.mock.calls.filter(
      ([message]) => (message as { type?: string }).type === 'TG_EXTERNAL_ABORT',
    );
    expect(broadcasts).toHaveLength(1);
  });
});

describe('background: keyboard commands', () => {
  it('routes toggle-pause to the active tab', async () => {
    await loadBackground();
    mock.events.onCommand.emit('toggle-pause', { id: 42 });
    await settle();

    expect(mock.queryTabs).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(42, { type: 'TG_TOGGLE_PAUSE' });
  });

  it('routes abort-session to the active tab with the emergency reason', async () => {
    await loadBackground();
    mock.events.onCommand.emit('abort-session', { id: 42 });
    await settle();

    expect(mock.queryTabs).toHaveBeenCalledWith({ active: true, currentWindow: true });
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(42, {
      type: 'TG_ABORT',
      reason: 'Emergency shortcut',
    });
  });

  it('routes commands to the registered session tab even when another tab is active', async () => {
    await loadBackground();
    await startSession(7, 2, 's-keys', 'active');
    mock.sendMessageToTab.mockClear();
    mock.queryTabs.mockClear();

    mock.events.onCommand.emit('toggle-pause', { id: 42 });
    await settle();
    expect(mock.queryTabs).not.toHaveBeenCalled();
    expect(mock.sendMessageToTab).toHaveBeenLastCalledWith(7, { type: 'TG_TOGGLE_PAUSE' });

    mock.events.onCommand.emit('abort-session', { id: 42 });
    await settle();
    expect(mock.queryTabs).not.toHaveBeenCalled();
    expect(mock.sendMessageToTab).toHaveBeenLastCalledWith(7, {
      type: 'TG_ABORT',
      reason: 'Emergency shortcut',
    });
  });

  it('ignores unknown commands', async () => {
    await loadBackground();
    mock.events.onCommand.emit('something-else', { id: 42 });
    await settle();
    expect(mock.queryTabs).not.toHaveBeenCalled();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
  });

  it('does not throw when there is no receiver or query rejects', async () => {
    await loadBackground({ tabsSendMessageRejects: true });
    mock.events.onCommand.emit('toggle-pause', { id: 42 });
    await settle();
    expect(mock.sendMessageToTab).toHaveBeenCalled();

    mock = await loadBackground({ tabsQueryRejects: true });
    mock.events.onCommand.emit('abort-session', { id: 42 });
    await settle();
    expect(mock.queryTabs).toHaveBeenCalled();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
  });
});
