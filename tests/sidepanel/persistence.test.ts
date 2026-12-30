import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TIMING } from '../../src/core';
import { draftFromTiming } from '../../src/sidepanel/lib/timingDraft';
import {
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
  it('returns v2 defaults when chrome.storage is unavailable', async () => {
    vi.stubGlobal('chrome', undefined);
    expect(await loadSettings()).toEqual(defaultSettings());
    expect(defaultSettings()).toMatchObject({
      version: SETTINGS_VERSION,
      theme: 'system',
      mode: 'natural',
    });
    expect(await loadDraftText()).toBe('');
    // Writes are swallowed without throwing.
    await expect(saveSettings(defaultSettings())).resolves.toBeUndefined();
    await expect(saveDraftText('hello')).resolves.toBeUndefined();
  });

  it('stores settings in local and draft text only in session', async () => {
    const { local, session } = installChrome();
    const settings: StoredSettings = {
      version: SETTINGS_VERSION,
      theme: 'dark',
      mode: 'fast',
      timingDraft: { ...draftFromTiming(DEFAULT_TIMING), targetWpm: '420' },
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

  it('sanitizes malformed stored settings field by field and drops removed fields', () => {
    const base = defaultSettings();
    expect(sanitizeSettings(null)).toEqual(base);
    expect(sanitizeSettings('nope')).toEqual(base);
    expect(sanitizeSettings([])).toEqual(base);

    const cleaned = sanitizeSettings({
      version: 99,
      theme: 'neon',
      mode: 'sprint',
      profileId: 'unknown-profile',
      seedInput: 42,
      timingDraft: {
        mode: 'bogus',
        targetWpm: '300',
        targetDuration: '00:45',
        countdownSec: 5,
        lockKeyboard: 'yes',
        instant: false,
        extra: 'ignored',
        rhythmVariation: 'x'.repeat(100),
      },
      disabledEventIds: ['a', 'b'],
      pins: { keep: 120 },
    });

    expect(cleaned).toEqual({
      version: SETTINGS_VERSION,
      theme: 'system',
      mode: 'natural',
      timingDraft: {
        ...base.timingDraft,
        targetWpm: '300',
        targetDuration: '00:45',
      },
    });
    expect(cleaned).not.toHaveProperty('profileId');
    expect(cleaned).not.toHaveProperty('seedInput');
    expect(cleaned).not.toHaveProperty('disabledEventIds');
    expect(cleaned).not.toHaveProperty('pins');
  });

  it('migrates v1 fast profiles and instant payloads into the v2 mode', () => {
    const fast = sanitizeSettings({
      version: 1,
      profileId: 'warp',
      seedInput: '1337',
      timingDraft: { ...draftFromTiming(DEFAULT_TIMING), targetWpm: '1000' },
    });
    expect(fast.version).toBe(SETTINGS_VERSION);
    expect(fast.mode).toBe('fast');
    expect(fast.timingDraft.targetWpm).toBe('1000');
    expect(fast.timingDraft.instant).toBe(false);

    const instant = sanitizeSettings({
      version: 1,
      profileId: 'instant',
      timingDraft: { ...draftFromTiming(DEFAULT_TIMING), targetWpm: '10000', instant: true },
    });
    expect(instant.mode).toBe('instant');
    expect(instant.timingDraft.instant).toBe(true);
    expect(instant.timingDraft.targetWpm).toBe('10000');

    // An explicit v2 mode wins over the legacy fields and normalizes Instant speed.
    const legacyInstantWithExplicitMode = sanitizeSettings({
      version: 1,
      profileId: 'instant',
      mode: 'natural',
      timingDraft: { ...draftFromTiming(DEFAULT_TIMING), targetWpm: '300', instant: true },
    });
    expect(legacyInstantWithExplicitMode.mode).toBe('natural');
    expect(legacyInstantWithExplicitMode.timingDraft.instant).toBe(false);
    expect(legacyInstantWithExplicitMode.timingDraft.targetWpm).toBe('300');

    const instantForced = sanitizeSettings({
      mode: 'instant',
      timingDraft: { ...draftFromTiming(DEFAULT_TIMING), targetWpm: '300', instant: false },
    });
    expect(instantForced.mode).toBe('instant');
    expect(instantForced.timingDraft.instant).toBe(true);
    expect(instantForced.timingDraft.targetWpm).toBe('10000');
  });

  it('writes only sanitized values and falls back on unreadable payloads', async () => {
    const { local } = installChrome();
    local.data.set(SETTINGS_STORAGE_KEY, 'corrupt');
    expect(await loadSettings()).toEqual(defaultSettings());

    await saveSettings({
      ...defaultSettings(),
      theme: 'nonsense' as StoredSettings['theme'],
      mode: 'bogus' as StoredSettings['mode'],
    });
    const written = local.data.get(SETTINGS_STORAGE_KEY) as StoredSettings;
    expect(written.version).toBe(SETTINGS_VERSION);
    expect(written.theme).toBe('system');
    expect(written.mode).toBe('natural');
    expect(Object.keys(written).sort()).toEqual(['mode', 'theme', 'timingDraft', 'version']);

    local.data.set(DRAFT_STORAGE_KEY, 123);
    expect(await loadDraftText()).toBe('');
  });
});
