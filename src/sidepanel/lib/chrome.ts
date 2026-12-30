import type {
  AbortReasonCode,
  ActiveSessionRecord,
  BackgroundGetStateResponse,
  GetStateMessage,
  SessionPhase,
  SessionState,
} from '../../shared/messages';

/** Thin, defensive wrappers around the Chrome APIs used by the side panel. */

export const HTTP_URL_RE = /^https?:\/\//i;

export function isHttpUrl(url: string | undefined | null): url is string {
  return typeof url === 'string' && HTTP_URL_RE.test(url);
}

export interface TargetTab {
  id: number;
  url: string;
  title?: string;
}

export function hasChromeTabs(): boolean {
  return typeof chrome !== 'undefined' && !!chrome.tabs && typeof chrome.tabs.query === 'function';
}

/**
 * Resolves the tab that will receive the plan:
 * 1. The active tab in the last focused window, when it is an http(s) page.
 * 2. Otherwise (active tab is this extension page, chrome://, or has no URL),
 *    the most recently used http(s) tab in the current window — the last
 *    matching tab in chrome.tabs.query order (deterministic).
 */
export async function resolveTargetTab(): Promise<TargetTab | null> {
  if (!hasChromeTabs()) return null;

  let active: chrome.tabs.Tab | undefined;
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    active = tabs[0];
  } catch {
    active = undefined;
  }
  if (active && typeof active.id === 'number' && isHttpUrl(active.url)) {
    return { id: active.id, url: active.url, title: active.title };
  }

  try {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const candidates = tabs.filter((tab) => typeof tab.id === 'number' && isHttpUrl(tab.url));
    const pick = candidates[candidates.length - 1];
    if (pick && typeof pick.id === 'number' && isHttpUrl(pick.url)) {
      return { id: pick.id, url: pick.url, title: pick.title };
    }
  } catch {
    // Fall through: no usable tab.
  }
  return null;
}

/**
 * Tab id encoded in this panel document's URL (`sidepanel.html?tabId=12`).
 * Returns null when absent/invalid (for example when E2E opens the panel
 * directly or Chrome shows the global default panel).
 */
export function readPanelTabId(search?: string): number | null {
  let query = search;
  if (query === undefined) {
    try {
      query = typeof location !== 'undefined' ? location.search : '';
    } catch {
      query = '';
    }
  }
  if (typeof query !== 'string' || query.length === 0) return null;
  try {
    const params = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
    const raw = params.get('tabId');
    if (raw === null || !/^\d+$/.test(raw)) return null;
    const value = Number(raw);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

/** Looks up one tab and returns it only when it is a usable http(s) page. */
export async function getHttpTab(tabId: number): Promise<TargetTab | null> {
  if (!hasChromeTabs() || typeof chrome.tabs.get !== 'function') return null;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab && typeof tab.id === 'number' && isHttpUrl(tab.url)) {
      return { id: tab.id, url: tab.url, title: tab.title };
    }
  } catch {
    // Tab closed or id is stale.
  }
  return null;
}

/**
 * Resolves the tab a new session should target: the panel's own tab when the
 * URL carries a valid http(s) tabId, otherwise the active http(s) tab.
 */
export async function resolveStartTab(panelTabId: number | null): Promise<TargetTab | null> {
  if (panelTabId !== null) {
    const ownTab = await getHttpTab(panelTabId);
    if (ownTab) return ownTab;
  }
  return resolveTargetTab();
}

/** Sends one message to a tab; resolves with the raw response or throws. */
export async function sendToTab(tabId: number, message: object): Promise<unknown> {
  if (!hasChromeTabs() || typeof chrome.tabs.sendMessage !== 'function') {
    throw new Error('Tab messaging is unavailable in this context.');
  }
  return chrome.tabs.sendMessage(tabId, message);
}

/** True when the content script answered the ping and reports itself ready. */
export async function pingTab(tabId: number): Promise<boolean> {
  try {
    const response = await sendToTab(tabId, { type: 'TG_PING' });
    if (!response || typeof response !== 'object') return false;
    const record = response as { ok?: unknown; ready?: unknown };
    return record.ok !== false && record.ready !== false;
  } catch {
    return false;
  }
}

/**
 * Makes sure the content script is alive in `tabId`: ping first, inject
 * content.js on silence, then ping again. Throws a user-facing Error.
 */
export async function ensureContentScript(tabId: number, pageUrl?: string): Promise<void> {
  if (await pingTab(tabId)) return;

  let pageName = '';
  if (pageUrl) {
    try {
      pageName = new URL(pageUrl).hostname;
    } catch {
      pageName = '';
    }
  }
  const where = pageName ? ` on ${pageName}` : '';

  if (typeof chrome === 'undefined' || !chrome.scripting || typeof chrome.scripting.executeScript !== 'function') {
    throw new Error(`Can't run Typegait${where}: the scripting API is unavailable.`);
  }

  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  } catch {
    throw new Error(
      `Can't run Typegait${where}. Browser pages, the Web Store and PDF viewers block extensions — open a regular http(s) page and try again.`,
    );
  }

  if (!(await pingTab(tabId))) {
    throw new Error(
      `The Typegait page script didn't answer${where}. Reload the page and try again.`,
    );
  }
}

/** Random session id (crypto.randomUUID with a getRandomValues fallback). */
export function makeSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fall through to the manual generator.
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const KNOWN_PHASES: ReadonlySet<string> = new Set<SessionPhase>([
  'picking',
  'countdown',
  'active',
  'paused',
  'completed',
  'aborted',
  'error',
]);

export function isSessionPhase(value: unknown): value is SessionPhase {
  return typeof value === 'string' && KNOWN_PHASES.has(value);
}

export function isLivePhase(phase: string): phase is 'countdown' | 'active' | 'paused' {
  return phase === 'countdown' || phase === 'active' || phase === 'paused';
}

/** Phases that occupy the session slot before/during typing (picking + live). */
export function isBusyPhase(phase: string): phase is 'picking' | 'countdown' | 'active' | 'paused' {
  return phase === 'picking' || isLivePhase(phase);
}

export function isTerminalPhase(phase: string): phase is 'completed' | 'aborted' | 'error' {
  return phase === 'completed' || phase === 'aborted' || phase === 'error';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Validates a raw SessionState-shaped object into a clean SessionState. */
export function parseSessionState(value: unknown): SessionState | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const sessionId = raw.sessionId;
  const phase = raw.phase;
  if (typeof sessionId !== 'string' || sessionId.length === 0) return null;
  if (!isSessionPhase(phase)) return null;

  const state: SessionState = {
    sessionId,
    phase,
    planOpCount: Math.max(0, finiteOr(raw.planOpCount, 0)),
    currentOpIndex: Math.max(0, finiteOr(raw.currentOpIndex, 0)),
    speedFactor: finiteOr(raw.speedFactor, 1),
    elapsedMs: Math.max(0, finiteOr(raw.elapsedMs, 0)),
    updatedAt: finiteOr(raw.updatedAt, 0),
  };
  if (typeof raw.countdownRemainingMs === 'number' && Number.isFinite(raw.countdownRemainingMs)) {
    state.countdownRemainingMs = Math.max(0, raw.countdownRemainingMs);
  }
  if (typeof raw.targetLabel === 'string') state.targetLabel = raw.targetLabel;
  if (raw.lockLevel === 'exact-field') state.lockLevel = 'exact-field';
  if (typeof raw.message === 'string' && raw.message.trim() !== '') state.message = raw.message;
  if (typeof raw.reasonCode === 'string') state.reasonCode = raw.reasonCode as AbortReasonCode;
  if (raw.resumable === true) state.resumable = true;
  if (raw.keyboardLocked === true) state.keyboardLocked = true;
  if (typeof raw.stateSeq === 'number' && Number.isFinite(raw.stateSeq) && raw.stateSeq > 0) {
    state.stateSeq = Math.floor(raw.stateSeq);
  }
  const metrics = asRecord(raw.metrics);
  if (metrics) {
    state.metrics = {
      mistakesCorrected: Math.max(0, finiteOr(metrics.mistakesCorrected, 0)),
      backspaces: Math.max(0, finiteOr(metrics.backspaces, 0)),
      typedOps: Math.max(0, finiteOr(metrics.typedOps, 0)),
    };
  }
  return state;
}

/** Validates an incoming TG_STATE payload into a clean SessionState. */
export function readStateMessage(message: unknown): SessionState | null {
  const record = asRecord(message);
  if (!record || record.type !== 'TG_STATE') return null;
  return parseSessionState(record.state);
}

export interface TabStateQuery {
  /** True when a content script answered (even if its state is null). */
  responded: boolean;
  state: SessionState | null;
}

/**
 * Asks the content script in `tabId` for its authoritative session state.
 * Never injects a script and never throws.
 */
export async function queryTabState(tabId: number): Promise<TabStateQuery> {
  try {
    const message: GetStateMessage = { type: 'TG_GET_STATE' };
    const response = await sendToTab(tabId, message);
    const record = asRecord(response);
    if (!record || record.ok === false) return { responded: false, state: null };
    return { responded: true, state: parseSessionState(record.state) };
  } catch {
    return { responded: false, state: null };
  }
}

export interface BackgroundStateQuery {
  session: ActiveSessionRecord | null;
  state: SessionState | null;
}

function parseSessionRecord(value: unknown): ActiveSessionRecord | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const { tabId, windowId, sessionId } = raw;
  if (typeof tabId !== 'number' || !Number.isFinite(tabId)) return null;
  if (typeof windowId !== 'number' || !Number.isFinite(windowId)) return null;
  if (typeof sessionId !== 'string' || sessionId.length === 0) return null;
  return { tabId, windowId, sessionId };
}

/**
 * Asks the background worker for its cached record/state of a tab. Used as a
 * fallback when the content script cannot answer (for example after the tab
 * reloaded or the worker restarted).
 */
export async function queryBackgroundState(tabId: number): Promise<BackgroundStateQuery> {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
      return { session: null, state: null };
    }
    const message: GetStateMessage = { type: 'TG_GET_STATE', tabId };
    const response = await chrome.runtime.sendMessage(message);
    const record = asRecord(response) as Partial<BackgroundGetStateResponse> | null;
    if (!record || record.ok !== true) return { session: null, state: null };
    return {
      session: parseSessionRecord(record.session),
      state: parseSessionState(record.state),
    };
  } catch {
    return { session: null, state: null };
  }
}

export interface ExternalAbortInfo {
  tabId?: number;
  sessionId?: string;
  reason: string;
}

/** Validates the TG_PICK_CANCELLED broadcast (Esc in the in-page picker). */
export function readPickCancelled(message: unknown): { sessionId: string } | null {
  const record = asRecord(message);
  if (!record || record.type !== 'TG_PICK_CANCELLED') return null;
  if (typeof record.sessionId !== 'string' || record.sessionId.length === 0) return null;
  return { sessionId: record.sessionId };
}

/** Validates an incoming TG_EXTERNAL_ABORT broadcast. */
export function readExternalAbort(message: unknown): ExternalAbortInfo | null {
  const record = asRecord(message);
  if (!record || record.type !== 'TG_EXTERNAL_ABORT') return null;
  const info: ExternalAbortInfo = {
    reason: typeof record.reason === 'string' && record.reason.trim() !== '' ? record.reason.trim() : 'external',
  };
  if (typeof record.tabId === 'number' && Number.isFinite(record.tabId)) info.tabId = record.tabId;
  if (typeof record.sessionId === 'string' && record.sessionId.length > 0) info.sessionId = record.sessionId;
  return info;
}
