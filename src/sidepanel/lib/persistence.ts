import { DEFAULT_TIMING } from '../../core';
import { INSTANT_WPM, type MainMode } from './pace';
import { draftFromTiming, type TimingDraft } from './timingDraft';

/**
 * Side panel persistence.
 *
 * - Settings (appearance, pace mode, and the detailed timing draft) live in
 *   chrome.storage.local so they survive browser restarts.
 * - Draft text lives only in chrome.storage.session: in-memory for the
 *   browser session, cleared on browser restart, and never exposed to content
 *   scripts (Chrome's default TRUSTED_CONTEXTS access level).
 *
 * Every read validates its payload and falls back to defaults on missing or
 * malformed data. Every write swallows storage errors: persistence is a
 * convenience and must never block typing or break the panel.
 */

export const SETTINGS_STORAGE_KEY = 'typegait.settings';
export const DRAFT_STORAGE_KEY = 'typegait.draftText';
export const SETTINGS_VERSION = 2 as const;
export const DEFAULT_SEED_INPUT = '1337';

export type ThemeSetting = 'system' | 'light' | 'dark';

export interface StoredSettings {
  version: typeof SETTINGS_VERSION;
  theme: ThemeSetting;
  mode: MainMode;
  timingDraft: TimingDraft;
}

const TIMING_DRAFT_KEYS: readonly (keyof TimingDraft)[] = Object.keys(
  draftFromTiming(DEFAULT_TIMING),
) as (keyof TimingDraft)[];

const THEMES: ReadonlySet<string> = new Set<ThemeSetting>(['system', 'light', 'dark']);
const MODES: ReadonlySet<string> = new Set<MainMode>(['natural', 'fast', 'instant']);
const LEGACY_FAST_PROFILES: ReadonlySet<string> = new Set(['fast', 'turbo', 'warp', 'lightspeed']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function defaultSettings(): StoredSettings {
  return {
    version: SETTINGS_VERSION,
    theme: 'system',
    mode: 'natural',
    timingDraft: draftFromTiming(DEFAULT_TIMING),
  };
}

function sanitizeTimingDraft(raw: unknown): TimingDraft {
  const base = draftFromTiming(DEFAULT_TIMING);
  if (!isRecord(raw)) return base;
  const out = { ...base } as Record<keyof TimingDraft, string | boolean>;
  for (const key of TIMING_DRAFT_KEYS) {
    const value = raw[key];
    if (key === 'mode') {
      if (value === 'wpm' || value === 'duration') out.mode = value;
    } else if (key === 'lockKeyboard' || key === 'instant') {
      if (typeof value === 'boolean') out[key] = value;
    } else if (typeof value === 'string' && value.length <= 64) {
      out[key] = value;
    }
  }
  return out as unknown as TimingDraft;
}

function sanitizeMode(raw: Record<string, unknown>, timingDraft: TimingDraft): MainMode {
  if (typeof raw.mode === 'string' && MODES.has(raw.mode)) return raw.mode as MainMode;
  // Migration from v1 (profileId + timingDraft.instant) and partial payloads.
  if (timingDraft.instant) return 'instant';
  if (typeof raw.profileId === 'string' && LEGACY_FAST_PROFILES.has(raw.profileId)) return 'fast';
  return 'natural';
}

/** Validates an unknown stored value into StoredSettings, field by field. */
export function sanitizeSettings(raw: unknown): StoredSettings {
  const base = defaultSettings();
  if (!isRecord(raw)) return base;
  const theme = typeof raw.theme === 'string' && THEMES.has(raw.theme) ? (raw.theme as ThemeSetting) : base.theme;
  const timingDraft = sanitizeTimingDraft(raw.timingDraft);
  const mode = sanitizeMode(raw, timingDraft);
  if (mode === 'instant') {
    timingDraft.instant = true;
    timingDraft.targetWpm = String(INSTANT_WPM);
  } else {
    timingDraft.instant = false;
  }
  return {
    version: SETTINGS_VERSION,
    theme,
    mode,
    timingDraft,
  };
}

function storageArea(kind: 'local' | 'session'): chrome.storage.StorageArea | null {
  try {
    if (typeof chrome === 'undefined' || !chrome.storage) return null;
    const area = chrome.storage[kind];
    if (!area || typeof area.get !== 'function' || typeof area.set !== 'function') return null;
    return area;
  } catch {
    return null;
  }
}

/** Loads persisted settings from chrome.storage.local, or defaults. */
export async function loadSettings(): Promise<StoredSettings> {
  try {
    const area = storageArea('local');
    if (!area) return defaultSettings();
    const stored = await area.get(SETTINGS_STORAGE_KEY);
    return isRecord(stored) ? sanitizeSettings(stored[SETTINGS_STORAGE_KEY]) : defaultSettings();
  } catch {
    return defaultSettings();
  }
}

/** Persists settings to chrome.storage.local. Never includes draft text. */
export async function saveSettings(settings: StoredSettings): Promise<void> {
  try {
    const area = storageArea('local');
    if (!area) return;
    const clean = sanitizeSettings(settings);
    await area.set({ [SETTINGS_STORAGE_KEY]: clean });
  } catch {
    // Storage is best-effort; the live panel state remains authoritative.
  }
}

/** Loads the saved draft text from chrome.storage.session, or ''. */
export async function loadDraftText(): Promise<string> {
  try {
    const area = storageArea('session');
    if (!area) return '';
    const stored = await area.get(DRAFT_STORAGE_KEY);
    const value = isRecord(stored) ? stored[DRAFT_STORAGE_KEY] : undefined;
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

/** Persists draft text in chrome.storage.session (removed when empty). */
export async function saveDraftText(text: string): Promise<void> {
  try {
    const area = storageArea('session');
    if (!area) return;
    if (typeof text !== 'string' || text.length === 0) {
      if (typeof area.remove === 'function') await area.remove(DRAFT_STORAGE_KEY);
      else await area.set({ [DRAFT_STORAGE_KEY]: '' });
      return;
    }
    await area.set({ [DRAFT_STORAGE_KEY]: text });
  } catch {
    // Storage is best-effort; the live panel state remains authoritative.
  }
}
