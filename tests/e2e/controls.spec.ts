import { expect, test, type Page } from '@playwright/test';
import { launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  byTestId,
  configurePanel,
  expectNoErrorBanner,
  hudControl,
  readFieldValue,
  readPhaseSnapshot,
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

  test('Lightspeed preset reaches 6,000 WPM and custom speed reaches the 10,000 WPM ceiling', async () => {
    test.setTimeout(60_000);
    const h = harness!;

    // The preset exists above Warp and advertises the new fast speed.
    await expect(
      byTestId(h.sidepanel, 'profile-select').locator('option[value="lightspeed"]'),
    ).toContainText(/Lightspeed.*6,000 WPM/);

    await configurePanel(h.sidepanel, {
      text: LIGHT_TEXT,
      seed: 5,
      profile: 'lightspeed',
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    await expect(byTestId(h.sidepanel, 'wpm-input')).toHaveValue('6000');
    await expect
      .poll(async () => (await byTestId(h.sidepanel, 'plan-summary').innerText()).replace(/\s+/g, ' '))
      .toMatch(/6,?000\s*WPM/i);

    const startedAt = Date.now();
    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 15_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(LIGHT_TEXT);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    // Well over the old 2,000 WPM ceiling: ~0.2s active plus the 1s countdown.
    expect(Date.now() - startedAt).toBeLessThan(8_000);
    // Completing restores the full panel from the minimal live view.
    await expect(h.sidepanel.locator('form.app')).toHaveAttribute('data-live', 'false');
    await expect(byTestId(h.sidepanel, 'text-input')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'plan-summary')).toBeVisible();
    await expectNoErrorBanner(h.sidepanel);

    // Re-arm into a cleared field at the validated 10,000 WPM ceiling.
    await h.fixture.locator('#target-input').fill('');
    await configurePanel(h.sidepanel, {
      text: LIGHT_TEXT,
      seed: 5,
      profile: 'custom',
      wpm: 10000,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    await expect(byTestId(h.sidepanel, 'wpm-input')).toHaveValue('10000');
    await expect
      .poll(async () => (await byTestId(h.sidepanel, 'plan-summary').innerText()).replace(/\s+/g, ' '))
      .toMatch(/10,?000\s*WPM/i);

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
      seed: 11,
      profile: 'average',
      wpm: 60,
      countdownSec: 3,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    // Keyboard lock is on by default.
    await expect(byTestId(h.sidepanel, 'lock-keyboard-input')).toBeChecked();

    await startSession(h.sidepanel, h.fixture, '#target-input', 3_000);
    await waitForPhase(h.sidepanel, 'countdown', { timeoutMs: 3_000 });
    expect(await hudPanelAttribute(h.fixture, 'data-keyboard-lock')).toBe('on');
    await expect(hudControl(h.fixture, 'hud-detail')).toContainText(/Click the field/i);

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

    // Turn the lock off: the old abort-on-typing behaviour must return.
    await h.fixture.locator('#target-input').fill('');
    const lockToggle = byTestId(h.sidepanel, 'lock-keyboard-input');
    await lockToggle.evaluate((element) => {
      (element as HTMLInputElement).click();
    });
    await expect(lockToggle).not.toBeChecked();
    await waitForPlan(h.sidepanel, KEY_LOCK_TEXT);

    await startSession(h.sidepanel, h.fixture, '#target-input', 3_000);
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
      seed: 41,
      profile: 'average',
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

    // The full panel returns and both the panel and HUD offer an explicit Continue.
    await expect(h.sidepanel.locator('form.app')).toHaveAttribute('data-live', 'false');
    await expect(byTestId(h.sidepanel, 'text-input')).toBeVisible();
    const panelResume = byTestId(h.sidepanel, 'resume-button');
    await expect(panelResume).toBeVisible();
    await expect(panelResume).toBeEnabled();
    await expect(byTestId(h.sidepanel, 'session-status-text')).toContainText(/Continue/i);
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
      seed: 43,
      profile: 'average',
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
      seed: 47,
      profile: 'average',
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
    await expect(byTestId(h.sidepanel, 'session-status-text')).toContainText(
      /typed text did not match the plan/i,
    );
    await expect(hudControl(h.fixture, 'hud-detail')).toContainText(/Dismiss to hide/i);

    // Refused safely: no edits land and the session stays aborted.
    await h.fixture.waitForTimeout(600);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(tampered);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    expect((await readPhaseSnapshot(h.sidepanel)).phase).toBe('aborted');
    await expectNoErrorBanner(h.sidepanel);
  });

  test('live session collapses the panel to only its progress box, then restores it', async () => {
    test.setTimeout(60_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: RESUME_TEXT,
      seed: 53,
      profile: 'average',
      wpm: 120,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });
    const form = h.sidepanel.locator('form.app');
    const topbar = h.sidepanel.locator('.topbar');
    const workspace = h.sidepanel.locator('.workspace');
    await expect(form).toHaveAttribute('data-live', 'false');
    await expect(topbar).toBeVisible();
    await expect(workspace).toBeVisible();

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPartialTyping(h.fixture, '#target-input', RESUME_TEXT, { timeoutMs: 15_000 });
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });

    // Live mode keeps only the compact progress box in sight.
    await expect(form).toHaveAttribute('data-live', 'true');
    await expect(topbar).toBeHidden();
    await expect(workspace).toBeHidden();
    await expect(byTestId(h.sidepanel, 'text-input')).toBeHidden();
    await expect(byTestId(h.sidepanel, 'plan-summary')).toBeHidden();
    await expect(h.sidepanel.locator('.dock')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'status-pill')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'session-status-text')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'progress-bar')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'live-speed-input')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'live-speed-value')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'pause-button')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'stop-button')).toBeVisible();
    const box = await h.sidepanel.locator('.dock').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeLessThan(320);

    // Paused is still a live session: the panel stays collapsed.
    const hudPause = hudControl(h.fixture, 'hud-pause');
    await hudPause.click();
    await waitForPhase(h.sidepanel, 'paused', { timeoutMs: 5_000 });
    await expect(form).toHaveAttribute('data-live', 'true');
    await expect(workspace).toBeHidden();
    await expect(byTestId(h.sidepanel, 'pause-button')).toHaveText('Continue');
    await expect(byTestId(h.sidepanel, 'text-input')).toBeHidden();

    await hudPause.click();
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });

    // Stopping restores the full editor and hides the live-only speed trim.
    await clickInBackground(h.sidepanel, 'stop-button');
    await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 5_000 });
    await expect(form).toHaveAttribute('data-live', 'false');
    await expect(topbar).toBeVisible();
    await expect(workspace).toBeVisible();
    await expect(byTestId(h.sidepanel, 'text-input')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'plan-summary')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'live-speed-input')).toBeHidden();
    await expect(byTestId(h.sidepanel, 'resume-button')).toHaveCount(0);
    await expectNoErrorBanner(h.sidepanel);
  });
});
