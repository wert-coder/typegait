import { DEFAULT_TIMING, PROFILE_PRESETS } from '../../core';
import type { ProfileId } from '../../core/types';
import { draftFromTiming, type TimingDraft } from './timingDraft';

/**
 * Side panel persistence.
 *
 * - Settings (pace/timing draft, seed, event toggles, pause pins, profile)
 *   live in chrome.storage.local so they survive browser restarts.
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
export const SETTINGS_VERSION = 1 as const;
export const DEFAULT_SEED_INPUT = '1337';

export interface StoredSettings {
  version: typeof SETTINGS_VERSION;
  profileId: ProfileId;
  timingDraft: TimingDraft;
  seedInput: string;
  disabledEventIds: string[];
  pins: Record<string, number>;
}

const TIMING_DRAFT_KEYS: readonly (keyof TimingDraft)[] = Object.keys(
  draftFromTiming(DEFAULT_TIMING),
) as (keyof TimingDraft)[];

const PROFILE_IDS: ReadonlySet<string> = new Set<string>([
  'custom',
  ...PROFILE_PRESETS.map((preset) => preset.id),
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function defaultSettings(): StoredSettings {
  return {
    version: SETTINGS_VERSION,
    profileId: 'average',
    timingDraft: draftFromTiming(DEFAULT_TIMING),
    seedInput: DEFAULT_SEED_INPUT,
    disabledEventIds: [],
    pins: {},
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

function sanitizeEventIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 256 || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= 2000) break;
  }
  return out;
}

function sanitizePins(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) return {};
  const out: Record<string, number> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (id.length === 0 || id.length > 256) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    out[id] = value;
  }
  return out;
}

/** Validates an unknown stored value into StoredSettings, field by field. */
export function sanitizeSettings(raw: unknown): StoredSettings {
  const base = defaultSettings();
  if (!isRecord(raw)) return base;
  const profileId =
    typeof raw.profileId === 'string' && PROFILE_IDS.has(raw.profileId)
      ? (raw.profileId as ProfileId)
      : base.profileId;
  const seedInput =
    typeof raw.seedInput === 'string' && raw.seedInput.length <= 32
      ? raw.seedInput
      : base.seedInput;
  return {
    version: SETTINGS_VERSION,
    profileId,
    timingDraft: sanitizeTimingDraft(raw.timingDraft),
    seedInput,
    disabledEventIds: sanitizeEventIds(raw.disabledEventIds),
    pins: sanitizePins(raw.pins),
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
