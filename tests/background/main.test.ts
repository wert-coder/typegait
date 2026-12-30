import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SESSION_STORAGE_KEY } from '../../src/shared/messages';
import {
  TICKER_ARM,
  TICKER_CLEAR,
  TICKER_PORT_NAME,
  TICKER_TICK,
} from '../../src/shared/ticker';

type Listener = (...args: unknown[]) => unknown;

interface MockEvent {
  addListener: ReturnType<typeof vi.fn>;
  removeListener: ReturnType<typeof vi.fn>;
  hasListener: ReturnType<typeof vi.fn>;
  emit: (...args: unknown[]) => void;
  invoke: (...args: unknown[]) => unknown[];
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
    invoke: (...args: unknown[]) => [...listeners].map((listener) => listener(...args)),
    listenerCount: () => listeners.length,
  };
}

interface MockTab {
  id: number;
  windowId: number;
  url?: string;
  title?: string;
}

interface MockOptions {
  initialStorage?: Record<string, unknown>;
  sidePanelOptionsRejects?: boolean;
  sidePanelBehaviorRejects?: boolean;
  noSetOptions?: boolean;
  storageUnavailable?: boolean;
  tabsQueryRejects?: boolean;
  tabsGetRejects?: boolean;
  tabsSendMessageRejects?: boolean;
  runtimeSendMessageRejects?: boolean;
  tabs?: MockTab[];
}

const DEFAULT_TABS: MockTab[] = [
  { id: 42, windowId: 10, url: 'https://example.test/page', title: 'Example' },
];

function createMockChrome(options: MockOptions = {}) {
  const store = new Map<string, unknown>(Object.entries(options.initialStorage ?? {}));
  let tabs: MockTab[] = (options.tabs ?? DEFAULT_TABS).map((tab) => ({ ...tab }));
  let activeTabId: number | null = tabs[0]?.id ?? null;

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
    onConnect: createEvent(),
    onInstalled: createEvent(),
    onStartup: createEvent(),
    onCommand: createEvent(),
    onActivated: createEvent(),
    onRemoved: createEvent(),
    onUpdated: createEvent(),
    onFocusChanged: createEvent(),
  };

  const setPanelBehavior = vi.fn(async (_behavior: unknown) => {
    if (options.sidePanelBehaviorRejects) throw new Error('side panel behavior rejected');
  });
  const setOptions = vi.fn(async (_options: unknown) => {
    if (options.sidePanelOptionsRejects) throw new Error('side panel options rejected');
  });

  const queryTabs = vi.fn(async (query: Record<string, unknown> = {}) => {
    if (options.tabsQueryRejects) throw new Error('no active window');
    if (query.active === true) {
      const active = tabs.find((tab) => tab.id === activeTabId);
      if (active) return [{ ...active }];
      return activeTabId === null
        ? []
        : [{ id: activeTabId, windowId: 2, url: 'https://example.test/page' }];
    }
    return tabs.map((tab) => ({ ...tab }));
  });

  const getTab = vi.fn(async (tabId: number) => {
    if (options.tabsGetRejects) throw new Error('no tab');
    const tab = tabs.find((candidate) => candidate.id === tabId);
    if (!tab) throw new Error(`No tab with id ${tabId}`);
    return { ...tab };
  });

  const sendMessageToTab = vi.fn(async (_tabId: number, _message: unknown) => {
    if (options.tabsSendMessageRejects) throw new Error('no receiving end');
    return undefined;
  });

  const sendRuntimeMessage = vi.fn(async (_message: unknown) => {
    if (options.runtimeSendMessageRejects) throw new Error('no extension page listening');
    return undefined;
  });

  const sidePanel: Record<string, unknown> = { setPanelBehavior };
  if (!options.noSetOptions) sidePanel.setOptions = setOptions;

  const chromeMock = {
    sidePanel,
    storage: { session: storageSession },
    runtime: {
      onMessage: events.onMessage,
      onConnect: events.onConnect,
      onInstalled: events.onInstalled,
      onStartup: events.onStartup,
      sendMessage: sendRuntimeMessage,
    },
    tabs: {
      query: queryTabs,
      get: getTab,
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
    setOptions,
    storageSession,
    queryTabs,
    getTab,
    sendMessageToTab,
    sendRuntimeMessage,
    setTabs(next: MockTab[]) {
      tabs = next.map((tab) => ({ ...tab }));
      if (!tabs.some((tab) => tab.id === activeTabId)) {
        activeTabId = tabs[0]?.id ?? null;
      }
    },
    addTab(tab: MockTab) {
      tabs.push({ ...tab });
    },
    setActiveTab(tabId: number | null) {
      activeTabId = tabId;
    },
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

function abortBroadcasts() {
  return mock.sendRuntimeMessage.mock.calls
    .map(([message]) => message as Record<string, unknown>)
    .filter((message) => message.type === 'TG_EXTERNAL_ABORT');
}

function abortCallsToTab() {
  return mock.sendMessageToTab.mock.calls.filter(
    ([, message]) => (message as { type?: string }).type === 'TG_ABORT',
  );
}

async function getBackgroundState(tabId?: number, sender: unknown = {}): Promise<Record<string, unknown>> {
  let response: unknown;
  const message: Record<string, unknown> = { type: 'TG_GET_STATE' };
  if (tabId !== undefined) message.tabId = tabId;
  const results = mock.events.onMessage.invoke(message, sender, (value: unknown) => {
    response = value;
  });
  expect(results.some((result) => result === true)).toBe(true);
  await settle();
  return response as Record<string, unknown>;
}

function storedRecords(): unknown {
  const raw = mock.store.get(SESSION_STORAGE_KEY);
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('background: side panel behavior', () => {
  it('opens the side panel from the toolbar action on load, install, and startup', async () => {
    await loadBackground();
    expect(mock.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
    mock.setPanelBehavior.mockClear();
    mock.events.onInstalled.emit({ reason: 'install' });
    mock.events.onStartup.emit();
    await settle();
    expect(mock.setPanelBehavior).toHaveBeenCalledTimes(2);
    expect(mock.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
  });

  it('swallows side panel behavior rejections without throwing', async () => {
    await loadBackground({ sidePanelBehaviorRejects: true });
    mock.events.onInstalled.emit({ reason: 'update' });
    mock.events.onStartup.emit();
    await settle();
    expect(mock.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
  });

  it('configures a per-tab side panel path for http(s) tabs only', async () => {
    await loadBackground({
      tabs: [
        { id: 42, windowId: 10, url: 'https://example.test/page' },
        { id: 7, windowId: 2, url: 'http://example.test/other' },
        { id: 8, windowId: 2, url: 'chrome://extensions' },
        { id: 9, windowId: 2, url: 'https://example.test/third' },
      ],
    });
    mock.setOptions.mockClear();

    mock.events.onInstalled.emit({ reason: 'update' });
    await settle();

    expect(mock.setOptions).toHaveBeenCalledWith({
      tabId: 42,
      path: 'sidepanel.html?tabId=42',
      enabled: true,
    });
    expect(mock.setOptions).toHaveBeenCalledWith({
      tabId: 7,
      path: 'sidepanel.html?tabId=7',
      enabled: true,
    });
    expect(mock.setOptions).toHaveBeenCalledWith({
      tabId: 9,
      path: 'sidepanel.html?tabId=9',
      enabled: true,
    });
    expect(mock.setOptions).not.toHaveBeenCalledWith(expect.objectContaining({ tabId: 8 }));
  });

  it('configures the side panel on tab activation and updates without throwing on rejections', async () => {
    await loadBackground({
      sidePanelOptionsRejects: true,
      tabs: [
        { id: 42, windowId: 10, url: 'https://example.test/page' },
        { id: 7, windowId: 2, url: 'https://example.test/next' },
        { id: 8, windowId: 2, url: 'chrome://settings' },
      ],
    });
    mock.setOptions.mockClear();

    mock.events.onActivated.emit({ tabId: 7, windowId: 2 });
    await settle();
    expect(mock.setOptions).toHaveBeenCalledWith({
      tabId: 7,
      path: 'sidepanel.html?tabId=7',
      enabled: true,
    });

    mock.setOptions.mockClear();
    mock.events.onActivated.emit({ tabId: 8, windowId: 2 });
    await settle();
    expect(mock.setOptions).not.toHaveBeenCalled();

    mock.events.onUpdated.emit(7, { status: 'complete' }, { id: 7, url: 'https://example.test/next' });
    await settle();
    expect(mock.setOptions).toHaveBeenCalledWith({
      tabId: 7,
      path: 'sidepanel.html?tabId=7',
      enabled: true,
    });

    // Unknown or closed tabs are ignored silently.
    mock.setOptions.mockClear();
    mock.events.onActivated.emit({ tabId: 999, windowId: 2 });
    await settle();
    expect(mock.setOptions).not.toHaveBeenCalled();
  });

  it('works when sidePanel.setOptions is unavailable', async () => {
    await loadBackground({
      noSetOptions: true,
      tabs: [{ id: 7, windowId: 2, url: 'https://example.test/page' }],
    });
    mock.events.onInstalled.emit({ reason: 'update' });
    mock.events.onActivated.emit({ tabId: 7, windowId: 2 });
    mock.events.onUpdated.emit(7, { status: 'complete' }, { id: 7, url: 'https://example.test/page' });
    await settle();
  });
});

function createTickerPort(name = TICKER_PORT_NAME) {
  const onMessage = createEvent();
  const onDisconnect = createEvent();
  const postMessage = vi.fn();
  const port = {
    name,
    postMessage,
    onMessage: { addListener: onMessage.addListener },
    onDisconnect: { addListener: onDisconnect.addListener },
  };
  return { port, onMessage, onDisconnect, postMessage };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('background: worker-backed ticker port', () => {
  it('posts a tick when an armed deadline arrives', async () => {
    await loadBackground();
    const { port, onMessage, postMessage } = createTickerPort();
    mock.events.onConnect.emit(port);

    onMessage.emit({ type: TICKER_ARM, id: 7, dueAt: Date.now() + 15 });
    expect(postMessage).not.toHaveBeenCalled();
    await wait(60);
    expect(postMessage).toHaveBeenCalledWith({ type: TICKER_TICK, id: 7 });
    expect(postMessage).toHaveBeenCalledTimes(1);
    await wait(40);
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('cancels a timer on TICKER_CLEAR, re-arm, or disconnect', async () => {
    await loadBackground();
    const { port, onMessage, onDisconnect, postMessage } = createTickerPort();
    mock.events.onConnect.emit(port);

    onMessage.emit({ type: TICKER_ARM, id: 1, dueAt: Date.now() + 25 });
    onMessage.emit({ type: TICKER_CLEAR, id: 1 });
    await wait(50);
    expect(postMessage).not.toHaveBeenCalled();

    // Re-arming the same id replaces the old deadline.
    onMessage.emit({ type: TICKER_ARM, id: 2, dueAt: Date.now() + 25 });
    onMessage.emit({ type: TICKER_ARM, id: 2, dueAt: Date.now() + 200 });
    await wait(60);
    expect(postMessage).not.toHaveBeenCalled();
    onMessage.emit({ type: TICKER_CLEAR, id: 2 });
    await wait(170);
    expect(postMessage).not.toHaveBeenCalled();

    // Disconnect clears every pending timer.
    onMessage.emit({ type: TICKER_ARM, id: 3, dueAt: Date.now() + 20 });
    onDisconnect.emit();
    await wait(50);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('ignores other port names and malformed messages', async () => {
    await loadBackground();
    const other = createTickerPort('unrelated-port');
    mock.events.onConnect.emit(other.port);
    other.onMessage.emit({ type: TICKER_ARM, id: 1, dueAt: Date.now() + 5 });
    await wait(30);
    expect(other.postMessage).not.toHaveBeenCalled();

    const { port, onMessage, postMessage } = createTickerPort();
    mock.events.onConnect.emit(port);
    onMessage.emit(null);
    onMessage.emit({ type: TICKER_ARM, id: 'x', dueAt: Date.now() + 5 });
    onMessage.emit({ type: TICKER_ARM, id: 1, dueAt: 'soon' });
    onMessage.emit({ type: TICKER_ARM, id: Number.NaN, dueAt: Date.now() + 5 });
    onMessage.emit({ type: TICKER_CLEAR, id: 'nope' });
    onMessage.emit({ type: 'OTHER' });
    await wait(30);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('survives a port whose postMessage throws after disconnect', async () => {
    await loadBackground();
    const { port, onMessage, postMessage } = createTickerPort();
    postMessage.mockImplementation(() => {
      throw new Error('port closed');
    });
    mock.events.onConnect.emit(port);
    onMessage.emit({ type: TICKER_ARM, id: 1, dueAt: Date.now() + 5 });
    await wait(30);
    expect(postMessage).toHaveBeenCalledWith({ type: TICKER_TICK, id: 1 });
  });
});

describe('background: multi-session persistence', () => {
  it('persists only ids as a JSON array for concurrent tabs and windows', async () => {
    await loadBackground();

    await startSession(7, 2, 's-a', 'countdown');
    await startSession(9, 3, 's-b', 'paused');

    const raw = mock.store.get(SESSION_STORAGE_KEY);
    expect(typeof raw).toBe('string');
    const parsed = JSON.parse(raw as string) as Array<Record<string, unknown>>;
    expect(parsed).toEqual([
      { tabId: 7, windowId: 2, sessionId: 's-a' },
      { tabId: 9, windowId: 3, sessionId: 's-b' },
    ]);
    for (const entry of parsed) {
      expect(Object.keys(entry)).toEqual(['tabId', 'windowId', 'sessionId']);
    }
    expect(raw as string).not.toContain('secret field');

    // Re-reporting the same live session does not duplicate or rewrite it.
    const setCalls = mock.storageSession.set.mock.calls.length;
    await startSession(9, 3, 's-b', 'active');
    expect(mock.storageSession.set.mock.calls.length).toBe(setCalls);
    expect(storedRecords()).toHaveLength(2);

    // A state with page data never reaches storage.
    mock.events.onMessage.emit(
      stateMessage('s-a', 'active', { targetLabel: 'secret field', message: 'secret' }),
      senderFor(7, 2),
    );
    await settle();
    expect(mock.store.get(SESSION_STORAGE_KEY) as string).not.toContain('secret');
  });

  it('tracks the picking phase as a live session so navigation can abort it', async () => {
    await loadBackground();
    await startSession(7, 2, 's-pick', 'picking');
    expect(storedRecords()).toEqual([{ tabId: 7, windowId: 2, sessionId: 's-pick' }]);

    // Navigating the owning tab broadcasts an external abort for the picker.
    mock.events.onUpdated.emit(7, { status: 'loading' }, { id: 7, windowId: 2, url: 'https://example.test/next' });
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(abortBroadcasts()).toEqual([
      expect.objectContaining({ type: 'TG_EXTERNAL_ABORT', tabId: 7, sessionId: 's-pick' }),
    ]);
  });

  it('clears only the matching session on terminal phases and removes storage when empty', async () => {
    await loadBackground();
    await startSession(7, 2, 's1', 'active');
    await startSession(9, 2, 's2', 'paused');
    expect(storedRecords()).toHaveLength(2);

    // A terminal message from an unknown session id must not clear either tab.
    mock.events.onMessage.emit(stateMessage('other-session', 'completed'), senderFor(7, 2));
    await settle();
    expect(storedRecords()).toHaveLength(2);

    mock.events.onMessage.emit(stateMessage('s1', 'completed'), senderFor(7, 2));
    await settle();
    expect(storedRecords()).toEqual([{ tabId: 9, windowId: 2, sessionId: 's2' }]);

    mock.events.onMessage.emit(stateMessage('s2', 'error'), senderFor(9, 2));
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
  });

  it.each(['completed', 'aborted', 'error'] as const)('clears a session on terminal phase %s', async (phase) => {
    await loadBackground();
    await startSession(7, 2, 's-term', 'paused');
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(true);

    mock.events.onMessage.emit(stateMessage('s-term', phase), senderFor(7, 2));
    await settle();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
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
    expect(await getBackgroundState(7)).toEqual({ ok: true, session: null, state: null });
  });

  it('restores a persisted array of sessions and a legacy single-record payload', async () => {
    await loadBackground({
      initialStorage: {
        [SESSION_STORAGE_KEY]: JSON.stringify([
          { tabId: 7, windowId: 2, sessionId: 'arr-7' },
          { tabId: 9, windowId: 3, sessionId: 'arr-9' },
        ]),
      },
    });
    expect(await getBackgroundState(7)).toMatchObject({
      ok: true,
      session: { tabId: 7, windowId: 2, sessionId: 'arr-7' },
      state: null,
    });

    mock.events.onRemoved.emit(7, {});
    await settle();
    expect(lastAbortBroadcast()).toMatchObject({
      type: 'TG_EXTERNAL_ABORT',
      tabId: 7,
      sessionId: 'arr-7',
      reason: 'Tab closed',
    });
    expect(storedRecords()).toEqual([{ tabId: 9, windowId: 3, sessionId: 'arr-9' }]);

    await loadBackground({
      initialStorage: {
        [SESSION_STORAGE_KEY]: JSON.stringify({ tabId: 7, windowId: 2, sessionId: 'restored' }),
      },
    });
    expect(await getBackgroundState(7)).toMatchObject({
      ok: true,
      session: { tabId: 7, windowId: 2, sessionId: 'restored' },
    });
    mock.events.onRemoved.emit(7, {});
    await settle();
    expect(lastAbortBroadcast()).toMatchObject({ sessionId: 'restored', tabId: 7 });
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
  });

  it('ignores malformed stored payloads safely', async () => {
    await loadBackground({ initialStorage: { [SESSION_STORAGE_KEY]: '{not json' } });
    expect(await getBackgroundState(7)).toEqual({ ok: true, session: null, state: null });
    mock.events.onRemoved.emit(7, {});
    await settle();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();

    await loadBackground({
      initialStorage: {
        [SESSION_STORAGE_KEY]: JSON.stringify([
          { tabId: 7, windowId: 2, sessionId: '' },
          { tabId: 'x', windowId: 2, sessionId: 'bad' },
          { tabId: 9, windowId: 2, sessionId: 'good' },
          { tabId: 9, windowId: 3, sessionId: 'duplicate-tab' },
        ]),
      },
    });
    expect(await getBackgroundState(9)).toMatchObject({
      session: { tabId: 9, windowId: 2, sessionId: 'good' },
    });
    expect(await getBackgroundState(7)).toMatchObject({ session: null });
  });

  it('keeps working from memory when storage.session is unavailable', async () => {
    await loadBackground({ storageUnavailable: true });
    await startSession(7, 2, 's-mem', 'active');

    expect(await getBackgroundState(7)).toMatchObject({
      ok: true,
      session: { tabId: 7, windowId: 2, sessionId: 's-mem' },
      state: { sessionId: 's-mem', phase: 'active' },
    });

    mock.events.onRemoved.emit(7, {});
    await settle();
    expect(lastAbortBroadcast()).toMatchObject({
      type: 'TG_EXTERNAL_ABORT',
      tabId: 7,
      sessionId: 's-mem',
    });

    // Registration is cleared so a second event does not abort again.
    mock.sendMessageToTab.mockClear();
    mock.sendRuntimeMessage.mockClear();
    mock.events.onRemoved.emit(7, {});
    await settle();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();
  });
});

describe('background: tab isolation and safety', () => {
  it('never aborts on tab activation or window focus changes', async () => {
    await loadBackground();
    await startSession(7, 2, 's1', 'active');
    mock.sendMessageToTab.mockClear();
    mock.sendRuntimeMessage.mockClear();

    mock.events.onActivated.emit({ tabId: 9, windowId: 2 });
    mock.events.onActivated.emit({ tabId: 7, windowId: 3 });
    mock.events.onFocusChanged.emit(-1);
    mock.events.onFocusChanged.emit(5);
    mock.events.onFocusChanged.emit(2);
    await settle();

    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();
    expect(storedRecords()).toEqual([{ tabId: 7, windowId: 2, sessionId: 's1' }]);
    expect(await getBackgroundState(7)).toMatchObject({
      session: { tabId: 7, windowId: 2, sessionId: 's1' },
      state: { sessionId: 's1', phase: 'active' },
    });
  });

  it('closing one tab aborts only its session and leaves other tabs running', async () => {
    await loadBackground();
    await startSession(7, 2, 's7', 'active');
    await startSession(9, 2, 's9', 'active');

    mock.events.onRemoved.emit(8, {});
    await settle();
    expect(mock.sendRuntimeMessage).not.toHaveBeenCalled();

    mock.events.onRemoved.emit(7, { windowId: 2, isWindowClosing: false });
    await settle();
    expect(mock.sendRuntimeMessage).toHaveBeenCalledTimes(1);
    expect(lastAbortBroadcast()).toMatchObject({
      type: 'TG_EXTERNAL_ABORT',
      tabId: 7,
      sessionId: 's7',
      reason: 'Tab closed',
    });
    expect(storedRecords()).toEqual([{ tabId: 9, windowId: 2, sessionId: 's9' }]);

    mock.events.onRemoved.emit(9, {});
    await settle();
    expect(abortBroadcasts()).toHaveLength(2);
    expect(abortBroadcasts()[1]).toMatchObject({ tabId: 9, sessionId: 's9', reason: 'Tab closed' });
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
  });

  it('navigating one tab aborts only its session and caches the terminal state', async () => {
    await loadBackground();
    await startSession(7, 2, 's-nav', 'active');
    await startSession(9, 2, 's-other', 'active');

    mock.events.onUpdated.emit(9, { status: 'complete' }, {});
    mock.events.onUpdated.emit(8, { status: 'loading' }, {});
    await settle();
    expect(mock.sendMessageToTab).not.toHaveBeenCalled();
    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(true);

    mock.events.onUpdated.emit(7, { status: 'loading' }, {});
    await settle();
    expect(storedRecords()).toEqual([{ tabId: 9, windowId: 2, sessionId: 's-other' }]);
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

    expect(await getBackgroundState(7)).toMatchObject({
      ok: true,
      session: null,
      state: {
        sessionId: 's-nav',
        phase: 'aborted',
        reasonCode: 'navigation',
      },
    });
    expect(await getBackgroundState(9)).toMatchObject({
      session: { tabId: 9, windowId: 2, sessionId: 's-other' },
      state: { sessionId: 's-other', phase: 'active' },
    });
  });

  it('still clears state and broadcasts when tab messaging or broadcast rejects', async () => {
    await loadBackground({ tabsSendMessageRejects: true, runtimeSendMessageRejects: true });
    await startSession(7, 2, 's-reject', 'active');

    mock.events.onUpdated.emit(7, { status: 'loading' }, {});
    await settle();

    expect(mock.store.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(7, expect.objectContaining({ type: 'TG_ABORT' }));
    expect(mock.sendRuntimeMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'TG_EXTERNAL_ABORT' }));

    mock.sendMessageToTab.mockClear();
    mock.sendRuntimeMessage.mockClear();
    mock.events.onUpdated.emit(7, { status: 'loading' }, {});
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

  it('serializes concurrent navigation and close events so only one abort happens', async () => {
    await loadBackground();
    await startSession(7, 2, 's-race', 'active');

    mock.events.onUpdated.emit(7, { status: 'loading' }, {});
    mock.events.onRemoved.emit(7, {});
    mock.events.onUpdated.emit(7, { status: 'loading' }, {});
    await settle();

    expect(abortCallsToTab()).toHaveLength(1);
    expect(abortBroadcasts()).toHaveLength(1);
  });
});

describe('background: TG_GET_STATE queries', () => {
  it('returns the live session and latest state, and nulls for unknown tabs', async () => {
    await loadBackground();
    expect(await getBackgroundState(7)).toEqual({ ok: true, session: null, state: null });
    expect(await getBackgroundState()).toEqual({ ok: true, session: null, state: null });

    await startSession(7, 2, 's-live', 'active');
    const live = await getBackgroundState(7);
    expect(live).toMatchObject({
      ok: true,
      session: { tabId: 7, windowId: 2, sessionId: 's-live' },
      state: { sessionId: 's-live', phase: 'active', planOpCount: 12 },
    });
    expect(await getBackgroundState(9)).toEqual({ ok: true, session: null, state: null });
  });

  it('uses the sender tab when the request omits tabId', async () => {
    await loadBackground();
    await startSession(7, 2, 's-sender', 'paused');
    const result = await getBackgroundState(undefined, { tab: { id: 7, windowId: 2 } });
    expect(result).toMatchObject({
      ok: true,
      session: { tabId: 7, windowId: 2, sessionId: 's-sender' },
      state: { sessionId: 's-sender', phase: 'paused' },
    });
  });

  it('reports cached terminal state after completion or abort with no live session', async () => {
    await loadBackground();
    await startSession(7, 2, 's-done', 'active');
    mock.events.onMessage.emit(stateMessage('s-done', 'completed'), senderFor(7, 2));
    await settle();

    expect(await getBackgroundState(7)).toMatchObject({
      ok: true,
      session: null,
      state: { sessionId: 's-done', phase: 'completed' },
    });
  });

  it('ignores invalid tab ids safely', async () => {
    await loadBackground();
    await startSession(7, 2, 's-invalid', 'active');
    expect(await getBackgroundState(Number.NaN)).toEqual({ ok: true, session: null, state: null });
    expect(await getBackgroundState(-3)).toEqual({ ok: true, session: null, state: null });
  });
});

describe('background: keyboard commands', () => {
  it('routes toggle-pause to the active tab when idle', async () => {
    await loadBackground();
    mock.events.onCommand.emit('toggle-pause', { id: 42 });
    await settle();

    expect(mock.queryTabs).toHaveBeenCalledWith({ active: true, lastFocusedWindow: true });
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(42, { type: 'TG_TOGGLE_PAUSE' });
  });

  it('routes abort-session to the active tab with the emergency reason', async () => {
    await loadBackground();
    mock.events.onCommand.emit('abort-session', { id: 42 });
    await settle();

    expect(mock.queryTabs).toHaveBeenCalledWith({ active: true, lastFocusedWindow: true });
    expect(mock.sendMessageToTab).toHaveBeenCalledWith(42, {
      type: 'TG_ABORT',
      reason: 'Emergency shortcut',
    });
  });

  it('routes commands to the sole live session tab even when another tab is active', async () => {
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

  it('routes to the active tab when several sessions are live', async () => {
    await loadBackground();
    await startSession(7, 2, 's-7', 'active');
    await startSession(9, 2, 's-9', 'active');
    mock.sendMessageToTab.mockClear();
    mock.queryTabs.mockClear();

    mock.setActiveTab(9);
    mock.events.onCommand.emit('toggle-pause', { id: 9 });
    await settle();
    expect(mock.queryTabs).toHaveBeenCalledWith({ active: true, lastFocusedWindow: true });
    expect(mock.sendMessageToTab).toHaveBeenLastCalledWith(9, { type: 'TG_TOGGLE_PAUSE' });

    // An active tab with no session still receives the command; its idle
    // content script ignores it without affecting other live sessions.
    mock.setActiveTab(42);
    mock.sendMessageToTab.mockClear();
    mock.events.onCommand.emit('toggle-pause', { id: 42 });
    await settle();
    expect(mock.sendMessageToTab).toHaveBeenLastCalledWith(42, { type: 'TG_TOGGLE_PAUSE' });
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
