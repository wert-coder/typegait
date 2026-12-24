import { expect, test } from '@playwright/test';
import { launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  configurePanel,
  expectNoErrorBanner,
  hudControl,
  readFieldValue,
  startSession,
  waitForPartialTyping,
  waitForPhase,
} from './ui';

// ASCII-only samples so char counts match code units and typed values are
// independent of keyboard layout or grapheme segmentation edge cases.
const BASIC_TEXT = 'Hello from Typegait, typing exactly as planned.'; // 47 chars, 8 words
const MISTAKE_TEXT =
  'Pack my box with five dozen liquor jugs and then let Typegait type every word back exactly as planned.'; // 97 chars, 19 words
const TEXTAREA_TEXT =
  'First line of the note\nSecond line follows here\nThird line ends it.';
const CE_TEXT = 'Contenteditable typing stays on one line.'; // 40 chars, 6 words
const PAUSE_TEXT = 'Pausing with the HUD freezes the schedule until typing resumes cleanly.'; // 69 chars, 11 words

test.describe('end-to-end typing', () => {
  let harness: Harness | undefined;

  test.beforeEach(async ({}, testInfo) => {
    harness = await launchHarness({ testInfo });
  });

  test.afterEach(async () => {
    await harness?.close();
    harness = undefined;
  });

  test.afterAll(async () => {
    await stopFixtureServer();
  });

  test('types a short paragraph exactly into the locked input', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: BASIC_TEXT,
      seed: 7,
      profile: 'average',
      wpm: 140,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(BASIC_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expectNoErrorBanner(h.sidepanel);
  });

  test('finishes with the exact text when mistakes and rewinds are enabled', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: MISTAKE_TEXT,
      seed: 42,
      profile: 'average',
      wpm: 150,
      countdownSec: 1,
      mistakeRate: 8,
      rewriteRate: 14,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 40_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(MISTAKE_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expectNoErrorBanner(h.sidepanel);
  });

  test('types multiline text with newlines into the textarea', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: TEXTAREA_TEXT,
      seed: 13,
      profile: 'average',
      wpm: 150,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-textarea');

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 30_000 });
    const value = await readFieldValue(h.fixture, '#target-textarea');
    expect(value).toBe(TEXTAREA_TEXT);
    expect(value.split('\n')).toHaveLength(3);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expectNoErrorBanner(h.sidepanel);
  });

  test('types a single paragraph into the contenteditable target', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: CE_TEXT,
      seed: 21,
      profile: 'average',
      wpm: 140,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-ce');

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    const textContent = await h.fixture.locator('#target-ce').evaluate((el) => el.textContent ?? '');
    expect(textContent).toBe(CE_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expectNoErrorBanner(h.sidepanel);
  });

  test('HUD pause freezes typing and resuming completes the exact text', async () => {
    test.setTimeout(90_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: PAUSE_TEXT,
      seed: 11,
      profile: 'average',
      wpm: 80,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPartialTyping(h.fixture, '#target-input', PAUSE_TEXT, { timeoutMs: 15_000 });

    const hudPause = hudControl(h.fixture, 'hud-pause');
    await hudPause.waitFor({ state: 'visible', timeout: 5_000 });
    await hudPause.click();

    await waitForPhase(h.sidepanel, 'paused', { timeoutMs: 8_000 });
    const frozen = await readFieldValue(h.fixture, '#target-input');
    expect(frozen.length).toBeGreaterThan(0);
    expect(frozen.length).toBeLessThan(PAUSE_TEXT.length);
    expect(PAUSE_TEXT.startsWith(frozen)).toBe(true);

    // Value must not advance while paused.
    await h.fixture.waitForTimeout(700);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(frozen);

    // Resume and let the session finish from the frozen partial value.
    await hudPause.click();
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 8_000 });
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 40_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(PAUSE_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expectNoErrorBanner(h.sidepanel);
  });
});
