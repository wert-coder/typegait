/**
 * Typegait background service worker (bundled as an IIFE to dist/background.js).
 *
 * Responsibilities:
 * - Open the side panel when the extension action icon is clicked.
 * - Route keyboard commands to the active tab.
 * - Track the one active session (tab + window + session id) in memory and
 *   chrome.storage.session, and hard-abort it when the locked tab/window loses
 *   focus or the page navigates away.
 *
 * Privacy: this worker stores only ids and reasons. It never sends or persists
 * any plan text, page content, or user input.
 */

import {
  SESSION_STORAGE_KEY,
  type AbortMessage,
  type ActiveSessionRecord,
  type BackgroundToContentMessage,
  type ExternalAbortBroadcast,
  type SessionPhase,
  type SessionState,
  type StateMessage,
} from '../shared/messages';

const ACTIVE_PHASES: ReadonlySet<SessionPhase> = new Set<SessionPhase>([
  'countdown',
  'active',
  'paused',
]);

const TERMINAL_PHASES: ReadonlySet<SessionPhase> = new Set<SessionPhase>([
  'completed',
  'aborted',
  'error',
]);

const REASON_TAB_CHANGED = 'Active tab changed';
const REASON_WINDOW_CHANGED = 'Window focus changed';
const REASON_WINDOW_LOST = 'Window lost focus';
const REASON_TAB_CLOSED = 'Tab closed';
const REASON_PAGE_NAVIGATED = 'Page navigated';

/** Authoritative in-memory registration for the current active session. */
let activeSession: ActiveSessionRecord | null = null;

/** Serializes lifecycle events so rapid tab/window changes cannot race. */
let opChain: Promise<void> = Promise.resolve();

/** Restores the persisted session once after the worker (re)starts. */
let restorePromise: Promise<void> | null = null;

function enqueue(task: () => Promise<void> | void): Promise<void> {
  const run = opChain.then(task).catch(() => {
    // Safety tasks must never leave an unhandled rejection or wedge the queue.
  });
  opChain = run;
  return run;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseSessionRecord(raw: unknown): ActiveSessionRecord | null {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  if (!isRecord(value)) return null;
  const { tabId, windowId, sessionId } = value;
  if (typeof tabId !== 'number' || !Number.isFinite(tabId)) return null;
  if (typeof windowId !== 'number' || !Number.isFinite(windowId)) return null;
  if (typeof sessionId !== 'string' || sessionId.length === 0) return null;
  return { tabId, windowId, sessionId };
}

async function readStoredSession(): Promise<ActiveSessionRecord | null> {
  try {
    const area = chrome.storage?.session;
    if (!area) return null;
    const stored = await area.get(SESSION_STORAGE_KEY);
    if (!isRecord(stored)) return null;
    return parseSessionRecord(stored[SESSION_STORAGE_KEY]);
  } catch {
    return null;
  }
}

async function writeStoredSession(record: ActiveSessionRecord): Promise<void> {
  try {
    const area = chrome.storage?.session;
    if (!area) return;
    await area.set({ [SESSION_STORAGE_KEY]: JSON.stringify(record) });
  } catch {
    // storage.session is best-effort; the in-memory record remains authoritative.
  }
}

async function clearStoredSession(expectedSessionId?: string): Promise<void> {
  try {
    const area = chrome.storage?.session;
    if (!area) return;
    if (expectedSessionId !== undefined) {
      const stored = await readStoredSession();
      if (stored && stored.sessionId !== expectedSessionId) return;
    }
    await area.remove(SESSION_STORAGE_KEY);
  } catch {
    // storage.session is best-effort; the in-memory record remains authoritative.
  }
}

function ensureRestored(): Promise<void> {
  if (!restorePromise) {
    restorePromise = (async () => {
      const stored = await readStoredSession();
      if (activeSession === null && stored) {
        activeSession = stored;
      }
    })();
  }
  return restorePromise;
}

function safeSendToTab(tabId: number, message: BackgroundToContentMessage): Promise<void> {
  return (async () => {
    try {
      await chrome.tabs.sendMessage(tabId, message);
    } catch {
      // No receiver in that tab (or the tab is gone); never throw.
    }
  })();
}

function broadcastToExtension(message: ExternalAbortBroadcast): Promise<void> {
  return (async () => {
    try {
      await chrome.runtime.sendMessage(message);
    } catch {
      // No open extension page is listening; never throw.
    }
  })();
}

function sendToActiveTab(message: BackgroundToContentMessage): Promise<void> {
  return (async () => {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0];
      if (!tab || typeof tab.id !== 'number') return;
      await safeSendToTab(tab.id, message);
    } catch {
      // Query can reject when there is no active window; never throw.
    }
  })();
}

/**
 * Routes a keyboard command to the tab that owns the live session when one
 * is registered, so Pause/Continue works even if focus sits in the side panel
 * or another browser surface. Falls back to the active tab otherwise.
 */
async function sendToSessionOrActiveTab(message: BackgroundToContentMessage): Promise<void> {
  await ensureRestored();
  const session = activeSession;
  if (session) {
    await safeSendToTab(session.tabId, message);
    return;
  }
  await sendToActiveTab(message);
}

/**
 * Hard-aborts a registered session from the background:
 * clears the registration first (so later events are no-ops), tells the locked
 * tab to stop, and broadcasts TG_EXTERNAL_ABORT to extension pages.
 */
async function externalAbort(session: ActiveSessionRecord, reason: string): Promise<void> {
  if (activeSession && activeSession.sessionId === session.sessionId) {
    activeSession = null;
  }
  await clearStoredSession(session.sessionId);

  const abortMessage: AbortMessage = { type: 'TG_ABORT', reason, external: true };
  const broadcast: ExternalAbortBroadcast = {
    type: 'TG_EXTERNAL_ABORT',
    tabId: session.tabId,
    sessionId: session.sessionId,
    reason,
  };

  await Promise.all([
    safeSendToTab(session.tabId, abortMessage),
    broadcastToExtension(broadcast),
  ]);
}

function handleStateMessage(message: StateMessage, sender: chrome.runtime.MessageSender): Promise<void> {
  return enqueue(async () => {
    await ensureRestored();

    const tab = sender.tab;
    if (!tab || typeof tab.id !== 'number') return;

    const state = message.state as Partial<SessionState> | undefined;
    if (!state || typeof state !== 'object') return;
    if (typeof state.sessionId !== 'string' || state.sessionId.length === 0) return;
    if (typeof state.phase !== 'string') return;

    const phase = state.phase as SessionPhase;
    if (ACTIVE_PHASES.has(phase)) {
      const windowId = typeof tab.windowId === 'number' ? tab.windowId : chrome.windows.WINDOW_ID_NONE;
      const record: ActiveSessionRecord = {
        tabId: tab.id,
        windowId,
        sessionId: state.sessionId,
      };
      const previous = activeSession;
      activeSession = record;
      const unchanged =
        previous !== null &&
        previous.tabId === record.tabId &&
        previous.windowId === record.windowId &&
        previous.sessionId === record.sessionId;
      if (!unchanged) {
        await writeStoredSession(record);
      }
      return;
    }

    if (TERMINAL_PHASES.has(phase)) {
      const matchesActive = activeSession !== null && activeSession.sessionId === state.sessionId;
      if (matchesActive) {
        activeSession = null;
      }
      if (matchesActive || activeSession === null) {
        await clearStoredSession(state.sessionId);
      }
    }
  });
}

function handleTabActivated(activeInfo: chrome.tabs.TabActiveInfo): Promise<void> {
  return enqueue(async () => {
    await ensureRestored();
    const session = activeSession;
    if (!session) return;
    if (activeInfo.tabId !== session.tabId || activeInfo.windowId !== session.windowId) {
      await externalAbort(session, REASON_TAB_CHANGED);
    }
  });
}

function handleWindowFocusChanged(windowId: number): Promise<void> {
  return enqueue(async () => {
    await ensureRestored();
    const session = activeSession;
    if (!session) return;
    if (windowId !== session.windowId) {
      const reason = windowId === chrome.windows.WINDOW_ID_NONE ? REASON_WINDOW_LOST : REASON_WINDOW_CHANGED;
      await externalAbort(session, reason);
    }
  });
}

function handleTabRemoved(tabId: number): Promise<void> {
  return enqueue(async () => {
    await ensureRestored();
    const session = activeSession;
    if (!session || tabId !== session.tabId) return;

    activeSession = null;
    await clearStoredSession(session.sessionId);
    await broadcastToExtension({
      type: 'TG_EXTERNAL_ABORT',
      tabId: session.tabId,
      sessionId: session.sessionId,
      reason: REASON_TAB_CLOSED,
    });
  });
}

function handleTabUpdated(tabId: number, changeInfo: chrome.tabs.TabChangeInfo): Promise<void> {
  return enqueue(async () => {
    if (changeInfo.status !== 'loading') return;
    await ensureRestored();
    const session = activeSession;
    if (!session || tabId !== session.tabId) return;
    await externalAbort(session, REASON_PAGE_NAVIGATED);
  });
}

/** Keeps the action icon wired to open the side panel. Safe to call repeatedly. */
function configureSidePanel(): void {
  if (typeof chrome === 'undefined') return;
  try {
    const sidePanel = chrome.sidePanel;
    if (!sidePanel || typeof sidePanel.setPanelBehavior !== 'function') return;
    const result: unknown = sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    if (result && typeof (result as Promise<void>).catch === 'function') {
      (result as Promise<void>).catch(() => {
        // The side panel API can briefly reject right after install; retried on startup.
      });
    }
  } catch {
    // Side panel API unavailable in this browser build; ignore.
  }
}

configureSidePanel();

if (typeof chrome !== 'undefined' && chrome.runtime) {
  chrome.runtime.onInstalled?.addListener(() => {
    configureSidePanel();
  });
  chrome.runtime.onStartup?.addListener(() => {
    configureSidePanel();
  });

  chrome.runtime.onMessage.addListener((message: unknown, sender: chrome.runtime.MessageSender) => {
    if (!isRecord(message) || message.type !== 'TG_STATE') return;
    void handleStateMessage(message as unknown as StateMessage, sender);
  });
}

if (typeof chrome !== 'undefined' && chrome.commands) {
  chrome.commands.onCommand?.addListener((command: string) => {
    if (command === 'toggle-pause') {
      void sendToSessionOrActiveTab({ type: 'TG_TOGGLE_PAUSE' });
    } else if (command === 'abort-session') {
      void sendToSessionOrActiveTab({ type: 'TG_ABORT', reason: 'Emergency shortcut' });
    }
  });
}

if (typeof chrome !== 'undefined' && chrome.tabs) {
  chrome.tabs.onActivated?.addListener((activeInfo: chrome.tabs.TabActiveInfo) => {
    void handleTabActivated(activeInfo);
  });
  chrome.tabs.onRemoved?.addListener((tabId: number) => {
    void handleTabRemoved(tabId);
  });
  chrome.tabs.onUpdated?.addListener((tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
    if (changeInfo.status !== 'loading') return;
    void handleTabUpdated(tabId, changeInfo);
  });
}

if (typeof chrome !== 'undefined' && chrome.windows) {
  chrome.windows.onFocusChanged?.addListener((windowId: number) => {
    void handleWindowFocusChanged(windowId);
  });
}

// Kick off restoring any persisted session as soon as the worker wakes up.
void ensureRestored();
