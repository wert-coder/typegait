import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TIMING } from '../../src/core';
import { draftFromTiming } from '../../src/sidepanel/lib/timingDraft';
import {
  DEFAULT_SEED_INPUT,
  DRAFT_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  SETTINGS_VERSION,
  defaultSettings,
  loadDraftText,
  loadSettings,
  sanitizeSettings,
  saveDraftText,
  saveSettings,
  type StoredSettings,
} from '../../src/sidepanel/lib/persistence';

interface FakeArea {
  data: Map<string, unknown>;
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  failNext?: 'get' | 'set' | 'remove';
}

function createArea(): FakeArea {
  const data = new Map<string, unknown>();
  const area: FakeArea = {
    data,
    get: vi.fn(async (key: string) => {
      if (area.failNext === 'get') throw new Error('get failed');
      return data.has(key) ? { [key]: data.get(key) } : {};
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      if (area.failNext === 'set') throw new Error('set failed');
      for (const [key, value] of Object.entries(items)) data.set(key, value);
    }),
    remove: vi.fn(async (key: string) => {
      if (area.failNext === 'remove') throw new Error('remove failed');
      data.delete(key);
    }),
  };
  return area;
}

function installChrome(): { local: FakeArea; session: FakeArea } {
  const local = createArea();
  const session = createArea();
  vi.stubGlobal('chrome', { storage: { local, session } });
  return { local, session };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('side panel persistence', () => {
  it('returns defaults when chrome.storage is unavailable', async () => {
    vi.stubGlobal('chrome', undefined);
    expect(await loadSettings()).toEqual(defaultSettings());
    expect(await loadDraftText()).toBe('');
    // Writes are swallowed without throwing.
    await expect(saveSettings(defaultSettings())).resolves.toBeUndefined();
    await expect(saveDraftText('hello')).resolves.toBeUndefined();
  });

  it('stores settings in local and draft text only in session', async () => {
    const { local, session } = installChrome();
    const settings: StoredSettings = {
      version: SETTINGS_VERSION,
      profileId: 'fast',
      timingDraft: { ...draftFromTiming(DEFAULT_TIMING), targetWpm: '420' },
      seedInput: '99',
      disabledEventIds: ['evt-1', 'evt-2'],
      pins: { 'op-1': 250 },
    };

    await saveSettings(settings);
    await saveDraftText('Draft stays in session storage.');
    await saveDraftText('Draft stays in session storage.');

    expect(local.data.has(SETTINGS_STORAGE_KEY)).toBe(true);
    expect(local.data.has(DRAFT_STORAGE_KEY)).toBe(false);
    expect(session.data.has(DRAFT_STORAGE_KEY)).toBe(true);
    expect(session.data.has(SETTINGS_STORAGE_KEY)).toBe(false);
    expect(JSON.stringify(local.data.get(SETTINGS_STORAGE_KEY))).not.toContain('Draft stays');
    expect(await loadSettings()).toEqual(settings);
    expect(await loadDraftText()).toBe('Draft stays in session storage.');
  });

  it('removes the session draft when the text is cleared', async () => {
    const { session } = installChrome();
    await saveDraftText('temporary');
    expect(session.data.has(DRAFT_STORAGE_KEY)).toBe(true);
    await saveDraftText('');
    expect(session.data.has(DRAFT_STORAGE_KEY)).toBe(false);
    expect(await loadDraftText()).toBe('');
  });

  it('never throws when storage operations reject', async () => {
    const { local, session } = installChrome();
    local.failNext = 'get';
    session.failNext = 'get';
    expect(await loadSettings()).toEqual(defaultSettings());
    expect(await loadDraftText()).toBe('');
    local.failNext = 'set';
    session.failNext = 'set';
    await expect(saveSettings(defaultSettings())).resolves.toBeUndefined();
    await expect(saveDraftText('x')).resolves.toBeUndefined();
    local.failNext = undefined;
    session.failNext = 'remove';
    await saveDraftText('x');
    session.failNext = undefined;
    await expect(saveDraftText('')).resolves.toBeUndefined();
  });

  it('sanitizes malformed stored settings field by field', () => {
    const base = defaultSettings();
    expect(sanitizeSettings(null)).toEqual(base);
    expect(sanitizeSettings('nope')).toEqual(base);
    expect(sanitizeSettings([])).toEqual(base);

    const cleaned = sanitizeSettings({
      version: 99,
      profileId: 'unknown-profile',
      seedInput: 42,
      timingDraft: {
        mode: 'bogus',
        targetWpm: '300',
        targetDuration: '00:45',
        countdownSec: 5,
        lockKeyboard: 'yes',
        instant: true,
        extra: 'ignored',
        rhythmVariation: 'x'.repeat(100),
      },
      disabledEventIds: ['a', 'a', 7, '', 'b', 'x'.repeat(300)],
      pins: { keep: 120, negative: -1, nan: Number.NaN, text: '5', long: 12, ['k'.repeat(300)]: 5 },
    });

    expect(cleaned.version).toBe(SETTINGS_VERSION);
    expect(cleaned.profileId).toBe('average');
    expect(cleaned.seedInput).toBe(DEFAULT_SEED_INPUT);
    expect(cleaned.timingDraft).toEqual({
      ...base.timingDraft,
      targetWpm: '300',
      targetDuration: '00:45',
      instant: true,
    });
    expect(cleaned.disabledEventIds).toEqual(['a', 'b']);
    expect(cleaned.pins).toEqual({ keep: 120, long: 12 });
  });

  it('writes only sanitized values and falls back on unreadable payloads', async () => {
    const { local } = installChrome();
    local.data.set(SETTINGS_STORAGE_KEY, 'corrupt');
    expect(await loadSettings()).toEqual(defaultSettings());

    await saveSettings({
      ...defaultSettings(),
      profileId: 'nonsense' as StoredSettings['profileId'],
      pins: { bad: -5, good: 10 },
    });
    const written = local.data.get(SETTINGS_STORAGE_KEY) as StoredSettings;
    expect(written.profileId).toBe('average');
    expect(written.pins).toEqual({ good: 10 });

    local.data.set(DRAFT_STORAGE_KEY, 123);
    expect(await loadDraftText()).toBe('');
  });
});
