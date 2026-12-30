import { expect, test, type Page } from '@playwright/test';
import { launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  byTestId,
  closeSettings,
  openSettings,
  setCheckbox,
  setField,
  waitForPlan,
  wpmToSliderPosition,
} from './ui';

function readStorage(page: Page): Promise<{ local: Record<string, unknown>; session: Record<string, unknown> }> {
  return page.evaluate(async () => {
    const local = (await chrome.storage.local.get(null)) as Record<string, unknown>;
    const session = (await chrome.storage.session.get(null)) as Record<string, unknown>;
    return { local, session };
  });
}

test.describe('side panel persistence', () => {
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

  test('draft text and settings survive closing and reopening the panel', async () => {
    const h = harness!;
    const text = 'Draft survives closing the side panel.';
    const slider = wpmToSliderPosition(500);
    await setField(h.sidepanel, 'text-input', text);
    await setField(h.sidepanel, 'wpm-slider', slider);
    await openSettings(h.sidepanel);
    await setCheckbox(h.sidepanel, 'lock-keyboard-input', false);
    await byTestId(h.sidepanel, 'theme-dark').evaluate((element) => {
      (element as HTMLElement).click();
    });
    await expect(byTestId(h.sidepanel, 'lock-keyboard-input')).not.toBeChecked();
    await expect(byTestId(h.sidepanel, 'theme-dark')).toHaveAttribute('aria-checked', 'true');
    await expect(h.sidepanel.locator('html')).toHaveAttribute('data-theme', 'dark');
    await closeSettings(h.sidepanel);
    await waitForPlan(h.sidepanel, text);
    await expect(byTestId(h.sidepanel, 'speed-value')).toHaveText('500 WPM');

    // Settings live in storage.local (v2 schema); draft text lives only in storage.session.
    await expect
      .poll(
        async () => {
          const { local, session } = await readStorage(h.sidepanel);
          const settings = local['typegait.settings'] as
            | {
                version?: number;
                theme?: string;
                mode?: string;
                timingDraft?: {
                  mode?: string;
                  instant?: boolean;
                  targetWpm?: string;
                  lockKeyboard?: boolean;
                };
              }
            | undefined;
          return (
            settings?.version === 2 &&
            settings.theme === 'dark' &&
            settings.mode === 'fast' &&
            settings.timingDraft?.mode === 'wpm' &&
            settings.timingDraft?.instant === false &&
            settings.timingDraft?.targetWpm === '500' &&
            settings.timingDraft?.lockKeyboard === false &&
            session['typegait.draftText'] === text
          );
        },
        { timeout: 5_000 },
      )
      .toBe(true);

    const stored = await readStorage(h.sidepanel);
    expect(Object.keys(stored.local)).toEqual(['typegait.settings']);
    expect(Object.keys(stored.session)).toEqual(['typegait.draftText']);
    expect(stored.session['typegait.draftText']).toBe(text);
    // Pasted text never enters storage.local.
    expect(JSON.stringify(stored.local)).not.toContain(text);

    // Edit once more and close immediately: pagehide flushes the latest draft
    // and settings before the debounce fires.
    const finalText = 'Closed right after typing — flushed on pagehide.';
    await setField(h.sidepanel, 'text-input', finalText);
    await openSettings(h.sidepanel);
    await setCheckbox(h.sidepanel, 'lock-keyboard-input', true);
    await expect(byTestId(h.sidepanel, 'lock-keyboard-input')).toBeChecked();
    await h.sidepanel.close();

    const reopened = await h.context.newPage();
    await reopened.goto(`chrome-extension://${h.extensionId}/sidepanel.html`, {
      waitUntil: 'domcontentloaded',
    });
    await byTestId(reopened, 'text-input').waitFor({ state: 'visible', timeout: 15_000 });
    await expect.poll(() => byTestId(reopened, 'text-input').inputValue(), { timeout: 5_000 }).toBe(finalText);
    await expect(byTestId(reopened, 'wpm-slider')).toHaveValue(String(slider));
    await expect(byTestId(reopened, 'speed-value')).toHaveText('500 WPM');
    await expect(reopened.locator('html')).toHaveAttribute('data-theme', 'dark');
    await openSettings(reopened);
    await expect(byTestId(reopened, 'lock-keyboard-input')).toBeChecked();
    await expect(byTestId(reopened, 'theme-dark')).toHaveAttribute('aria-checked', 'true');
    await closeSettings(reopened);

    // Clearing the text removes the session draft too.
    await byTestId(reopened, 'clear-text-button').click();
    await expect(byTestId(reopened, 'text-input')).toHaveValue('');
    await expect
      .poll(
        async () => {
          const { session } = await readStorage(reopened);
          return session['typegait.draftText'] ?? null;
        },
        { timeout: 5_000 },
      )
      .toBeNull();
    await reopened.close();
  });
});
