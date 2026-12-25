import { expect, test } from '@playwright/test';
import { findExtensionWorker, launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  byTestId,
  configurePanel,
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

    // Core controls from the side panel contract are visible.
    for (const testId of ['text-input', 'start-button', 'plan-summary', 'status-pill']) {
      await expect(byTestId(h.sidepanel, testId)).toBeVisible();
    }
    await expect(byTestId(h.sidepanel, 'error-banner')).toBeHidden();

    // Entering text updates the plan summary with character and word counts.
    const text = 'Hello world from Typegait'; // 25 chars, 4 words
    await setField(h.sidepanel, 'text-input', text);
    await waitForPlan(h.sidepanel, text);

    const summary = (await byTestId(h.sidepanel, 'plan-summary').innerText()).replace(/\s+/g, ' ');
    expect(summary).toMatch(/\b25\b/);
    expect(summary).toMatch(/\b4\b/);
    expect(summary).toMatch(/char/i);
    expect(summary).toMatch(/word/i);

    await expectNoErrorBanner(h.sidepanel);
    await expect(byTestId(h.sidepanel, 'start-button')).toBeEnabled();

    // Before starting, the status pill shows some non-empty idle/ready label.
    const statusText = (await byTestId(h.sidepanel, 'status-pill').innerText()).trim();
    expect(statusText.length).toBeGreaterThan(0);
  });

  test('toolbar popup surface is compact, collapses live, and exposes Instant', async () => {
    const h = harness!;

    const manifest = await h.sidepanel.evaluate(() => chrome.runtime.getManifest());
    expect(manifest.action?.default_popup).toBe('popup.html');
    expect(manifest.side_panel?.default_path).toBe('sidepanel.html');

    const popup = await h.context.newPage();
    await popup.setViewportSize({ width: 380, height: 600 });
    await popup.goto(`chrome-extension://${h.extensionId}/popup.html`, {
      waitUntil: 'domcontentloaded',
    });
    await byTestId(popup, 'text-input').waitFor({ state: 'visible', timeout: 15_000 });
    expect(await popup.locator('html').getAttribute('data-surface')).toBe('popup');

    const app = popup.locator('form.app');
    const idleBox = await app.boundingBox();
    expect(idleBox).not.toBeNull();
    expect(idleBox!.width).toBeCloseTo(380, 0);
    expect(idleBox!.height).toBeCloseTo(580, 0);

    const optionValues = await byTestId(popup, 'profile-select')
      .locator('option')
      .evaluateAll((nodes) => nodes.map((node) => (node as HTMLOptionElement).value));
    expect(optionValues).toContain('instant');

    const text = 'Instant popup check.'; // 20 chars, 3 words
    await configurePanel(popup, { text, seed: 7, profile: 'instant' });
    await expect(byTestId(popup, 'plan-instant')).toBeVisible();
    await expect(byTestId(popup, 'instant-hint')).toBeVisible();

    await startSession(popup, h.fixture, '#target-input');
    await waitForPhase(popup, 'countdown', { timeoutMs: 5_000 });
    await expect(app).toHaveAttribute('data-live', 'true');
    await expect(byTestId(popup, 'text-input')).toBeHidden();
    const liveBox = await app.boundingBox();
    expect(liveBox).not.toBeNull();
    expect(liveBox!.height).toBeLessThan(320);

    await waitForPhase(popup, 'completed', { timeoutMs: 10_000 });
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(text);
    await expect(app).toHaveAttribute('data-live', 'false');
    const doneBox = await app.boundingBox();
    expect(doneBox).not.toBeNull();
    expect(doneBox!.height).toBeCloseTo(580, 0);
    await popup.close();
  });
});
