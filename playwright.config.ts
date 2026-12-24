import { defineConfig } from '@playwright/test';

/**
 * E2E configuration for the Typegait browser extension.
 *
 * Tests launch their own Chromium persistent context (extensions cannot be
 * loaded into Playwright's default browser fixture), so no `use` browser
 * options are needed here. The runner still records `use.trace` for persistent
 * contexts; failure screenshots of the manually opened pages are captured by
 * the harness in `tests/e2e/helpers.ts`.
 */
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium' }],
});
