import { expect, test, type Page } from '@playwright/test';
import { launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  byTestId,
  configurePanel,
  dismissCompleted,
  expectNoErrorBanner,
  hudControl,
  readFieldValue,
  readPhaseSnapshot,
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
const PANEL_PAUSE_TEXT =
  'Pausing from the side panel freezes the locked field until Continue resumes typing.'; // 82 chars, 13 words
const COUNTDOWN_PAUSE_TEXT =
  'Pausing before the countdown ends resumes without losing a single character.'; // 75 chars, 11 words
const WARP_TEXT =
  'Warp speed types this exact sentence into the locked field without dropping a single character.'; // 95 chars, 14 words

/** Clicks a side panel control via the page's DOM without activating its tab. */
async function clickInBackground(sidepanel: Page, testId: string): Promise<void> {
  await byTestId(sidepanel, testId).evaluate((element) => {
    (element as HTMLButtonElement).click();
  });
}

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
      wpm: 140,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(BASIC_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expect(byTestId(h.sidepanel, 'view-completed')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'session-status-text')).toContainText(
      /Typed 47 characters/,
    );
    await expectNoErrorBanner(h.sidepanel);
  });

  test('finishes with the exact text when mistakes and rewinds are enabled', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: MISTAKE_TEXT,
      wpm: 150,
      countdownSec: 1,
      mistakeRate: 8,
      rewriteRate: 14,
    });
    // Detailed rates that match no preset are labelled as custom on the main screen.
    await expect(byTestId(h.sidepanel, 'typos-custom')).toBeVisible();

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

  test('types exactly at a 1,000 WPM slider speed and a custom 2,000 WPM', async () => {
    test.setTimeout(90_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: WARP_TEXT,
      wpm: 1000,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    await expect(byTestId(h.sidepanel, 'speed-value')).toHaveText('1,000 WPM');
    await expect(byTestId(h.sidepanel, 'pace-readout')).toHaveText('1,000 WPM');

    const startedAt = Date.now();
    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 20_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(WARP_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    // 95 chars at 1,000 WPM is about 1.1s of active time plus the 1s countdown.
    expect(Date.now() - startedAt).toBeLessThan(15_000);
    await expectNoErrorBanner(h.sidepanel);

    // Re-arm into a cleared field above the preset at a custom 2,000 WPM target.
    await dismissCompleted(h.sidepanel);
    await h.fixture.fill('#target-input', '');
    await configurePanel(h.sidepanel, {
      text: WARP_TEXT,
      wpm: 2000,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    await expect(byTestId(h.sidepanel, 'speed-value')).toHaveText('2,000 WPM');
    await expect(byTestId(h.sidepanel, 'pace-readout')).toHaveText('2,000 WPM');

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 20_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(WARP_TEXT);
    await expectNoErrorBanner(h.sidepanel);
  });

  test('side panel Pause and Continue freeze and resume active typing', async () => {
    test.setTimeout(90_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: PANEL_PAUSE_TEXT,
      wpm: 80,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPartialTyping(h.fixture, '#target-input', PANEL_PAUSE_TEXT, { timeoutMs: 15_000 });
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });

    const panelPause = byTestId(h.sidepanel, 'pause-button');
    await expect(panelPause).toHaveText('Pause');
    await clickInBackground(h.sidepanel, 'pause-button');

    await waitForPhase(h.sidepanel, 'paused', { timeoutMs: 8_000 });
    await expect(panelPause).toHaveText('Continue');
    await expect(byTestId(h.sidepanel, 'status-pill')).toHaveText('Paused');
    await expect(byTestId(h.sidepanel, 'time-left')).toContainText(/left$/);
    await expect(hudControl(h.fixture, 'hud-pause')).toHaveText('Continue');

    const frozen = await readFieldValue(h.fixture, '#target-input');
    expect(frozen.length).toBeGreaterThan(0);
    expect(PANEL_PAUSE_TEXT.startsWith(frozen)).toBe(true);
    await h.fixture.waitForTimeout(800);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(frozen);

    // The same panel control now reads Continue and resumes the locked field.
    await clickInBackground(h.sidepanel, 'pause-button');
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 8_000 });
    await expect(panelPause).toHaveText('Pause');
    await expect(hudControl(h.fixture, 'hud-pause')).toHaveText('Pause');

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 40_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(PANEL_PAUSE_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expectNoErrorBanner(h.sidepanel);
  });

  test('countdown can be paused and continued before any field is locked', async () => {
    test.setTimeout(90_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: COUNTDOWN_PAUSE_TEXT,
      wpm: 160,
      countdownSec: 3,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPhase(h.sidepanel, 'countdown', { timeoutMs: 3_000 });
    expect(await h.fixture.evaluate(() => document.activeElement?.id ?? '')).toBe('target-input');
    await expect(byTestId(h.sidepanel, 'time-left')).toContainText(/^Starting in \d+\.\ds$/);

    const panelPause = byTestId(h.sidepanel, 'pause-button');
    await expect(panelPause).toHaveText('Pause');
    await clickInBackground(h.sidepanel, 'pause-button');

    await waitForPhase(h.sidepanel, 'paused', { timeoutMs: 5_000 });
    await expect(panelPause).toHaveText('Continue');
    await expect(byTestId(h.sidepanel, 'status-pill')).toHaveText('Paused');
    await expect(hudControl(h.fixture, 'hud-status')).toContainText(/Paused before start/i);
    await expect(hudControl(h.fixture, 'hud-pause')).toHaveText('Continue');

    // The frozen countdown remainder is shown as the running view's time left.
    const timeLeft = byTestId(h.sidepanel, 'time-left');
    await expect(timeLeft).toBeVisible();
    const frozenCountdown = (await timeLeft.innerText()).trim();
    expect(frozenCountdown).toMatch(/^\d+\.\ds left$/);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe('');

    // Nothing may type while paused, and the frozen countdown must not tick.
    await h.fixture.waitForTimeout(1_200);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe('');
    expect((await readPhaseSnapshot(h.sidepanel)).phase).toBe('paused');
    expect((await timeLeft.innerText()).trim()).toBe(frozenCountdown);
    expect(await h.fixture.evaluate(() => document.activeElement?.id ?? '')).toBe('target-input');

    // Continue restarts the frozen countdown, then captures and types exactly.
    await clickInBackground(h.sidepanel, 'pause-button');
    await waitForPhase(h.sidepanel, 'countdown', { timeoutMs: 5_000 });
    await expect(panelPause).toHaveText('Pause');
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(COUNTDOWN_PAUSE_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expectNoErrorBanner(h.sidepanel);
  });
});
