import { expect, test } from '@playwright/test';
import { findExtensionWorker, launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  byTestId,
  configurePanel,
  dismissCompleted,
  expectNoErrorBanner,
  readFieldValue,
  setField,
  startSession,
  waitForPhase,
  waitForPlan,
} from './ui';

test.describe('extension smoke', () => {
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

  test('service worker loads and side panel renders the manifest and a live plan summary', async () => {
    const h = harness!;

    // The background service worker for this extension is running.
    const worker = await findExtensionWorker(h.context, h.extensionId, 10_000);
    expect(worker, 'extension service worker should be registered').not.toBeNull();
    expect(worker!.url()).toContain(`chrome-extension://${h.extensionId}/`);

    // The side panel page is a real extension page for the Typegait manifest.
    const manifest = await h.sidepanel.evaluate(() => chrome.runtime.getManifest());
    expect(manifest.name).toBe('Typegait');
    expect(manifest.manifest_version).toBe(3);

    // Core controls from the Phase 2 main screen are visible.
    for (const testId of ['view-main', 'text-input', 'pick-button', 'plan-summary', 'status-pill', 'settings-button']) {
      await expect(byTestId(h.sidepanel, testId)).toBeVisible();
    }
    await expect(byTestId(h.sidepanel, 'error-banner')).toBeHidden();
    await expect(byTestId(h.sidepanel, 'pick-button')).toBeDisabled();

    // Entering text updates the plan summary with word count, ETA and character count.
    const text = 'Hello world from Typegait'; // 25 chars, 4 words
    await setField(h.sidepanel, 'text-input', text);
    await waitForPlan(h.sidepanel, text);

    const summary = (await byTestId(h.sidepanel, 'plan-summary').innerText()).replace(/\s+/g, ' ');
    expect(summary).toMatch(/\b25\b/);
    expect(summary).toMatch(/\b4\b/);
    expect(summary).toMatch(/char/i);
    expect(summary).toMatch(/word/i);
    await expect(byTestId(h.sidepanel, 'word-count')).toHaveText('4 words');
    await expect(byTestId(h.sidepanel, 'estimated-time')).toContainText(/~\d+:\d{2}/);

    await expectNoErrorBanner(h.sidepanel);
    await expect(byTestId(h.sidepanel, 'pick-button')).toBeEnabled();

    // Before starting, the status pill shows some non-empty idle/ready label.
    const statusText = (await byTestId(h.sidepanel, 'status-pill').innerText()).trim();
    expect(statusText.length).toBeGreaterThan(0);
  });

  test('side panel is the default action surface and the picker flow runs Instant from pick to Done', async () => {
    const h = harness!;

    const manifest = await h.sidepanel.evaluate(() => chrome.runtime.getManifest());
    expect(manifest.action?.default_popup).toBeUndefined();
    expect(manifest.side_panel?.default_path).toBe('sidepanel.html');

    // The background worker makes the toolbar action open the side panel
    // instead of a popup (which would close on the next page click).
    await expect
      .poll(
        () =>
          h.sidepanel.evaluate(async () => {
            const behavior = await chrome.sidePanel.getPanelBehavior();
            return behavior.openPanelOnActionClick === true;
          }),
        { timeout: 5_000 },
      )
      .toBe(true);

    // The main screen exposes the three pace modes; Instant hides the speed slider.
    for (const id of ['mode-natural', 'mode-fast', 'mode-instant']) {
      await expect(byTestId(h.sidepanel, id)).toBeVisible();
    }
    await expect(byTestId(h.sidepanel, 'wpm-slider')).toBeVisible();

    const text = 'Instant panel check.'; // 20 chars, 3 words
    await configurePanel(h.sidepanel, { text, mode: 'instant', countdownSec: 1 });
    await expect(byTestId(h.sidepanel, 'mode-instant')).toHaveAttribute('aria-checked', 'true');
    await expect(byTestId(h.sidepanel, 'pace-readout')).toHaveText('Instant');
    await expect(byTestId(h.sidepanel, 'instant-hint')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'wpm-slider')).toHaveCount(0);

    const app = h.sidepanel.locator('div.app');
    await expect(app).toHaveAttribute('data-phase', 'idle');

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPhase(h.sidepanel, 'countdown', { timeoutMs: 5_000 });
    await expect(app).toHaveAttribute('data-phase', 'countdown');
    await expect(byTestId(h.sidepanel, 'view-running')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'text-input')).toHaveCount(0);

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 10_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(text);
    await expect(app).toHaveAttribute('data-phase', 'completed');
    await expect(byTestId(h.sidepanel, 'view-completed')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'session-status-text')).toContainText(/Typed 20 characters/);
    // The main screen stays out of the way until Done is pressed.
    await expect(byTestId(h.sidepanel, 'text-input')).toHaveCount(0);

    await dismissCompleted(h.sidepanel);
    await expect(app).toHaveAttribute('data-phase', 'idle');
    await expect(byTestId(h.sidepanel, 'text-input')).toHaveValue(text);
    await expect(byTestId(h.sidepanel, 'pick-button')).toBeEnabled();
  });
});
