import { expect, test, type Page } from '@playwright/test';
import { launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  byTestId,
  closeSettings,
  configurePanel,
  dismissCompleted,
  dismissStopped,
  expectNoErrorBanner,
  hudControl,
  openSettings,
  readFieldValue,
  readPhaseSnapshot,
  setCheckbox,
  startSession,
  waitForPartialTyping,
  waitForPhase,
  waitForPlan,
} from './ui';

// ASCII-only samples without the probe keys (q / z / Backspace / Enter) so a
// leaked physical key would be unambiguous in the typed prefix.
const LIGHT_TEXT =
  'Lightspeed types this whole sentence at six thousand words per minute without dropping one character.';
const KEY_LOCK_TEXT =
  'Locks keep stray keys from reaching the page while Typegait types every letter exactly.';
const RESUME_TEXT =
  'Continue after a pause resumes the remaining text from the exact locked field.';

/** Clicks a side panel control via the page's DOM without activating its tab. */
async function clickInBackground(sidepanel: Page, testId: string): Promise<void> {
  await byTestId(sidepanel, testId).evaluate((element) => {
    (element as HTMLButtonElement).click();
  });
}

/** Reads an attribute from the HUD panel element inside its open shadow root. */
async function hudPanelAttribute(fixture: Page, name: string): Promise<string | null> {
  return fixture.evaluate((attribute) => {
    const host = document.querySelector('#typegait-hud-host');
    const panel = host?.shadowRoot?.querySelector('[data-testid="hud"]');
    return panel?.getAttribute(attribute) ?? null;
  }, name);
}

test.describe('Lightspeed, keyboard lock, Continue and minimal live UI', () => {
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

  test('reaches 6,000 WPM via the slider and the validated 10,000 WPM ceiling as custom speeds', async () => {
    test.setTimeout(60_000);
    const h = harness!;

    await configurePanel(h.sidepanel, {
      text: LIGHT_TEXT,
      wpm: 6000,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    await expect(byTestId(h.sidepanel, 'speed-value')).toHaveText('6,000 WPM');
    await expect(byTestId(h.sidepanel, 'pace-readout')).toHaveText('6,000 WPM');

    const startedAt = Date.now();
    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 15_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(LIGHT_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    // Well over the old 2,000 WPM ceiling: ~0.2s active plus the 1s countdown.
    expect(Date.now() - startedAt).toBeLessThan(8_000);

    // Completing shows the completed view; Done restores the full main screen.
    await expect(byTestId(h.sidepanel, 'view-completed')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'text-input')).toHaveCount(0);
    await dismissCompleted(h.sidepanel);
    await expect(byTestId(h.sidepanel, 'text-input')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'plan-summary')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'pick-button')).toBeEnabled();
    await expectNoErrorBanner(h.sidepanel);

    // Re-arm into a cleared field at the validated 10,000 WPM ceiling.
    await h.fixture.locator('#target-input').fill('');
    await configurePanel(h.sidepanel, {
      text: LIGHT_TEXT,
      wpm: 10000,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    await expect(byTestId(h.sidepanel, 'speed-value')).toHaveText('10,000 WPM');
    await expect(byTestId(h.sidepanel, 'pace-readout')).toHaveText('10,000 WPM');

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 15_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(LIGHT_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expectNoErrorBanner(h.sidepanel);
  });

  test('keyboard lock blocks physical keys during countdown, typing and pause; lock off aborts', async () => {
    test.setTimeout(90_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: KEY_LOCK_TEXT,
      wpm: 60,
      countdownSec: 3,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    // Keyboard lock is on by default.
    await openSettings(h.sidepanel);
    await expect(byTestId(h.sidepanel, 'lock-keyboard-input')).toBeChecked();
    await closeSettings(h.sidepanel);

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPhase(h.sidepanel, 'countdown', { timeoutMs: 3_000 });
    expect(await hudPanelAttribute(h.fixture, 'data-keyboard-lock')).toBe('on');
    await expect(hudControl(h.fixture, 'hud-detail')).toContainText(/Field selected/i);
    await expect(hudControl(h.fixture, 'hud-detail')).toContainText(/countdown ends/i);

    // Physical keys during the countdown are swallowed and never abort it.
    await h.fixture.keyboard.press('q');
    await h.fixture.keyboard.press('Backspace');
    await h.fixture.keyboard.press('Enter');
    expect(await readFieldValue(h.fixture, '#target-input')).toBe('');
    expect(['countdown', 'active']).toContain((await readPhaseSnapshot(h.sidepanel)).phase);

    const partial = await waitForPartialTyping(h.fixture, '#target-input', KEY_LOCK_TEXT, {
      timeoutMs: 15_000,
    });
    expect(partial.length).toBeGreaterThan(0);
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });
    expect(await hudPanelAttribute(h.fixture, 'data-keyboard-lock')).toBe('on');
    await expect(hudControl(h.fixture, 'hud-detail')).toContainText(/Keyboard input is blocked/i);

    // Physical keys while active typing are blocked without aborting.
    await h.fixture.keyboard.press('q');
    await h.fixture.keyboard.press('z');
    await h.fixture.keyboard.press('Backspace');
    await h.fixture.waitForTimeout(200);
    const afterKeys = await readFieldValue(h.fixture, '#target-input');
    expect(KEY_LOCK_TEXT.startsWith(afterKeys)).toBe(true);
    expect(afterKeys).not.toContain('q');
    expect(afterKeys).not.toContain('z');
    expect(['active', 'paused']).toContain((await readPhaseSnapshot(h.sidepanel)).phase);

    // HUD controls stay usable under lock: pause, keys still blocked, Continue, Stop.
    const hudPause = hudControl(h.fixture, 'hud-pause');
    await hudPause.click();
    await waitForPhase(h.sidepanel, 'paused', { timeoutMs: 5_000 });
    await expect(hudPause).toHaveText('Continue');
    const frozen = await readFieldValue(h.fixture, '#target-input');
    await h.fixture.keyboard.press('q');
    await h.fixture.waitForTimeout(350);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(frozen);
    expect((await readPhaseSnapshot(h.sidepanel)).phase).toBe('paused');

    await hudPause.click();
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });
    await expect(hudPause).toHaveText('Pause');
    await hudControl(h.fixture, 'hud-stop').click();
    await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 5_000 });
    // A user Stop is never resumable.
    await expect(byTestId(h.sidepanel, 'resume-button')).toHaveCount(0);
    await expect(hudControl(h.fixture, 'hud-resume')).toBeHidden();
    await expect(byTestId(h.sidepanel, 'session-status-text')).toHaveText(
      'You stopped typing. The field was released.',
    );

    // Turn the lock off in Settings: the old abort-on-typing behaviour must return.
    await dismissStopped(h.sidepanel);
    await expect(byTestId(h.sidepanel, 'view-main')).toBeVisible();
    await h.fixture.locator('#target-input').fill('');
    await openSettings(h.sidepanel);
    await setCheckbox(h.sidepanel, 'lock-keyboard-input', false);
    await expect(byTestId(h.sidepanel, 'lock-keyboard-input')).not.toBeChecked();
    await closeSettings(h.sidepanel);
    await waitForPlan(h.sidepanel, KEY_LOCK_TEXT);
    await expect(byTestId(h.sidepanel, 'pick-button')).toBeEnabled();

    await startSession(h.sidepanel, h.fixture, '#target-input');
    const lockOffPartial = await waitForPartialTyping(h.fixture, '#target-input', KEY_LOCK_TEXT, {
      timeoutMs: 15_000,
    });
    expect(lockOffPartial.length).toBeGreaterThan(0);
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });
    expect(await hudPanelAttribute(h.fixture, 'data-keyboard-lock')).toBe('off');

    await h.fixture.keyboard.press('q');
    await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 5_000 });
    await expect(hudControl(h.fixture, 'hud-status')).toContainText(/stopped/i);
    const afterAbort = await readFieldValue(h.fixture, '#target-input');
    await h.fixture.waitForTimeout(500);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(afterAbort);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
  });

  test('safety-guard abort offers Continue and finishes the remaining text after re-checking', async () => {
    test.setTimeout(90_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: RESUME_TEXT,
      wpm: 120,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    await expect(byTestId(h.sidepanel, 'resume-button')).toHaveCount(0);

    await startSession(h.sidepanel, h.fixture, '#target-input');
    const partial = await waitForPartialTyping(h.fixture, '#target-input', RESUME_TEXT, {
      timeoutMs: 15_000,
    });
    expect(partial.length).toBeGreaterThan(0);
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });

    // Safety guard: moving focus away aborts with a recoverable snapshot.
    await h.fixture.locator('#other-input').focus();
    await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 5_000 });
    const stopped = await readFieldValue(h.fixture, '#target-input');
    expect(stopped.length).toBeGreaterThan(0);
    expect(stopped.length).toBeLessThan(RESUME_TEXT.length);
    expect(RESUME_TEXT.startsWith(stopped)).toBe(true);

    // The stopped view explains the reason and offers an explicit Continue.
    const stoppedView = byTestId(h.sidepanel, 'view-aborted');
    await expect(stoppedView).toBeVisible();
    await expect(byTestId(h.sidepanel, 'text-input')).toHaveCount(0);
    await expect(byTestId(h.sidepanel, 'session-status-text')).toContainText(/focus moved away/i);
    await expect(stoppedView).toContainText(/Continue re-checks the same field/i);
    const panelResume = byTestId(h.sidepanel, 'resume-button');
    await expect(panelResume).toBeVisible();
    await expect(panelResume).toBeEnabled();
    const hudResume = hudControl(h.fixture, 'hud-resume');
    await expect(hudResume).toBeVisible();
    await expect(hudResume).toHaveText('Continue');
    await expect(hudControl(h.fixture, 'hud-detail')).toContainText(/Click Continue/i);

    // Nothing types while aborted; Continue is never automatic.
    await h.fixture.waitForTimeout(500);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(stopped);
    expect((await readPhaseSnapshot(h.sidepanel)).phase).toBe('aborted');

    // Restore focus to the exact same field and caret at the typed prefix end.
    await h.fixture.locator('#target-input').evaluate((element) => {
      const input = element as HTMLInputElement;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    expect(await h.fixture.evaluate(() => document.activeElement?.id ?? '')).toBe('target-input');

    await hudResume.click();
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 8_000 });
    await expect(hudResume).toBeHidden();
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(RESUME_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await expect(panelResume).toHaveCount(0);
    await expectNoErrorBanner(h.sidepanel);
  });

  test('Continue is refused safely when focus was not restored', async () => {
    test.setTimeout(60_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: RESUME_TEXT,
      wpm: 120,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPartialTyping(h.fixture, '#target-input', RESUME_TEXT, { timeoutMs: 15_000 });
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });
    await h.fixture.locator('#other-input').focus();
    await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 5_000 });

    const stopped = await readFieldValue(h.fixture, '#target-input');
    expect(stopped.length).toBeGreaterThan(0);
    expect(RESUME_TEXT.startsWith(stopped)).toBe(true);
    await expect(byTestId(h.sidepanel, 'resume-button')).toBeVisible();
    const hudResume = hudControl(h.fixture, 'hud-resume');
    await expect(hudResume).toBeVisible();

    // Continue while focus still sits in the other field: re-check fails.
    await hudResume.click();
    await expect(byTestId(h.sidepanel, 'resume-button')).toHaveCount(0);
    await expect(hudResume).toBeHidden();
    await expect(byTestId(h.sidepanel, 'session-status-text')).toContainText(/focus moved away/i);
    await expect(hudControl(h.fixture, 'hud-detail')).toContainText(/Dismiss to hide/i);

    expect(await readFieldValue(h.fixture, '#target-input')).toBe(stopped);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    await h.fixture.waitForTimeout(500);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(stopped);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    expect((await readPhaseSnapshot(h.sidepanel)).phase).toBe('aborted');
    await expectNoErrorBanner(h.sidepanel);
  });

  test('Continue is refused safely when the locked value was modified', async () => {
    test.setTimeout(60_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: RESUME_TEXT,
      wpm: 120,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPartialTyping(h.fixture, '#target-input', RESUME_TEXT, { timeoutMs: 15_000 });
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });
    await h.fixture.locator('#other-input').focus();
    await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 5_000 });

    const stopped = await readFieldValue(h.fixture, '#target-input');
    expect(stopped.length).toBeGreaterThan(0);
    expect(RESUME_TEXT.startsWith(stopped)).toBe(true);
    await expect(byTestId(h.sidepanel, 'resume-button')).toBeVisible();

    // Restore focus and caret, but tamper with the value outside Typegait.
    await h.fixture.locator('#target-input').evaluate((element, suffix) => {
      const input = element as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter) setter.call(input, input.value + suffix);
      else input.value += suffix;
      input.focus();
      const end = input.value.length;
      input.setSelectionRange(end, end);
    }, '!');
    const tampered = `${stopped}!`;
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(tampered);

    // The panel's Continue is clicked via the DOM so the fixture keeps focus.
    await clickInBackground(h.sidepanel, 'resume-button');
    await expect(byTestId(h.sidepanel, 'resume-button')).toHaveCount(0);
    await expect(hudControl(h.fixture, 'hud-resume')).toBeHidden();
    // The stopped view now surfaces the content script's exact verification reason.
    await expect(byTestId(h.sidepanel, 'session-status-text')).toContainText(
      /modified outside Typegait/i,
    );
    await expect(hudControl(h.fixture, 'hud-detail')).toContainText(/Dismiss to hide/i);

    // Refused safely: no edits land and the session stays aborted.
    await h.fixture.waitForTimeout(600);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(tampered);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    expect((await readPhaseSnapshot(h.sidepanel)).phase).toBe('aborted');
    await expectNoErrorBanner(h.sidepanel);
  });

  test('live session shows only progress, time left, Pause and Stop in the running view', async () => {
    test.setTimeout(60_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: RESUME_TEXT,
      wpm: 120,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    const app = h.sidepanel.locator('div.app');
    await expect(app).toHaveAttribute('data-phase', 'idle');
    await expect(byTestId(h.sidepanel, 'view-main')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'text-input')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'plan-summary')).toBeVisible();

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPartialTyping(h.fixture, '#target-input', RESUME_TEXT, { timeoutMs: 15_000 });
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });

    // Live mode replaces the editor with the minimal running view.
    await expect(app).toHaveAttribute('data-phase', 'active');
    const runningView = byTestId(h.sidepanel, 'view-running');
    await expect(runningView).toBeVisible();
    await expect(byTestId(h.sidepanel, 'view-main')).toHaveCount(0);
    await expect(byTestId(h.sidepanel, 'text-input')).toHaveCount(0);
    await expect(byTestId(h.sidepanel, 'plan-summary')).toHaveCount(0);
    await expect(byTestId(h.sidepanel, 'settings-button')).toHaveCount(0);
    await expect(byTestId(h.sidepanel, 'progress-bar')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'progress-text')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'time-left')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'time-left')).toContainText(/left$/);
    // Exactly Pause and Stop: no speed trim, timeline, pins, seed, or text fields.
    const runningButtons = runningView.locator('button');
    await expect(runningButtons).toHaveCount(2);
    await expect(runningButtons.nth(0)).toHaveText('Pause');
    await expect(runningButtons.nth(1)).toHaveText('Stop');
    await expect(runningView.locator('input, textarea, select, a')).toHaveCount(0);

    // Paused is still the running view.
    const hudPause = hudControl(h.fixture, 'hud-pause');
    await hudPause.click();
    await waitForPhase(h.sidepanel, 'paused', { timeoutMs: 5_000 });
    await expect(app).toHaveAttribute('data-phase', 'paused');
    await expect(runningView).toBeVisible();
    await expect(byTestId(h.sidepanel, 'pause-button')).toHaveText('Continue');
    await expect(byTestId(h.sidepanel, 'time-left')).toContainText(/left$/);
    await expect(byTestId(h.sidepanel, 'text-input')).toHaveCount(0);

    await hudPause.click();
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });

    // Stopping shows the plain-language stopped view with no Continue for a user stop.
    await clickInBackground(h.sidepanel, 'stop-button');
    await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 5_000 });
    await expect(byTestId(h.sidepanel, 'view-aborted')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'session-status-text')).toHaveText(
      'You stopped typing. The field was released.',
    );
    await expect(byTestId(h.sidepanel, 'resume-button')).toHaveCount(0);
    await expect(byTestId(h.sidepanel, 'back-button')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'text-input')).toHaveCount(0);

    // Back dismisses the stopped view and HUD, restoring the main editor.
    await dismissStopped(h.sidepanel);
    await expect(app).toHaveAttribute('data-phase', 'idle');
    await expect(byTestId(h.sidepanel, 'view-main')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'text-input')).toHaveValue(RESUME_TEXT);
    await expect(byTestId(h.sidepanel, 'plan-summary')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'pick-button')).toBeEnabled();
    await expectNoErrorBanner(h.sidepanel);
  });
});
