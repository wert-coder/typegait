import { expect, test } from '@playwright/test';
import { findExtensionWorker, launchHarness, stopFixtureServer, type Harness } from './helpers';
import { byTestId, expectNoErrorBanner, setField, waitForPlan } from './ui';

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
});
