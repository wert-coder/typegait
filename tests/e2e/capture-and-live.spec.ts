import { expect, test, type Page } from '@playwright/test';
import { launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  byTestId,
  configurePanel,
  delay,
  expectNoErrorBanner,
  hudControl,
  pollUntil,
  readFieldValue,
  readPhaseSnapshot,
  setField,
  startSession,
  waitForPartialTyping,
  waitForPhase,
} from './ui';

// ASCII-only samples keep character counts and typed values deterministic.
const EXISTING_TEXT = 'Prefix and suffix stay exactly where they were.'; // 47 chars, 8 words
const REJECT_TEXT = 'Keep this plan clean for capture checks.'; // 40 chars, 7 words
const NEWLINE_TEXT = 'First line\nSecond line should be rejected.'; // 42 chars, 7 words
const LIVE_SPEED_TEXT =
  'Live speed changes shorten the remaining typing time without dropping one letter.'; // 81 chars, 12 words
const TAB_SWITCH_TEXT =
  'Switching away from the locked field while typing must immediately stop the session and leave every other input completely untouched.'; // 133 chars, 20 words

const INITIAL_TARGET_VALUE = 'ab';
const INITIAL_CARET_OFFSET = 1;
const NONEDITABLE_TEXT = 'Not editable';

interface FixtureFields {
  target: string;
  other: string;
  textarea: string;
  password: string;
  number: string;
  noneditable: string;
}

const UNTOUCHED_FIELDS: FixtureFields = {
  target: '',
  other: '',
  textarea: '',
  password: '',
  number: '',
  noneditable: NONEDITABLE_TEXT,
};

async function readFixtureFields(fixture: Page): Promise<FixtureFields> {
  return {
    target: await readFieldValue(fixture, '#target-input'),
    other: await readFieldValue(fixture, '#other-input'),
    textarea: await readFieldValue(fixture, '#target-textarea'),
    password: await readFieldValue(fixture, '#password-input'),
    number: await readFieldValue(fixture, '#target-number'),
    noneditable: await readFieldValue(fixture, '#noneditable'),
  };
}

async function focusTarget(fixture: Page, selector: string): Promise<void> {
  await fixture.locator(selector).evaluate((element) => {
    (element as HTMLElement).focus();
  });
}

/** Waits for a capture/preflight rejection in phase `error` with banner + HUD proof. */
async function expectCaptureRejected(h: Harness, bannerPattern: RegExp): Promise<void> {
  await waitForPhase(h.sidepanel, 'error', { timeoutMs: 10_000 });
  const banner = byTestId(h.sidepanel, 'error-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(bannerPattern);
  await expect(hudControl(h.fixture, 'hud-status')).toContainText(/error/i);
}

test.describe('capture guards and live session controls', () => {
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

  test('preserves existing prefix and suffix text when the caret sits mid-field', async () => {
    const h = harness!;
    await h.fixture.locator('#target-input').fill(INITIAL_TARGET_VALUE);

    await configurePanel(h.sidepanel, {
      text: EXISTING_TEXT,
      seed: 31,
      profile: 'average',
      wpm: 150,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');

    // Re-place the collapsed caret between the pre-existing characters while
    // the countdown is still running; capture happens when it ends.
    const caretState = await h.fixture.locator('#target-input').evaluate(
      (element, offset) => {
        const input = element as HTMLInputElement;
        input.focus();
        input.setSelectionRange(offset, offset);
        return {
          value: input.value,
          start: input.selectionStart,
          end: input.selectionEnd,
          focused: document.activeElement === input,
        };
      },
      INITIAL_CARET_OFFSET,
    );
    expect(caretState).toEqual({
      value: INITIAL_TARGET_VALUE,
      start: INITIAL_CARET_OFFSET,
      end: INITIAL_CARET_OFFSET,
      focused: true,
    });

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    const prefix = INITIAL_TARGET_VALUE.slice(0, INITIAL_CARET_OFFSET);
    const suffix = INITIAL_TARGET_VALUE.slice(INITIAL_CARET_OFFSET);
    expect(await readFixtureFields(h.fixture)).toEqual({
      ...UNTOUCHED_FIELDS,
      target: prefix + EXISTING_TEXT + suffix,
    });
    await expectNoErrorBanner(h.sidepanel);
  });

  test('rejects a focused password field in phase error with zero edits, then re-arms on a supported input', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: REJECT_TEXT,
      seed: 17,
      profile: 'average',
      wpm: 140,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#password-input');
    await focusTarget(h.fixture, '#password-input');
    await expectCaptureRejected(h, /password fields are not supported/i);

    await delay(350);
    expect(await readFixtureFields(h.fixture)).toEqual(UNTOUCHED_FIELDS);
    expect(await byTestId(h.sidepanel, 'start-button').isEnabled()).toBe(true);

    // A capture rejection is terminal but re-armable: a fresh session on a
    // supported field must clear the error and type normally.
    await h.sidepanel.bringToFront();
    await expect(byTestId(h.sidepanel, 'start-button')).toBeEnabled();
    await startSession(h.sidepanel, h.fixture, '#target-input');
    await focusTarget(h.fixture, '#target-input');

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 20_000 });
    expect(await readFixtureFields(h.fixture)).toEqual({
      ...UNTOUCHED_FIELDS,
      target: REJECT_TEXT,
    });
    await expectNoErrorBanner(h.sidepanel);
  });

  test('rejects unsupported targets (number input and non-editable element) at capture with zero edits', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: REJECT_TEXT,
      seed: 19,
      profile: 'average',
      wpm: 140,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-number');
    await focusTarget(h.fixture, '#target-number');
    await expectCaptureRejected(h, /unsupported input type "number"/i);

    await delay(350);
    expect(await readFixtureFields(h.fixture)).toEqual(UNTOUCHED_FIELDS);

    // Re-arm on a focusable non-editable div: it must also fail before any edit.
    await h.sidepanel.bringToFront();
    await expect(byTestId(h.sidepanel, 'start-button')).toBeEnabled();
    await startSession(h.sidepanel, h.fixture, '#noneditable');
    await focusTarget(h.fixture, '#noneditable');
    await expectCaptureRejected(h, /not a supported editable text field/i);

    await delay(350);
    expect(await readFixtureFields(h.fixture)).toEqual(UNTOUCHED_FIELDS);
  });

  test('rejects a plan containing newlines on a single-line input with zero edits', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: NEWLINE_TEXT,
      seed: 23,
      profile: 'average',
      wpm: 140,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await focusTarget(h.fixture, '#target-input');
    await expectCaptureRejected(h, /line breaks/i);

    await delay(350);
    expect(await readFixtureFields(h.fixture)).toEqual(UNTOUCHED_FIELDS);
  });

  test('live speed trim applies while active and still completes with the exact text', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: LIVE_SPEED_TEXT,
      seed: 29,
      profile: 'average',
      wpm: 90,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPartialTyping(h.fixture, '#target-input', LIVE_SPEED_TEXT, {
      timeoutMs: 15_000,
    });
    await waitForPhase(h.sidepanel, 'active', { timeoutMs: 5_000 });

    // Trim speed up to 1.5x mid-session. The side panel is a background tab at
    // this point; setField drives the range input without activating it.
    await setField(h.sidepanel, 'live-speed-input', 1.5);

    const applied = await pollUntil(
      'live speed 1.5x in the side panel and page HUD while active',
      async () => ({
        phase: (await readPhaseSnapshot(h.sidepanel)).phase,
        readout: ((await byTestId(h.sidepanel, 'live-speed-value').textContent()) ?? '').trim(),
        hud: ((await hudControl(h.fixture, 'hud-status').textContent()) ?? '').trim(),
      }),
      (state) =>
        state.phase === 'active' && /1\.50/.test(state.readout) && state.hud.includes('1.5'),
      { timeoutMs: 6_000, intervalMs: 50 },
    );
    expect(applied.hud).toContain('1.5');

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    expect(await readFixtureFields(h.fixture)).toEqual({
      ...UNTOUCHED_FIELDS,
      target: LIVE_SPEED_TEXT,
    });
    await expectNoErrorBanner(h.sidepanel);

    // The live speed readout returns to neutral once the session completes.
    const reset = await pollUntil(
      'live speed readout reset to 1.00x after completion',
      async () => ({
        readout: ((await byTestId(h.sidepanel, 'live-speed-value').textContent()) ?? '').trim(),
        slider: await byTestId(h.sidepanel, 'live-speed-input').inputValue(),
      }),
      (state) => state.readout.includes('1.00') && Number(state.slider) === 1,
      { timeoutMs: 5_000, intervalMs: 50 },
    );
    expect(reset.readout).toMatch(/1\.00/);
  });

  test('switching to the side-panel tab while active aborts the session and freezes the locked field', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: TAB_SWITCH_TEXT,
      seed: 37,
      profile: 'average',
      wpm: 55,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    const partial = await waitForPartialTyping(h.fixture, '#target-input', TAB_SWITCH_TEXT, {
      timeoutMs: 15_000,
    });
    expect(partial.length).toBeGreaterThan(0);

    // Background supervisor watches tab activation; making the side-panel tab
    // active removes focus from the locked fixture tab mid-session.
    await h.sidepanel.bringToFront();

    const aborted = await waitForPhase(h.sidepanel, 'aborted', { timeoutMs: 8_000 });
    expect(aborted.errorText).toBe('');
    await expect(hudControl(h.fixture, 'hud-status')).toContainText(/stopped/i);
    await expect(byTestId(h.sidepanel, 'start-button')).toBeEnabled();
    await expect(byTestId(h.sidepanel, 'stop-button')).toBeDisabled();

    // Allow any edit already in flight at the boundary to land, then confirm
    // the locked field freezes and no other field received anything.
    await delay(200);
    const settled = await readFieldValue(h.fixture, '#target-input');
    expect(settled.length).toBeGreaterThan(0);
    expect(settled.length).toBeLessThan(TAB_SWITCH_TEXT.length);
    expect(TAB_SWITCH_TEXT.startsWith(settled)).toBe(true);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');

    await delay(800);
    expect(await readFieldValue(h.fixture, '#target-input')).toBe(settled);
    expect(await readFieldValue(h.fixture, '#other-input')).toBe('');
    expect(await readFixtureFields(h.fixture)).toEqual({
      target: settled,
      other: '',
      textarea: '',
      password: '',
      number: '',
      noneditable: NONEDITABLE_TEXT,
    });

    // Return the fixture tab to the foreground before teardown.
    await h.fixture.bringToFront();
  });
});
