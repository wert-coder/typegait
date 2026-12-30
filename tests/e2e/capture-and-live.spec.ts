import { expect, test, type Page } from '@playwright/test';
import { launchHarness, stopFixtureServer, type Harness } from './helpers';
import {
  byTestId,
  clickInPanel,
  configurePanel,
  delay,
  dismissCompleted,
  expectNoErrorBanner,
  expectPickerBanner,
  expectPickerGone,
  expectPickerReason,
  hudControl,
  openPicker,
  pickerControl,
  pollUntil,
  readFieldValue,
  readPhaseSnapshot,
  startSession,
  waitForPartialTyping,
  waitForPhase,
  waitForPickerState,
} from './ui';

// ASCII-only samples keep character counts and typed values deterministic.
const EXISTING_TEXT = 'Prefix and suffix stay exactly where they were.'; // 47 chars, 8 words
const REJECT_TEXT = 'Keep this plan clean for capture checks.'; // 40 chars, 7 words
const NEWLINE_TEXT = 'First line\nSecond line should be rejected.'; // 42 chars, 7 words
const LIVE_SPEED_TEXT =
  'Live speed changes shorten the remaining typing time without dropping one letter.'; // 81 chars, 12 words
const TAB_SWITCH_TEXT =
  'Switching away from the locked field while typing must keep going in the original tab and leave every other input completely untouched.'; // 142 chars, 21 words
const INSTANT_TEXT =
  'Instant mode should clear this whole passage in one burst, keeping every planned slip, backspace, correction and pause without waiting on a clock. It still guards the locked field; focus loss stops immediately, and explicit Continue picks up exactly where typing stopped. Switching tabs never interrupts the run.'; // 312 chars, 48 words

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

/**
 * While the picker is open, hovering and clicking an invalid field must leave
 * the session in `picking`, show the plain reason before anything starts, and
 * never mount the HUD or edit any field.
 */
async function expectPickerRejectsWithoutEdits(
  h: Harness,
  selector: string,
  reason: RegExp,
): Promise<void> {
  await h.fixture.locator(selector).hover();
  await waitForPickerState(h.fixture, 'invalid');
  await expectPickerReason(h.fixture, reason);

  await h.fixture.locator(selector).click();
  await waitForPickerState(h.fixture, 'invalid');
  await expectPickerReason(h.fixture, reason);
  await expect(pickerControl(h.fixture, 'field-picker')).toHaveAttribute('data-theme', 'light');

  // Still picking: no countdown started, no HUD mounted, no panel error view.
  await expect(byTestId(h.sidepanel, 'view-picking')).toBeVisible();
  expect((await readPhaseSnapshot(h.sidepanel)).phase).toBe('picking');
  await expect(h.fixture.locator('#typegait-hud-host')).toHaveCount(0);
  await expect(h.fixture.locator('#typegait-picker-host')).toHaveCount(1);

  await delay(350);
  expect(await readFixtureFields(h.fixture)).toEqual(UNTOUCHED_FIELDS);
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
      wpm: 150,
      countdownSec: 2,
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

  test('explains why a password field cannot be picked with zero edits, then types into a supported field', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: REJECT_TEXT,
      wpm: 140,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await openPicker(h.sidepanel, h.fixture);
    await expect(byTestId(h.sidepanel, 'view-picking')).toBeVisible();
    expect((await readPhaseSnapshot(h.sidepanel)).phase).toBe('picking');
    await expect(h.fixture.locator('#typegait-hud-host')).toHaveCount(0);

    await expectPickerRejectsWithoutEdits(h, '#password-input', /password fields are not supported/i);

    // Esc cancels the picker; the panel returns to idle with the plan intact.
    await h.fixture.keyboard.press('Escape');
    await expectPickerGone(h.fixture);
    await waitForPhase(h.sidepanel, 'idle', { timeoutMs: 5_000 });
    await expect(byTestId(h.sidepanel, 'view-main')).toBeVisible();
    await expectNoErrorBanner(h.sidepanel);

    // A fresh pick on a supported field starts the countdown and types normally.
    await startSession(h.sidepanel, h.fixture, '#target-input');
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 20_000 });
    expect(await readFixtureFields(h.fixture)).toEqual({
      ...UNTOUCHED_FIELDS,
      target: REJECT_TEXT,
    });
    await expectNoErrorBanner(h.sidepanel);
  });

  test('rejects unsupported targets (number input and non-editable element) in the picker with zero edits', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: REJECT_TEXT,
      wpm: 140,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await openPicker(h.sidepanel, h.fixture);
    await expectPickerBanner(h.fixture, /Click a text field/i);

    await expectPickerRejectsWithoutEdits(h, '#target-number', /unsupported input type "number"/i);

    // A focusable non-editable div is not a text field: the banner explains on click
    // and the picker stays ready for a valid field.
    await h.fixture.locator('#noneditable').hover();
    await waitForPickerState(h.fixture, 'ready');
    await expectPickerBanner(h.fixture, /Click a text field/i);
    await h.fixture.locator('#noneditable').click();
    await waitForPickerState(h.fixture, 'ready');
    await expectPickerBanner(h.fixture, /not a text field/i);
    await expect(pickerControl(h.fixture, 'picker-reason')).toBeHidden();
    await expect(byTestId(h.sidepanel, 'view-picking')).toBeVisible();
    expect((await readPhaseSnapshot(h.sidepanel)).phase).toBe('picking');
    await expect(h.fixture.locator('#typegait-hud-host')).toHaveCount(0);
    await delay(350);
    expect(await readFixtureFields(h.fixture)).toEqual(UNTOUCHED_FIELDS);

    // The panel's Cancel button also closes the picker and returns to idle.
    await clickInPanel(h.sidepanel, 'cancel-pick-button');
    await expectPickerGone(h.fixture);
    await waitForPhase(h.sidepanel, 'idle', { timeoutMs: 5_000 });
    await expect(byTestId(h.sidepanel, 'view-main')).toBeVisible();
    await expectNoErrorBanner(h.sidepanel);
  });

  test('rejects a plan containing newlines on a single-line input in the picker, then types it into the textarea', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: NEWLINE_TEXT,
      wpm: 140,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await openPicker(h.sidepanel, h.fixture);
    await expectPickerRejectsWithoutEdits(h, '#target-input', /line breaks/i);

    await h.fixture.keyboard.press('Escape');
    await expectPickerGone(h.fixture);
    await waitForPhase(h.sidepanel, 'idle', { timeoutMs: 5_000 });
    await expect(byTestId(h.sidepanel, 'view-main')).toBeVisible();

    // The same multiline plan is accepted by the textarea and typed exactly.
    await startSession(h.sidepanel, h.fixture, '#target-textarea');
    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    expect(await readFixtureFields(h.fixture)).toEqual({
      ...UNTOUCHED_FIELDS,
      textarea: NEWLINE_TEXT,
    });
    await expectNoErrorBanner(h.sidepanel);
  });

  test('running view shows advancing progress and remaining time, then completes with the exact text', async () => {
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: LIVE_SPEED_TEXT,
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

    const progressBar = byTestId(h.sidepanel, 'progress-bar');
    await expect(progressBar).toBeVisible();
    await expect(byTestId(h.sidepanel, 'progress-text')).toHaveText(/^\d+%$/);
    await expect(byTestId(h.sidepanel, 'time-left')).toContainText(/left$/);
    const initial = Number(await progressBar.getAttribute('aria-valuenow'));
    expect(Number.isFinite(initial)).toBe(true);
    expect(initial).toBeLessThan(100);

    // Progress advances while typing and the running view stays minimal.
    const advanced = await pollUntil(
      'typing progress to advance while active',
      async () => ({
        phase: (await readPhaseSnapshot(h.sidepanel)).phase,
        value: Number(await progressBar.getAttribute('aria-valuenow') ?? '-1'),
        percentText: ((await byTestId(h.sidepanel, 'progress-text').textContent()) ?? '').trim(),
      }),
      (state) =>
        state.phase === 'active' && state.value > initial && /^\d+%$/.test(state.percentText),
      { timeoutMs: 8_000, intervalMs: 100 },
    );
    expect(advanced.value).toBeGreaterThan(initial);

    await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    expect(await readFixtureFields(h.fixture)).toEqual({
      ...UNTOUCHED_FIELDS,
      target: LIVE_SPEED_TEXT,
    });
    await expectNoErrorBanner(h.sidepanel);
  });

  test('switching to the side-panel tab while active keeps typing to completion', async () => {
    test.setTimeout(60_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: TAB_SWITCH_TEXT,
      wpm: 180,
      countdownSec: 1,
      mistakeRate: 0,
      rewriteRate: 0,
    });

    await startSession(h.sidepanel, h.fixture, '#target-input');
    const partial = await waitForPartialTyping(h.fixture, '#target-input', TAB_SWITCH_TEXT, {
      timeoutMs: 15_000,
    });
    expect(partial.length).toBeGreaterThan(0);

    // Bringing the side panel tab to the front must not abort or pause the
    // session: typing persists in the original tab's locked field.
    await h.sidepanel.bringToFront();
    await delay(250);
    const snapshot = await readPhaseSnapshot(h.sidepanel);
    expect(snapshot.phase).not.toBe('aborted');
    expect(snapshot.phase).not.toBe('error');
    expect(snapshot.errorText).toBe('');
    await expect(hudControl(h.fixture, 'hud-status')).not.toContainText(/stopped/i);

    const grown = await pollUntil(
      'typing to continue while the side-panel tab is frontmost',
      () => readFieldValue(h.fixture, '#target-input'),
      (value) => value === TAB_SWITCH_TEXT || (value.length > partial.length && TAB_SWITCH_TEXT.startsWith(value)),
      { timeoutMs: 10_000, intervalMs: 50 },
    );
    expect(TAB_SWITCH_TEXT.startsWith(grown)).toBe(true);

    const completed = await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 25_000 });
    expect(completed.errorText).toBe('');
    expect(await readFixtureFields(h.fixture)).toEqual({
      ...UNTOUCHED_FIELDS,
      target: TAB_SWITCH_TEXT,
    });
    await expect(byTestId(h.sidepanel, 'view-completed')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'done-button')).toBeEnabled();
    await expect(byTestId(h.sidepanel, 'stop-button')).toHaveCount(0);
    await expectNoErrorBanner(h.sidepanel);
    await expect(hudControl(h.fixture, 'hud-status')).toContainText(/done/i);

    // Done returns to the main screen with the pick button ready again.
    await dismissCompleted(h.sidepanel);
    await expect(byTestId(h.sidepanel, 'view-main')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'pick-button')).toBeEnabled();

    // Return the fixture tab to the foreground before teardown.
    await h.fixture.bringToFront();
  });

  test('Instant mode types the full plan with the panel showing instant state', async () => {
    test.setTimeout(60_000);
    const h = harness!;
    await configurePanel(h.sidepanel, {
      text: INSTANT_TEXT,
      mode: 'instant',
      countdownSec: 1,
    });
    await expect(byTestId(h.sidepanel, 'mode-instant')).toHaveAttribute('aria-checked', 'true');
    await expect(byTestId(h.sidepanel, 'pace-readout')).toHaveText('Instant');
    await expect(byTestId(h.sidepanel, 'instant-hint')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'wpm-slider')).toHaveCount(0);
    const summary = (await byTestId(h.sidepanel, 'plan-summary').innerText()).replace(/\s+/g, ' ');
    expect(summary).toMatch(/\b48 words\b/i);
    expect(summary).toMatch(/\b312 characters\b/i);
    // The redesigned summary shows only word count, ETA and characters.
    expect(summary).not.toMatch(/WPM/i);
    expect(summary).not.toMatch(/mistakes?|rewinds?/i);

    const startedAt = Date.now();
    await startSession(h.sidepanel, h.fixture, '#target-input');
    const completed = await waitForPhase(h.sidepanel, 'completed', { timeoutMs: 15_000 });
    expect(completed.errorText).toBe('');
    expect(Date.now() - startedAt).toBeLessThan(10_000);
    expect(await readFixtureFields(h.fixture)).toEqual({
      ...UNTOUCHED_FIELDS,
      target: INSTANT_TEXT,
    });
    await expectNoErrorBanner(h.sidepanel);
    await expect(byTestId(h.sidepanel, 'view-completed')).toBeVisible();
    await expect(byTestId(h.sidepanel, 'done-button')).toBeEnabled();
    await expect(byTestId(h.sidepanel, 'stop-button')).toHaveCount(0);
    await expect(hudControl(h.fixture, 'hud-status')).toContainText(/done/i);
  });
});
