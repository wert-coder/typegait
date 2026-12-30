import { expect, type Locator, type Page } from '@playwright/test';

export type Phase =
  | 'idle'
  | 'picking'
  | 'countdown'
  | 'active'
  | 'paused'
  | 'completed'
  | 'aborted'
  | 'error';
export type KnownPhase = Phase | 'unknown';

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Locates an element by its contract `data-testid`. */
export function byTestId(page: Page, testId: string): Locator {
  return page.locator(`[data-testid="${testId}"]`);
}

/**
 * Polls `probe` until `satisfied` returns true. Throws a diagnostic error with
 * the last observed value (or probe error) on timeout.
 */
export async function pollUntil<T>(
  label: string,
  probe: () => Promise<T>,
  satisfied: (value: T) => boolean,
  options: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const intervalMs = options.intervalMs ?? 60;
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  let hasLast = false;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      last = await probe();
      hasLast = true;
      lastError = undefined;
      if (satisfied(last)) return last;
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }
  const detail =
    lastError !== undefined && !hasLast
      ? `last error: ${String(lastError)}`
      : lastError !== undefined
        ? `last value: ${safeStringify(last)}; last error: ${String(lastError)}`
        : `last value: ${safeStringify(last)}`;
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label} (${detail})`);
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

// ---------------------------------------------------------------------------
// Session phase detection (side panel)
// ---------------------------------------------------------------------------

/**
 * Maps human-readable or attribute status hints to a session phase. Wording
 * of the status pill is not frozen by the contract, so match broadly.
 */
export function classifyPhase(hint: string): KnownPhase {
  const text = hint.replace(/[_-]+/g, ' ').trim();
  if (!text) return 'unknown';
  if (/\b(abort\w*|stopp?ed|stop|cancel\w*|halt\w*|interrupt\w*|terminat\w*|lock lost|ended)\b/i.test(text)) {
    return 'aborted';
  }
  if (/\b(error|errored|fail(ed|ure)?)\b/i.test(text)) return 'error';
  if (/\bpick(ing)?\b/i.test(text)) return 'picking';
  if (/\bpaus(ed|e|ing)\b/i.test(text)) return 'paused';
  if (/\b(countdown|counting|arming|armed|starting|prepar\w*)\b/i.test(text)) return 'countdown';
  if (/\b(active|typing|running|in progress)\b/i.test(text)) return 'active';
  if (/\b(complet\w*|done|finished|success\w*|typed)\b/i.test(text)) return 'completed';
  if (/\b(idle|ready|standby|waiting)\b/i.test(text)) return 'idle';
  return 'unknown';
}

export interface PhaseSnapshot {
  phase: KnownPhase;
  /** Visible status text (status-pill, or session-status-text as fallback). */
  text: string;
  /** All observed hints, in priority order (for failure diagnostics). */
  hints: string[];
  /** Visible error-banner text, empty when there is no visible error banner. */
  errorText: string;
}

/**
 * Reads the side panel's session phase without relying on a single UI detail:
 * checks data-phase/data-status/data-state attributes, the status pill's
 * class list/aria-label, its visible text, optional session-status-text, then
 * any other data-phase elements in the page.
 */
export async function readPhaseSnapshot(page: Page): Promise<PhaseSnapshot> {
  const raw = await page.evaluate(() => {
    const visibleText = (el: Element | null): string => {
      if (!el) return '';
      const html = el as HTMLElement;
      if (typeof html.checkVisibility === 'function' && !html.checkVisibility()) return '';
      const style = window.getComputedStyle(html);
      if (style.display === 'none' || style.visibility === 'hidden') return '';
      return (html.innerText || html.textContent || '').replace(/\s+/g, ' ').trim();
    };

    const phaseAttrs = ['data-phase', 'data-status', 'data-state'];
    const pill = document.querySelector('[data-testid="status-pill"]');
    const alt = document.querySelector('[data-testid="session-status-text"]');
    const errorBanner = document.querySelector('[data-testid="error-banner"]');
    const hints: string[] = [];

    if (pill) {
      for (const attr of phaseAttrs) {
        const value = pill.getAttribute(attr);
        if (value) hints.push(value);
      }
      if (pill.classList.length > 0) hints.push(Array.from(pill.classList).join(' '));
      const ariaLabel = pill.getAttribute('aria-label');
      if (ariaLabel) hints.push(ariaLabel);
    }
    const pillText = visibleText(pill);
    if (pillText) hints.push(pillText);
    const altText = visibleText(alt);
    if (altText) hints.push(altText);

    for (const el of Array.from(document.querySelectorAll('[data-phase], [data-status], [data-state]'))) {
      if (el === pill) continue;
      for (const attr of phaseAttrs) {
        const value = el.getAttribute(attr);
        if (value) hints.push(value);
      }
    }

    return {
      hints,
      text: pillText || altText,
      errorText: visibleText(errorBanner),
    };
  });

  let phase: KnownPhase = 'unknown';
  for (const hint of raw.hints) {
    const candidate = classifyPhase(hint);
    if (candidate !== 'unknown') {
      phase = candidate;
      break;
    }
  }
  return { phase, text: raw.text, hints: raw.hints, errorText: raw.errorText };
}

export interface WaitForPhaseOptions {
  timeoutMs?: number;
  /** Poll interval in milliseconds. */
  pollMs?: number;
}

/** Waits until the side panel reports any of `expected` phases. */
export async function waitForPhase(
  page: Page,
  expected: Phase | Phase[],
  options: WaitForPhaseOptions = {},
): Promise<PhaseSnapshot> {
  const wanted = Array.isArray(expected) ? expected : [expected];
  const timeoutMs = options.timeoutMs ?? 20_000;
  return pollUntil(
    `side panel phase ${wanted.join(' or ')}`,
    () => readPhaseSnapshot(page),
    (snapshot) => wanted.includes(snapshot.phase as Phase),
    { timeoutMs, intervalMs: options.pollMs ?? 60 },
  ).catch(async (error: unknown) => {
    const last = await readPhaseSnapshot(page).catch(() => undefined);
    const detail = last
      ? ` [phase=${last.phase} text=${JSON.stringify(last.text)} hints=${JSON.stringify(last.hints)} error=${JSON.stringify(last.errorText)}]`
      : '';
    throw new Error(`${error instanceof Error ? error.message : String(error)}${detail}`);
  });
}

/** Waits until the side panel shows no error banner. */
export async function expectNoErrorBanner(page: Page): Promise<void> {
  const snapshot = await readPhaseSnapshot(page);
  expect(snapshot.errorText, 'unexpected side panel error banner').toBe('');
}

// ---------------------------------------------------------------------------
// Side panel form helpers
// ---------------------------------------------------------------------------

/**
 * Clicks a control through the page DOM without activating its tab, so the
 * fixture tab can stay frontmost while the side panel transitions.
 */
export async function clickInPanel(page: Page, testId: string): Promise<void> {
  const control = byTestId(page, testId);
  await control.waitFor({ state: 'attached', timeout: 10_000 });
  await control.evaluate((element) => {
    (element as HTMLElement).click();
  });
}

/** Opens any closed <details> ancestors so a tucked-away control becomes visible. */
export async function openAncestors(locator: Locator): Promise<void> {
  await locator
    .evaluate((element) => {
      let node: HTMLElement | null = element as HTMLElement;
      while (node) {
        const parentEl: HTMLElement | null = node.parentElement;
        if (parentEl && parentEl.tagName === 'DETAILS' && !(parentEl as HTMLDetailsElement).open) {
          (parentEl as HTMLDetailsElement).open = true;
        }
        node = parentEl;
      }
    })
    .catch(() => undefined);
}

/**
 * Sets a text/number/range control and dispatches input+change events. Uses
 * `fill()` when supported and falls back to the native value setter for range
 * inputs or other controls that reject `fill()`.
 */
export async function setField(page: Page, testId: string, value: string | number): Promise<void> {
  const locator = byTestId(page, testId);
  await openAncestors(locator);
  await locator.waitFor({ state: 'visible', timeout: 10_000 });
  const text = String(value);
  try {
    await locator.fill(text);
  } catch {
    await locator.evaluate((element, next) => {
      const input = element as HTMLInputElement | HTMLTextAreaElement;
      input.focus();
      const prototype =
        element instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      if (setter) setter.call(input, next);
      else input.value = next;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.blur();
    }, text);
  }
}

/** Checks or unchecks a checkbox through the DOM without activating its tab. */
export async function setCheckbox(page: Page, testId: string, checked: boolean): Promise<void> {
  const locator = byTestId(page, testId);
  await locator.waitFor({ state: 'attached', timeout: 10_000 });
  await locator.evaluate((element, wanted) => {
    const input = element as HTMLInputElement;
    if (input.checked !== wanted) input.click();
  }, checked);
}

// Mirrors src/sidepanel/lib/pace.ts (log slider over WPM_MIN..WPM_MAX).
const WPM_MIN = 10;
const WPM_MAX = 10_000;
const SLIDER_STEPS = 1000;

export function wpmToSliderPosition(wpm: number): number {
  const safe = Math.min(WPM_MAX, Math.max(WPM_MIN, wpm));
  return Math.round((Math.log(safe / WPM_MIN) / Math.log(WPM_MAX / WPM_MIN)) * SLIDER_STEPS);
}

export type PanelMode = 'natural' | 'fast' | 'instant';
export type PanelTypos = 'off' | 'few' | 'lots';

export interface PanelConfig {
  text: string;
  /** Main-screen pace mode (default leaves the current draft's mode). */
  mode?: PanelMode;
  /** Custom slider speed in WPM. Overrides `mode` with a custom pace. */
  wpm?: number;
  /** Main-screen typos preset. */
  typos?: PanelTypos;
  countdownSec?: number;
  mistakeRate?: number;
  rewriteRate?: number;
  pauseScale?: number;
  lockKeyboard?: boolean;
  theme?: 'system' | 'light' | 'dark';
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Polls `plan-summary` until it reflects the expected character and word
 * counts, the pick button is enabled and no error banner is visible. This
 * also waits out the plan debounce before the plan is ready to pick.
 */
export async function waitForPlan(page: Page, text: string, timeoutMs = 10_000): Promise<void> {
  const chars = text.length;
  const words = countWords(text);
  const charRe = new RegExp(
    `(?:\\b${chars}\\b[^\\d]{0,24}char)|(?:char[^\\d]{0,24}\\b${chars}\\b)`,
    'i',
  );
  const wordRe = new RegExp(
    `(?:\\b${words}\\b[^\\d]{0,24}word)|(?:word[^\\d]{0,24}\\b${words}\\b)`,
    'i',
  );
  try {
    await pollUntil(
      `plan-summary to show ${chars} chars and ${words} words with an enabled pick button`,
      async () => {
        const summary = (await byTestId(page, 'plan-summary').innerText().catch(() => ''))
          .replace(/\s+/g, ' ')
          .trim();
        const snapshot = await readPhaseSnapshot(page).catch(
          () => ({ errorText: '', text: '', hints: [], phase: 'unknown' }) as PhaseSnapshot,
        );
        const pickButton = byTestId(page, 'pick-button');
        const pickEnabled = (await pickButton.isEnabled().catch(() => false)) === true;
        return { summary, errorText: snapshot.errorText, pickEnabled };
      },
      (state) =>
        charRe.test(state.summary) &&
        wordRe.test(state.summary) &&
        state.errorText === '' &&
        state.pickEnabled,
      { timeoutMs, intervalMs: 80 },
    );
  } catch (error) {
    const summary = await byTestId(page, 'plan-summary')
      .innerText()
      .catch(() => '<missing>');
    const snapshot = await readPhaseSnapshot(page).catch(() => undefined);
    throw new Error(
      `${error instanceof Error ? error.message : String(error)} ` +
        `[summary=${JSON.stringify(summary)} errorBanner=${JSON.stringify(snapshot?.errorText ?? '')}]`,
    );
  }
}

/** Opens Settings from the main screen. */
export async function openSettings(page: Page): Promise<void> {
  await clickInPanel(page, 'settings-button');
  await byTestId(page, 'view-settings').waitFor({ state: 'visible', timeout: 10_000 });
}

/** Closes Settings and returns to the main screen. */
export async function closeSettings(page: Page): Promise<void> {
  await clickInPanel(page, 'settings-back-button');
  await byTestId(page, 'view-main').waitFor({ state: 'visible', timeout: 10_000 });
}

/** Leaves the completed view via Done and returns to the main screen. */
export async function dismissCompleted(page: Page): Promise<void> {
  await clickInPanel(page, 'done-button');
  await byTestId(page, 'view-main').waitFor({ state: 'visible', timeout: 10_000 });
}

/** Leaves the stopped/error view via Back and returns to the main screen. */
export async function dismissStopped(page: Page): Promise<void> {
  await clickInPanel(page, 'back-button');
  await byTestId(page, 'view-main').waitFor({ state: 'visible', timeout: 10_000 });
}

/** Opens Settings, applies any screen-only options, and returns to the main screen. */
async function applySettingsOptions(page: Page, config: PanelConfig): Promise<void> {
  const needsSettings =
    config.theme !== undefined ||
    config.countdownSec !== undefined ||
    config.lockKeyboard !== undefined ||
    config.mistakeRate !== undefined ||
    config.rewriteRate !== undefined ||
    config.pauseScale !== undefined;
  if (!needsSettings) return;

  await openSettings(page);
  if (config.theme !== undefined) await clickInPanel(page, `theme-${config.theme}`);
  if (config.countdownSec !== undefined) {
    await setField(page, 'countdown-input', config.countdownSec);
  }
  if (config.lockKeyboard !== undefined) {
    await setCheckbox(page, 'lock-keyboard-input', config.lockKeyboard);
  }
  if (config.mistakeRate !== undefined) {
    await setField(page, 'mistake-rate-input', config.mistakeRate);
  }
  if (config.rewriteRate !== undefined) {
    await setField(page, 'rewrite-rate-input', config.rewriteRate);
  }
  if (config.pauseScale !== undefined) {
    await setField(page, 'pause-scale-input', config.pauseScale);
  }
  await closeSettings(page);
}

/** Fills the side panel with a deterministic test configuration and waits for the plan. */
export async function configurePanel(page: Page, config: PanelConfig): Promise<void> {
  await applySettingsOptions(page, config);
  await setField(page, 'text-input', config.text);
  if (config.wpm !== undefined) {
    // Leave Instant (if active) so the speed slider is visible, then set it.
    await clickInPanel(page, 'mode-natural');
    await setField(page, 'wpm-slider', wpmToSliderPosition(config.wpm));
  } else if (config.mode !== undefined) {
    await clickInPanel(page, `mode-${config.mode}`);
  }
  if (config.typos !== undefined) await clickInPanel(page, `typos-${config.typos}`);
  await waitForPlan(page, config.text);
  await expect(byTestId(page, 'pick-button')).toBeEnabled();
  await expectNoErrorBanner(page);
}

/**
 * Clicks "Pick field & type" in the side panel, brings the fixture tab to the
 * front, and waits for the in-page field picker overlay to appear.
 */
export async function openPicker(sidepanel: Page, fixture: Page): Promise<void> {
  await clickInPanel(sidepanel, 'pick-button');
  await fixture.bringToFront();
  await fixture
    .locator('#typegait-picker-host')
    .waitFor({ state: 'attached', timeout: 10_000 });
  await byTestId(sidepanel, 'view-picking').waitFor({ state: 'visible', timeout: 5_000 });
}

/**
 * Starts a session through the Phase 2 picker: opens the picker, then clicks
 * the chosen field in the fixture. The countdown starts only after the pick.
 */
export async function startSession(
  sidepanel: Page,
  fixture: Page,
  targetSelector: string,
): Promise<void> {
  await openPicker(sidepanel, fixture);
  await fixture.locator(targetSelector).click();
  await fixture
    .locator('#typegait-picker-host')
    .waitFor({ state: 'detached', timeout: 5_000 });
}

/** Locates a control inside the in-page field picker's open Shadow DOM overlay. */
export function pickerControl(
  fixture: Page,
  testId: 'field-picker' | 'picker-banner' | 'picker-reason' | 'picker-highlight',
): Locator {
  return fixture.locator('#typegait-picker-host').locator(`[data-testid="${testId}"]`);
}

/** Waits until the picker root reports the given data-state. */
export async function waitForPickerState(
  fixture: Page,
  state: 'ready' | 'valid' | 'invalid',
): Promise<void> {
  await expect(pickerControl(fixture, 'field-picker')).toHaveAttribute('data-state', state);
}

/** Asserts the picker's invalid-field reason is visible and matches. */
export async function expectPickerReason(fixture: Page, pattern: RegExp): Promise<void> {
  const reason = pickerControl(fixture, 'picker-reason');
  await expect(reason).toBeVisible();
  await expect(reason).toContainText(pattern);
}

/** Asserts the picker banner text matches. */
export async function expectPickerBanner(fixture: Page, pattern: RegExp): Promise<void> {
  await expect(pickerControl(fixture, 'picker-banner')).toContainText(pattern);
}

/** Asserts the picker overlay is no longer mounted in the fixture page. */
export async function expectPickerGone(fixture: Page): Promise<void> {
  await expect(fixture.locator('#typegait-picker-host')).toHaveCount(0);
}

/** Reads a target field's current value (input/textarea value or textContent). */
export async function readFieldValue(fixture: Page, selector: string): Promise<string> {
  return fixture.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return '';
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
    return el.textContent ?? '';
  }, selector);
}

/** Waits until the target holds a non-empty, incomplete prefix of `fullText`. */
export async function waitForPartialTyping(
  fixture: Page,
  selector: string,
  fullText: string,
  options: { timeoutMs?: number } = {},
): Promise<string> {
  return pollUntil(
    `partial typing in ${selector}`,
    () => readFieldValue(fixture, selector),
    (value) => value.length > 0 && value.length < fullText.length && fullText.startsWith(value),
    { timeoutMs: options.timeoutMs ?? 15_000, intervalMs: 50 },
  );
}

/** Locates a control inside the content script's open Shadow DOM HUD. */
export function hudControl(
  fixture: Page,
  testId: 'hud-stop' | 'hud-pause' | 'hud-resume' | 'hud-status' | 'hud-detail' | 'hud-dismiss',
): Locator {
  return fixture.locator('#typegait-hud-host').locator(`[data-testid="${testId}"]`);
}

export { escapeRegExp };
