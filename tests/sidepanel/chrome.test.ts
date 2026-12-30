import { describe, expect, it } from 'vitest';
import { readStateMessage } from '../../src/sidepanel/lib/chrome';

function rawState(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'TG_STATE',
    state: {
      sessionId: 'session-1',
      phase: 'aborted',
      planOpCount: 4,
      currentOpIndex: 1,
      speedFactor: 1,
      elapsedMs: 120,
      updatedAt: 99,
      ...extra,
    },
  };
}

describe('readStateMessage', () => {
  it('keeps a positive stateSeq and resumable flag from content state', () => {
    const parsed = readStateMessage(rawState({ stateSeq: 7, resumable: true, keyboardLocked: true }));
    expect(parsed).not.toBeNull();
    expect(parsed!.stateSeq).toBe(7);
    expect(parsed!.resumable).toBe(true);
    expect(parsed!.keyboardLocked).toBe(true);
  });

  it('drops invalid stateSeq values and omits absent ones', () => {
    for (const bad of [0, -3, Number.NaN, Number.POSITIVE_INFINITY, '7', null, undefined]) {
      const parsed = readStateMessage(rawState({ stateSeq: bad }));
      expect(parsed, String(bad)).not.toBeNull();
      expect(parsed!.stateSeq, String(bad)).toBeUndefined();
    }
    const parsed = readStateMessage(rawState({ stateSeq: 3.9 }));
    expect(parsed!.stateSeq).toBe(3);
  });

  it('rejects malformed messages', () => {
    expect(readStateMessage(null)).toBeNull();
    expect(readStateMessage({ type: 'TG_STATE' })).toBeNull();
    expect(readStateMessage(rawState({ sessionId: '' }))).toBeNull();
    expect(readStateMessage(rawState({ phase: 'unknown-phase' }))).toBeNull();
  });
});

import { afterEach, vi } from 'vitest';
import {
  getHttpTab,
  isBusyPhase,
  isLivePhase,
  parseSessionState,
  queryBackgroundState,
  queryTabState,
  readPanelTabId,
  readPickCancelled,
  resolveStartTab,
} from '../../src/sidepanel/lib/chrome';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('readPanelTabId', () => {
  it('reads a non-negative integer tabId from the panel query string', () => {
    expect(readPanelTabId('?tabId=42')).toBe(42);
    expect(readPanelTabId('tabId=7&other=1')).toBe(7);
    expect(readPanelTabId('?tabId=0')).toBe(0);
  });

  it('rejects missing, malformed, negative, fractional or unsafe ids', () => {
    for (const search of ['', '?', '?other=1', '?tabId=', '?tabId=abc', '?tabId=-1', '?tabId=1.5', '?tabId=1e3', '?tabId=99999999999999999999']) {
      expect(readPanelTabId(search), search).toBeNull();
    }
  });

  it('falls back to location.search when no argument is passed', () => {
    vi.stubGlobal('location', { search: '?tabId=15' });
    expect(readPanelTabId()).toBe(15);
    vi.stubGlobal('location', undefined);
    expect(readPanelTabId()).toBeNull();
  });
});

function stubTabs(overrides: {
  query?: (query: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
  get?: (tabId: number) => Promise<Record<string, unknown>>;
  sendMessage?: (tabId: number, message: unknown) => Promise<unknown>;
}) {
  const chromeMock = {
    tabs: {
      query: vi.fn(overrides.query ?? (async () => [])),
      get: vi.fn(overrides.get ?? (async () => { throw new Error('missing'); })),
      sendMessage: vi.fn(overrides.sendMessage ?? (async () => undefined)),
    },
    runtime: {
      sendMessage: vi.fn(async (): Promise<unknown> => undefined),
    },
  };
  vi.stubGlobal('chrome', chromeMock);
  return chromeMock;
}

describe('getHttpTab and resolveStartTab', () => {
  it('returns the panel tab only when it is a usable http(s) page', async () => {
    stubTabs({
      get: async (tabId) =>
        tabId === 12
          ? { id: 12, url: 'https://example.test/doc', title: 'Doc' }
          : { id: tabId, url: 'chrome://extensions', title: 'Extensions' },
      query: async () => [],
    });
    await expect(getHttpTab(12)).resolves.toEqual({ id: 12, url: 'https://example.test/doc', title: 'Doc' });
    await expect(getHttpTab(13)).resolves.toBeNull();
    await expect(getHttpTab(99)).resolves.toBeNull();
  });

  it('prefers the valid panel tab over the active tab', async () => {
    stubTabs({
      get: async (tabId) => ({ id: tabId, url: 'http://example.test/panel-target' }),
      query: async () => [{ id: 99, url: 'https://example.test/active' }],
    });
    await expect(resolveStartTab(12)).resolves.toMatchObject({ id: 12, url: 'http://example.test/panel-target' });
  });

  it('falls back to the active http(s) tab when the panel tab is stale or missing', async () => {
    stubTabs({
      get: async (tabId) => ({ id: tabId, url: 'chrome://newtab' }),
      query: async () => [{ id: 99, url: 'https://example.test/active' }],
    });
    await expect(resolveStartTab(12)).resolves.toMatchObject({ id: 99 });

    stubTabs({
      query: async () => [{ id: 99, url: 'https://example.test/active' }],
    });
    await expect(resolveStartTab(null)).resolves.toMatchObject({ id: 99 });
  });

  it('returns null when no http(s) tab exists', async () => {
    stubTabs({ query: async () => [{ id: 1, url: 'chrome://settings' }] });
    await expect(resolveStartTab(null)).resolves.toBeNull();
  });
});

describe('parseSessionState', () => {
  it('normalizes a valid state object and drops unknown fields', () => {
    const parsed = parseSessionState({
      sessionId: 's-1',
      phase: 'paused',
      planOpCount: 20,
      currentOpIndex: 4,
      speedFactor: 2,
      elapsedMs: 1000,
      updatedAt: 55,
      targetLabel: 'input[type=text]',
      message: '  Paused  ',
      stateSeq: 3.9,
      resumable: true,
      extra: 'ignored',
    });
    expect(parsed).toMatchObject({
      sessionId: 's-1',
      phase: 'paused',
      planOpCount: 20,
      currentOpIndex: 4,
      speedFactor: 2,
      elapsedMs: 1000,
      updatedAt: 55,
      targetLabel: 'input[type=text]',
      message: '  Paused  ',
      stateSeq: 3,
      resumable: true,
    });
    expect(parsed).not.toHaveProperty('extra');
  });

  it('rejects malformed session states', () => {
    expect(parseSessionState(null)).toBeNull();
    expect(parseSessionState({ phase: 'active' })).toBeNull();
    expect(parseSessionState({ sessionId: '', phase: 'active' })).toBeNull();
    expect(parseSessionState({ sessionId: 's', phase: 'bogus' })).toBeNull();
  });
});

describe('queryTabState', () => {
  it('returns the parsed state when the content script answers', async () => {
    const chromeMock = stubTabs({
      sendMessage: async () => ({
        ok: true,
        state: { sessionId: 's-1', phase: 'active', planOpCount: 5, currentOpIndex: 2, speedFactor: 1, elapsedMs: 0, updatedAt: 1 },
      }),
    });
    const result = await queryTabState(12);
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(12, { type: 'TG_GET_STATE' });
    expect(result.responded).toBe(true);
    expect(result.state).toMatchObject({ sessionId: 's-1', phase: 'active' });
  });

  it('reports responded with a null state on an idle content script', async () => {
    stubTabs({ sendMessage: async () => ({ ok: true, state: null }) });
    await expect(queryTabState(12)).resolves.toEqual({ responded: true, state: null });
  });

  it('reports not responded when the tab fails, rejects, or answers ok:false', async () => {
    stubTabs({ sendMessage: async () => { throw new Error('no receiver'); } });
    await expect(queryTabState(12)).resolves.toEqual({ responded: false, state: null });
    stubTabs({ sendMessage: async () => ({ ok: false }) });
    await expect(queryTabState(12)).resolves.toEqual({ responded: false, state: null });
    stubTabs({ sendMessage: async () => undefined });
    await expect(queryTabState(12)).resolves.toEqual({ responded: false, state: null });
  });
});

describe('picking phase helpers', () => {
  it('treats picking as a busy (but not live) phase and parses picking state', () => {
    expect(isBusyPhase('picking')).toBe(true);
    expect(isBusyPhase('countdown')).toBe(true);
    expect(isBusyPhase('active')).toBe(true);
    expect(isBusyPhase('paused')).toBe(true);
    expect(isBusyPhase('idle')).toBe(false);
    expect(isBusyPhase('completed')).toBe(false);
    expect(isBusyPhase('aborted')).toBe(false);
    expect(isBusyPhase('error')).toBe(false);
    expect(isLivePhase('picking')).toBe(false);

    const parsed = parseSessionState({
      sessionId: 's-pick',
      phase: 'picking',
      planOpCount: 8,
      currentOpIndex: 0,
      speedFactor: 1,
      elapsedMs: 0,
      updatedAt: 10,
    });
    expect(parsed).toMatchObject({ sessionId: 's-pick', phase: 'picking', planOpCount: 8 });
  });

  it('reads only well-formed picker-cancelled broadcasts', () => {
    expect(readPickCancelled({ type: 'TG_PICK_CANCELLED', sessionId: 's-1' })).toEqual({ sessionId: 's-1' });
    expect(readPickCancelled({ type: 'TG_PICK_CANCELLED', sessionId: '' })).toBeNull();
    expect(readPickCancelled({ type: 'TG_PICK_CANCELLED', sessionId: 7 })).toBeNull();
    expect(readPickCancelled({ type: 'TG_STATE', sessionId: 's-1' })).toBeNull();
    expect(readPickCancelled(null)).toBeNull();
  });
});

describe('queryBackgroundState', () => {
  it('parses the live session record and cached state', async () => {
    const chromeMock = stubTabs({});
    chromeMock.runtime.sendMessage.mockResolvedValue({
      ok: true,
      session: { tabId: 12, windowId: 3, sessionId: 's-1', extra: 'ignored' },
      state: { sessionId: 's-1', phase: 'completed', planOpCount: 5, currentOpIndex: 5, speedFactor: 1, elapsedMs: 20, updatedAt: 1 },
    });
    const result = await queryBackgroundState(12);
    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'TG_GET_STATE', tabId: 12 });
    expect(result).toEqual({
      session: { tabId: 12, windowId: 3, sessionId: 's-1' },
      state: expect.objectContaining({ sessionId: 's-1', phase: 'completed' }),
    });
  });

  it('returns nulls for malformed records, ok:false and rejected calls', async () => {
    const chromeMock = stubTabs({});
    chromeMock.runtime.sendMessage.mockResolvedValue({ ok: true, session: { tabId: 'x' }, state: null });
    await expect(queryBackgroundState(12)).resolves.toEqual({ session: null, state: null });
    chromeMock.runtime.sendMessage.mockResolvedValue({ ok: false });
    await expect(queryBackgroundState(12)).resolves.toEqual({ session: null, state: null });
    chromeMock.runtime.sendMessage.mockRejectedValue(new Error('no receiver'));
    await expect(queryBackgroundState(12)).resolves.toEqual({ session: null, state: null });
  });
});
