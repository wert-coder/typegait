/**
 * Typegait background service worker (bundled as an IIFE to dist/background.js).
 *
 * Responsibilities:
 * - Open the side panel from the toolbar action (the default surface; there
 *   is no toolbar popup) and point each http(s) tab's side panel at its own
 *   path so each tab shows its own session state.
 * - Route keyboard commands to the session that owns the active tab, the sole
 *   live session, or the active tab.
 * - Track every live session (one per tab, in memory and in
 *   chrome.storage.session) so switching tabs, windows, or pages never stops a
 *   running session. Only closing or navigating the owning tab hard-aborts it.
 *
 * Privacy: this worker stores only ids and session metadata in storage. It
 * never sends or persists plan text, page content, or user input.
 */

import {
  SESSION_STORAGE_KEY,
  type AbortMessage,
  type ActiveSessionRecord,
  type BackgroundGetStateResponse,
  type BackgroundToContentMessage,
  type ExternalAbortBroadcast,
  type GetStateMessage,
  type PickCancelledMessage,
  type SessionPhase,
  type SessionState,
  type StateMessage,
} from '../shared/messages';
import {
  TICKER_ARM,
  TICKER_CLEAR,
  TICKER_PORT_NAME,
  TICKER_TICK,
} from '../shared/ticker';

const ACTIVE_PHASES: ReadonlySet<SessionPhase> = new Set<SessionPhase>([
  'picking',
  'countdown',
  'active',
  'paused',
]);

const TERMINAL_PHASES: ReadonlySet<SessionPhase> = new Set<SessionPhase>([
  'completed',
  'aborted',
  'error',
]);

const REASON_TAB_CLOSED = 'Tab closed';
const REASON_PAGE_NAVIGATED = 'Page navigated';

/** Live sessions keyed by owning tab id. */
const sessions = new Map<number, ActiveSessionRecord>();

/** Latest state reported per tab (memory only) for reattach queries. */
const latestStates = new Map<number, SessionState>();

/** Serializes lifecycle events so rapid tab/window changes cannot race. */
let opChain: Promise<void> = Promise.resolve();

/** Restores persisted sessions once after the worker (re)starts. */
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

function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value);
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

/**
 * Accepts the current array payload, a legacy single-record object/string, or
 * a JSON string of either. Keeps only valid ids-only records, one per tab.
 */
function parseSessionRecords(raw: unknown): ActiveSessionRecord[] {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  const out: ActiveSessionRecord[] = [];
  const seen = new Set<number>();
  const add = (candidate: unknown): void => {
    const record = parseSessionRecord(candidate);
    if (!record || seen.has(record.tabId)) return;
    seen.add(record.tabId);
    out.push(record);
  };
  if (Array.isArray(value)) {
    for (const item of value) add(item);
  } else if (isRecord(value)) {
    // Legacy single-record shape: { tabId, windowId, sessionId }.
    add(value);
  }
  return out;
}

async function readStoredSessions(): Promise<ActiveSessionRecord[]> {
  try {
    const area = chrome.storage?.session;
    if (!area) return [];
    const stored = await area.get(SESSION_STORAGE_KEY);
    if (!isRecord(stored)) return [];
    return parseSessionRecords(stored[SESSION_STORAGE_KEY]);
  } catch {
    return [];
  }
}

async function writeStoredSessions(): Promise<void> {
  try {
    const area = chrome.storage?.session;
    if (!area) return;
    const records = [...sessions.values()].sort((a, b) => a.tabId - b.tabId);
    if (records.length === 0) {
      await area.remove(SESSION_STORAGE_KEY);
      return;
    }
    // Ids only: tabId, windowId, sessionId. Never any text or page data.
    await area.set({
      [SESSION_STORAGE_KEY]: JSON.stringify(
        records.map(({ tabId, windowId, sessionId }) => ({ tabId, windowId, sessionId })),
      ),
    });
  } catch {
    // storage.session is best-effort; the in-memory map remains authoritative.
  }
}

function ensureRestored(): Promise<void> {
  if (!restorePromise) {
    restorePromise = (async () => {
      const stored = await readStoredSessions();
      for (const record of stored) {
        if (!sessions.has(record.tabId)) sessions.set(record.tabId, record);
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

async function queryActiveTab(): Promise<chrome.tabs.Tab | null> {
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tabs[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Routes a keyboard command. Preference order:
 * 1. the active tab, when it owns a live session;
 * 2. the sole live session's tab (so Alt+Shift+P/X works while focus is in
 *    another window or the side panel);
 * 3. the active tab (the content script ignores commands when idle).
 */
async function sendCommandToSessionOrActiveTab(message: BackgroundToContentMessage): Promise<void> {
  await ensureRestored();
  // With exactly one live session, no tab lookup is needed: whichever tab is
  // focused, that session (or the active tab's idle script) is the target.
  if (sessions.size === 1) {
    const only = sessions.values().next().value as ActiveSessionRecord | undefined;
    if (only) {
      await safeSendToTab(only.tabId, message);
      return;
    }
  }
  const active = await queryActiveTab();
  const activeTabId = active && typeof active.id === 'number' ? active.id : null;
  if (activeTabId !== null) {
    await safeSendToTab(activeTabId, message);
  }
}

/**
 * Hard-aborts one registered session: clears its registration first (so later
 * events are no-ops), tells the owning tab to stop (when reachable), and
 * broadcasts TG_EXTERNAL_ABORT to extension pages.
 */
async function externalAbort(session: ActiveSessionRecord, reason: string): Promise<void> {
  const current = sessions.get(session.tabId);
  if (current && current.sessionId === session.sessionId) {
    sessions.delete(session.tabId);
    await writeStoredSessions();
  }

  const cached = latestStates.get(session.tabId);
  if (cached && cached.sessionId === session.sessionId) {
    const label = reason.charAt(0).toLowerCase() + reason.slice(1);
    latestStates.set(session.tabId, {
      ...cached,
      phase: 'aborted',
      resumable: undefined,
      reasonCode: reason === REASON_PAGE_NAVIGATED ? 'navigation' : 'external',
      message: `Stopped — ${label}. Target field released.`,
      updatedAt: Date.now(),
    });
  }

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
    const tabId = tab.id;

    const state = message.state as Partial<SessionState> | undefined;
    if (!state || typeof state !== 'object') return;
    if (typeof state.sessionId !== 'string' || state.sessionId.length === 0) return;
    if (typeof state.phase !== 'string') return;

    const phase = state.phase as SessionPhase;
    if (ACTIVE_PHASES.has(phase)) {
      latestStates.set(tabId, state as SessionState);
      const windowId = typeof tab.windowId === 'number' ? tab.windowId : chrome.windows.WINDOW_ID_NONE;
      const record: ActiveSessionRecord = {
        tabId,
        windowId,
        sessionId: state.sessionId,
      };
      const previous = sessions.get(tabId);
      sessions.set(tabId, record);
      const unchanged =
        previous !== undefined &&
        previous.windowId === record.windowId &&
        previous.sessionId === record.sessionId;
      if (!unchanged) {
        await writeStoredSessions();
      }
      return;
    }

    if (TERMINAL_PHASES.has(phase)) {
      latestStates.set(tabId, state as SessionState);
      const existing = sessions.get(tabId);
      // Only the session that owns this tab may clear it; a late terminal
      // state from an older session must never drop a newer registration.
      if (existing && existing.sessionId === state.sessionId) {
        sessions.delete(tabId);
        await writeStoredSessions();
      }
    }
  });
}

/**
 * A cancelled picker never reached countdown/typing. Clear its active record
 * so navigation/close events cannot treat the tab as running a session.
 */
function handlePickCancelled(
  message: PickCancelledMessage,
  sender: chrome.runtime.MessageSender,
): Promise<void> {
  return enqueue(async () => {
    await ensureRestored();
    const tabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;
    if (tabId === null) return;
    const existing = sessions.get(tabId);
    if (existing && existing.sessionId === message.sessionId) {
      sessions.delete(tabId);
      const latest = latestStates.get(tabId);
      if (latest && latest.sessionId === message.sessionId) latestStates.delete(tabId);
      await writeStoredSessions();
    }
  });
}

function handleTabRemoved(tabId: number): Promise<void> {
  return enqueue(async () => {
    await ensureRestored();
    latestStates.delete(tabId);
    const session = sessions.get(tabId);
    if (!session) return;

    sessions.delete(tabId);
    await writeStoredSessions();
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
    const session = sessions.get(tabId);
    if (!session) return;
    await externalAbort(session, REASON_PAGE_NAVIGATED);
  });
}

/**
 * Makes the toolbar action open the side panel instead of a popup. The side
 * panel is the default surface: it stays open while the user clicks and
 * types on the page. Failures are swallowed because the manifest still
 * declares side_panel.default_path for environments where the API is
 * momentarily unavailable.
 */
function configureActionOpensSidePanel(): void {
  if (typeof chrome === 'undefined') return;
  try {
    const sidePanel = chrome.sidePanel as
      | (typeof chrome.sidePanel & {
          setPanelBehavior?: (behavior: { openPanelOnActionClick?: boolean }) => unknown;
        })
      | undefined;
    if (!sidePanel || typeof sidePanel.setPanelBehavior !== 'function') return;
    const result: unknown = sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    if (result && typeof (result as Promise<void>).catch === 'function') {
      (result as Promise<void>).catch(() => {
        // Side panel behavior is best-effort; the manifest default still applies.
      });
    }
  } catch {
    // Side panel API unavailable or rejected synchronously; ignore.
  }
}

/**
 * Points the tab's side panel at sidepanel.html?tabId=<id> so each tab can
 * show its own session after switches. Only http(s) tabs are touched; every
 * failure is swallowed because per-tab panels are an enhancement, never a
 * requirement for typing to work.
 */
function configureTabSidePanel(tabId: number, url?: string | null): void {
  if (typeof chrome === 'undefined') return;
  if (typeof tabId !== 'number' || !Number.isFinite(tabId) || tabId < 0) return;
  if (!isHttpUrl(url)) return;
  try {
    const sidePanel = chrome.sidePanel as
      | (typeof chrome.sidePanel & { setOptions?: (options: chrome.sidePanel.PanelOptions) => unknown })
      | undefined;
    if (!sidePanel || typeof sidePanel.setOptions !== 'function') return;
    const result: unknown = sidePanel.setOptions({
      tabId,
      path: `sidepanel.html?tabId=${tabId}`,
      enabled: true,
    });
    if (result && typeof (result as Promise<void>).catch === 'function') {
      (result as Promise<void>).catch(() => {
        // Tab may have closed or the panel API rejected briefly; safe to ignore.
      });
    }
  } catch {
    // Side panel API unavailable or rejected synchronously; ignore.
  }
}

async function syncTabSidePanel(tabId: number, knownUrl?: string | null): Promise<void> {
  if (isHttpUrl(knownUrl)) {
    configureTabSidePanel(tabId, knownUrl);
    return;
  }
  try {
    if (typeof chrome === 'undefined' || !chrome.tabs || typeof chrome.tabs.get !== 'function') return;
    const tab = await chrome.tabs.get(tabId);
    configureTabSidePanel(tabId, tab?.url);
  } catch {
    // Tab closed before the lookup completed.
  }
}

async function syncAllTabSidePanels(): Promise<void> {
  try {
    if (typeof chrome === 'undefined' || !chrome.tabs || typeof chrome.tabs.query !== 'function') return;
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (typeof tab.id === 'number' && isHttpUrl(tab.url)) configureTabSidePanel(tab.id, tab.url);
    }
  } catch {
    // Query can reject when no window exists; never throw.
  }
}

/**
 * Worker-backed deadline timers for content scripts (port protocol in
 * shared/ticker.ts). The worker is not a hidden tab, so its timeouts are not
 * clamped while the typed tab is in the background. Only numeric timer ids
 * and absolute timestamps cross the port; no page or plan data.
 */
function handleTickerConnection(port: chrome.runtime.Port): void {
  if (!port || port.name !== TICKER_PORT_NAME) return;
  if (!port.onMessage || !port.onDisconnect) return;
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  const clearOne = (id: number): void => {
    const handle = timers.get(id);
    if (handle !== undefined) {
      clearTimeout(handle);
      timers.delete(id);
    }
  };
  port.onMessage.addListener((message: unknown) => {
    if (!isRecord(message)) return;
    if (message.type === TICKER_ARM) {
      const id = message.id;
      const dueAt = message.dueAt;
      if (typeof id !== 'number' || !Number.isFinite(id)) return;
      if (typeof dueAt !== 'number' || !Number.isFinite(dueAt)) return;
      clearOne(id);
      const delay = Math.max(0, dueAt - Date.now());
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          try {
            port.postMessage({ type: TICKER_TICK, id });
          } catch {
            // Port closed between scheduling and firing.
          }
        }, delay),
      );
    } else if (message.type === TICKER_CLEAR) {
      if (typeof message.id === 'number' && Number.isFinite(message.id)) clearOne(message.id);
    }
  });
  port.onDisconnect.addListener(() => {
    for (const handle of timers.values()) clearTimeout(handle);
    timers.clear();
  });
}

function handleGetStateRequest(
  message: GetStateMessage,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: BackgroundGetStateResponse) => void,
): void {
  const senderTabId = sender?.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;
  const requestedTabId =
    typeof message.tabId === 'number' && Number.isFinite(message.tabId) ? Math.trunc(message.tabId) : null;
  const tabId = requestedTabId ?? senderTabId;

  void enqueue(async () => {
    await ensureRestored();
    const session = tabId !== null ? (sessions.get(tabId) ?? null) : null;
    const state = tabId !== null ? (latestStates.get(tabId) ?? null) : null;
    try {
      sendResponse({ ok: true, session, state });
    } catch {
      // The requesting page went away; ignore.
    }
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
  chrome.runtime.onInstalled?.addListener(() => {
    configureActionOpensSidePanel();
    void syncAllTabSidePanels();
  });
  chrome.runtime.onStartup?.addListener(() => {
    configureActionOpensSidePanel();
    void syncAllTabSidePanels();
  });

  chrome.runtime.onMessage.addListener(
    (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response?: unknown) => void) => {
      if (!isRecord(message)) return undefined;
      if (message.type === 'TG_STATE') {
        void handleStateMessage(message as unknown as StateMessage, sender);
        return undefined;
      }
      if (message.type === 'TG_PICK_CANCELLED') {
        // Validate the sessionId before clearing any record; the broadcast is
        // also heard by extension pages, which ignore it here.
        if (typeof message.sessionId === 'string' && message.sessionId.length > 0) {
          void handlePickCancelled(message as unknown as PickCancelledMessage, sender);
        }
        return undefined;
      }
      if (message.type === 'TG_GET_STATE') {
        handleGetStateRequest(message as unknown as GetStateMessage, sender, sendResponse as (response: BackgroundGetStateResponse) => void);
        return true;
      }
      return undefined;
    },
  );
  chrome.runtime.onConnect?.addListener(handleTickerConnection);
}

if (typeof chrome !== 'undefined' && chrome.commands) {
  chrome.commands.onCommand?.addListener((command: string) => {
    if (command === 'toggle-pause') {
      void sendCommandToSessionOrActiveTab({ type: 'TG_TOGGLE_PAUSE' });
    } else if (command === 'abort-session') {
      void sendCommandToSessionOrActiveTab({ type: 'TG_ABORT', reason: 'Emergency shortcut' });
    }
  });
}

if (typeof chrome !== 'undefined' && chrome.tabs) {
  // Tab activation only updates the per-tab side panel target. It never
  // aborts a session: sessions keep running while the user switches tabs.
  chrome.tabs.onActivated?.addListener((activeInfo: chrome.tabs.TabActiveInfo) => {
    if (isRecord(activeInfo) && typeof activeInfo.tabId === 'number') {
      void syncTabSidePanel(activeInfo.tabId);
    }
  });
  chrome.tabs.onRemoved?.addListener((tabId: number) => {
    void handleTabRemoved(tabId);
  });
  chrome.tabs.onUpdated?.addListener(
    (tabId: number, changeInfo: chrome.tabs.TabChangeInfo, tab?: chrome.tabs.Tab) => {
      if (isRecord(changeInfo) && changeInfo.status === 'loading') {
        void handleTabUpdated(tabId, changeInfo);
      }
      const changedUrl = isRecord(changeInfo) && typeof (changeInfo as { url?: unknown }).url === 'string'
        ? ((changeInfo as { url: string }).url)
        : undefined;
      if (isRecord(changeInfo) && (changedUrl !== undefined || changeInfo.status === 'complete')) {
        const url = (tab && typeof tab.url === 'string' ? tab.url : undefined) ?? changedUrl;
        void syncTabSidePanel(tabId, url);
      }
    },
  );
}

// Toolbar action opens the side panel; restore the behavior whenever the
// worker starts so it survives updates and browser restarts.
configureActionOpensSidePanel();

// Kick off restoring persisted sessions as soon as the worker wakes up.
void ensureRestored();
