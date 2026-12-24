import { expect, test } from '@playwright/test';
import { launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  configurePanel,
  hudControl,
  pollUntil,
  readFieldValue,
  readPhaseSnapshot,
  startSession,
  waitForPhase,
} from './ui';

// Long enough that at 60 WPM (~30s active) there is a wide window to interrupt
// mid-session, short enough that nothing ever completes during the test.
const LONG_TEXT =
  'The safety switch must stop typing the moment focus leaves the locked field, and no other input may ever receive a single character from Typegait.';

async function waitForInFlightTyping(h: Harness): Promise<string> {
  return pollUntil(
    'in-flight partial typing in #target-input',
    async () => ({
      value: await readFieldValue(h.fixture, '#target-input'),
      phase: (await readPhaseSnapshot(h.sidepanel)).phase,
    }),
    ({ value, phase }) =>
      value.length > 0 &&
      value.length < LONG_TEXT.length &&
      LONG_TEXT.startsWith(value) &&
      phase !== 'aborted' &&
      phase !== 'error' &&
      phase !== 'completed' &&
      phase !== 'paused',
    { timeoutMs: 15_000, intervalMs: 50 },
  ).then((state) => state.value);
}

test.describe('safety kill switch', () => {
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

  test('focus change aborts the session, locks partial text, and never touches the other field', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: LONG_TEXT,
      seed: 5,
      profile: 'average',
      wpm: 60,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForInFlightTyping(h);

    // Move focus away from the locked target while the session is active.
    await h.fixture.locator('#other-input').focus();

    await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 8_000 });

    const partial = await readFieldValue(h.fixture, '#target-input');
    expect(partial.length).toBeGreaterThan(0);
    expect(partial.length).toBeLessThan(LONG_TEXT.length);
    expect(LONG_TEXT.startsWith(partial)).toBe(true);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');

    // Nothing may keep typing after the abort, and nothing may land in the
    // newly focused field.
    await h.fixture.waitForTimeout(1_200);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(partial);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
  });

  test('HUD stop button aborts the session and locks partial text', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: LONG_TEXT,
      seed: 6,
      profile: 'average',
      wpm: 60,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForInFlightTyping(h);

    // Playwright CSS locators pierce the HUD's open shadow root.
    const hudStop = hudControl(h.fixture, 'hud-stop');
    await hudStop.waitFor({ state: 'visible', timeout: 5_000 });

    // If the click blurs the locked input (focus-change abort) the HUD may be
    // dismissed before mouseup, so a rejected click is tolerated as long as
    // the session actually aborts below.
    let clickError: unknown;
    try {
      await hudStop.click({ timeout: 5_000 });
    } catch (error) {
      clickError = error;
    }

    try {
      await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 8_000 });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        clickError
          ? `${message} (HUD stop click also failed: ${String(clickError)})`
          : message,
      );
    }

    const locked = await readFieldValue(h.fixture, '#target-input');
    expect(locked.length).toBeGreaterThan(0);
    expect(locked.length).toBeLessThan(LONG_TEXT.length);
    expect(LONG_TEXT.startsWith(locked)).toBe(true);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');

    // The session must stay halted; the partial value must not keep growing.
    await h.fixture.waitForTimeout(1_200);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(locked);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
  });
});
