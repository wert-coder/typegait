// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hud, HUD_HOST_ID, hudDetailText, hudStatusText } from '../../src/content/hud';
import type { HudView } from '../../src/content/hud';
import { cleanupDom } from './helpers';

function view(overrides: Partial<HudView> = {}): HudView {
  return {
    phase: 'countdown',
    countdownRemainingMs: 3000,
    currentOpIndex: 0,
    planOpCount: 10,
    speedFactor: 1,
    ...overrides,
  };
}

function makeHud(): {
  hud: Hud;
  onTogglePause: ReturnType<typeof vi.fn>;
  onStop: ReturnType<typeof vi.fn>;
  onDismiss: ReturnType<typeof vi.fn>;
  onResume: ReturnType<typeof vi.fn>;
} {
  const onTogglePause = vi.fn();
  const onStop = vi.fn();
  const onDismiss = vi.fn();
  const onResume = vi.fn();
  const hud = new Hud({ onTogglePause, onStop, onDismiss, onResume });
  return { hud, onTogglePause, onStop, onDismiss, onResume };
}

function shadowQuery(hud: Hud, testId: string): HTMLElement {
  const el = hud.getShadowRoot()?.querySelector(`[data-testid="${testId}"]`);
  if (!el) throw new Error(`Missing HUD element ${testId}`);
  return el as HTMLElement;
}

beforeEach(() => {
  cleanupDom();
});

afterEach(() => {
  cleanupDom();
});

describe('status/detail formatting', () => {
  it('formats countdown with remaining whole seconds', () => {
    expect(hudStatusText(view({ phase: 'countdown', countdownRemainingMs: 3000 }))).toBe('Starting in 3…');
    expect(hudStatusText(view({ phase: 'countdown', countdownRemainingMs: 3001 }))).toBe('Starting in 4…');
    expect(hudStatusText(view({ phase: 'countdown', countdownRemainingMs: 2000 }))).toBe('Starting in 2…');
    expect(hudStatusText(view({ phase: 'countdown', countdownRemainingMs: 1 }))).toBe('Starting in 1…');
    expect(hudStatusText(view({ phase: 'countdown', countdownRemainingMs: 0 }))).toBe('Starting in 0…');
  });

  it('formats active, paused, completed, aborted and error states with generic labels', () => {
    const label = 'input[type=text]';
    expect(hudStatusText(view({ phase: 'active', targetLabel: label, currentOpIndex: 3 }))).toBe(
      `Typing ${label} · 3/10`,
    );
    expect(
      hudStatusText(view({ phase: 'active', targetLabel: label, currentOpIndex: 3, speedFactor: 1.5 })),
    ).toBe(`Typing ${label} · 3/10 · 1.5×`);
    expect(hudStatusText(view({ phase: 'paused', targetLabel: label, currentOpIndex: 4 }))).toBe(
      `Paused · ${label} · 4/10`,
    );
    expect(hudStatusText(view({ phase: 'completed', targetLabel: label, currentOpIndex: 10 }))).toBe(
      `Done · ${label} · 10/10`,
    );
    expect(
      hudStatusText(
        view({ phase: 'aborted', targetLabel: label, message: 'Focus moved away from the locked field.', reasonCode: 'focus-change' }),
      ),
    ).toBe(`Stopped: Focus moved away from the locked field. · ${label}`);
    expect(
      hudStatusText(view({ phase: 'error', message: 'Password fields are not supported.', reasonCode: 'unsupported-target' })),
    ).toBe('Error: Password fields are not supported.');
    expect(hudDetailText(view({ phase: 'paused', countdownRemainingMs: 1500 }))).toMatch(/Continue/i);
    expect(hudDetailText(view({ phase: 'paused', targetLabel: label }))).toMatch(/Continue/i);
    expect(hudDetailText(view({ phase: 'aborted', reasonCode: 'focus-change' }))).toContain('focus-change');
    expect(hudDetailText(view({ phase: 'aborted', reasonCode: 'focus-change' }))).not.toMatch(/Continue/);
    expect(
      hudDetailText(view({ phase: 'aborted', reasonCode: 'focus-change', resumable: true })),
    ).toMatch(/Continue/i);
    expect(hudDetailText(view({ phase: 'error', reasonCode: 'unsupported-target' }))).toContain('unsupported-target');
    expect(
      hudDetailText(view({ phase: 'active', targetLabel: label, keyboardLocked: true })),
    ).toMatch(/keyboard input is blocked/i);
    expect(
      hudDetailText(view({ phase: 'active', targetLabel: label, keyboardLocked: false })),
    ).not.toMatch(/keyboard input is blocked/i);
  });
});

describe('Hud shadow DOM', () => {
  it('mounts #typegait-hud-host with an open shadow root, fixed bottom-right and high z-index', () => {
    const { hud } = makeHud();
    hud.ensureMounted();
    const host = document.getElementById(HUD_HOST_ID) as HTMLDivElement;
    expect(host).not.toBeNull();
    expect(hud.getHost()).toBe(host);
    expect(host.shadowRoot).not.toBeNull();
    expect(hud.getShadowRoot()).toBe(host.shadowRoot);
    expect(hud.mounted).toBe(true);
    expect(host.style.position).toBe('fixed');
    expect(host.style.right).toBe('16px');
    expect(host.style.bottom).toBe('16px');
    expect(host.style.zIndex).toBe('2147483647');
    expect(host.style.pointerEvents).toBe('none');
    // The host itself must never be focusable.
    expect(host.hasAttribute('tabindex')).toBe(false);

    for (const testId of ['hud-status', 'hud-pause', 'hud-resume', 'hud-stop', 'hud-dismiss', 'hud-progress', 'hud']) {
      expect(shadowQuery(hud, testId), testId).toBeTruthy();
    }
    expect((shadowQuery(hud, 'hud-resume') as HTMLButtonElement).hidden).toBe(true);
    expect(shadowQuery(hud, 'hud-resume').textContent).toBe('Continue');
    const status = shadowQuery(hud, 'hud-status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('role')).toBe('status');
    for (const id of ['hud-pause', 'hud-resume', 'hud-stop', 'hud-dismiss']) {
      const btn = shadowQuery(hud, id) as HTMLButtonElement;
      expect(btn.tagName).toBe('BUTTON');
      expect(btn.type).toBe('button');
    }
    // Mounting must not move focus.
    expect(document.activeElement).toBe(document.body);
  });

  it('renders each phase and button states', () => {
    const { hud } = makeHud();
    const status = () => shadowQuery(hud, 'hud-status').textContent;
    const pause = () => shadowQuery(hud, 'hud-pause') as HTMLButtonElement;
    const stop = () => shadowQuery(hud, 'hud-stop') as HTMLButtonElement;
    const dismiss = () => shadowQuery(hud, 'hud-dismiss') as HTMLButtonElement;
    const progress = () => shadowQuery(hud, 'hud-progress');

    hud.update(view({ phase: 'countdown', countdownRemainingMs: 3000 }));
    expect(status()).toBe('Starting in 3…');
    expect(pause().disabled).toBe(false);
    expect(pause().textContent).toBe('Pause');
    expect(stop().disabled).toBe(false);
    expect(dismiss().hidden).toBe(true);
    expect(progress().getAttribute('aria-valuenow')).toBe('0');

    hud.update(view({ phase: 'countdown', countdownRemainingMs: 2000 }));
    expect(status()).toBe('Starting in 2…');

    hud.update(view({ phase: 'active', targetLabel: 'input[type=text]', currentOpIndex: 3 }));
    expect(status()).toBe('Typing input[type=text] · 3/10');
    expect(pause().disabled).toBe(false);
    expect(pause().textContent).toBe('Pause');
    expect(pause().getAttribute('aria-pressed')).toBe('false');
    expect(stop().disabled).toBe(false);
    expect(dismiss().hidden).toBe(true);
    expect(progress().getAttribute('aria-valuenow')).toBe('30');
    expect(shadowQuery(hud, 'hud').getAttribute('data-phase')).toBe('active');

    hud.update(view({ phase: 'paused', targetLabel: 'input[type=text]', currentOpIndex: 4 }));
    expect(status()).toBe('Paused · input[type=text] · 4/10');
    expect(pause().textContent).toBe('Continue');
    expect(pause().getAttribute('aria-pressed')).toBe('true');
    expect(pause().disabled).toBe(false);
    expect(stop().disabled).toBe(false);

    hud.update(view({ phase: 'paused', countdownRemainingMs: 1500 }));
    expect(status()).toBe('Paused before start');
    expect(pause().textContent).toBe('Continue');
    expect(pause().disabled).toBe(false);
    expect(shadowQuery(hud, 'hud-detail').textContent).toContain('Continue');

    hud.update(view({ phase: 'active', targetLabel: 'textarea', currentOpIndex: 5, speedFactor: 1.25 }));
    expect(status()).toBe('Typing textarea · 5/10 · 1.25×');

    hud.update(view({ phase: 'completed', targetLabel: 'textarea', currentOpIndex: 10 }));
    expect(status()).toBe('Done · textarea · 10/10');
    // Terminal states hide Pause/Stop; only Dismiss (and Continue when resumable) remains.
    expect(pause().hidden).toBe(true);
    expect(stop().hidden).toBe(true);
    expect(dismiss().hidden).toBe(false);
    expect(progress().getAttribute('aria-valuenow')).toBe('100');

    hud.update(
      view({
        phase: 'aborted',
        targetLabel: 'input[type=text]',
        currentOpIndex: 4,
        message: 'Focus moved away from the locked field.',
        reasonCode: 'focus-change',
      }),
    );
    expect(status()).toBe('Stopped: Focus moved away from the locked field. · input[type=text]');
    expect(shadowQuery(hud, 'hud').getAttribute('data-phase')).toBe('aborted');
    expect(shadowQuery(hud, 'hud').getAttribute('data-reason-code')).toBe('focus-change');
    expect(dismiss().hidden).toBe(false);
    expect(pause().hidden).toBe(true);
    expect(stop().hidden).toBe(true);
    expect(shadowQuery(hud, 'hud-detail').textContent).toContain('focus-change');

    hud.update(
      view({
        phase: 'error',
        message: 'Password fields are not supported.',
        reasonCode: 'unsupported-target',
      }),
    );
    expect(status()).toBe('Error: Password fields are not supported.');
    expect(shadowQuery(hud, 'hud').getAttribute('data-phase')).toBe('error');
    expect(dismiss().hidden).toBe(false);
  });

  it('prevents default on mousedown so HUD clicks never move focus', () => {
    const { hud, onTogglePause, onStop, onDismiss } = makeHud();
    hud.update(view({ phase: 'completed', targetLabel: 'textarea', currentOpIndex: 10 }));
    for (const id of ['hud-pause', 'hud-stop', 'hud-dismiss']) {
      const btn = shadowQuery(hud, id);
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
      btn.dispatchEvent(event);
      expect(event.defaultPrevented, id).toBe(true);
    }
    expect(onTogglePause).not.toHaveBeenCalled();
    expect(onStop).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('wires button clicks to the callbacks and stops propagation to the page', () => {
    const { hud, onTogglePause, onStop, onDismiss } = makeHud();
    hud.update(view({ phase: 'active', targetLabel: 'input[type=text]', currentOpIndex: 1 }));
    const pageClick = vi.fn();
    const pageMouseDown = vi.fn();
    document.addEventListener('click', pageClick);
    document.addEventListener('mousedown', pageMouseDown);
    try {
      const pause = shadowQuery(hud, 'hud-pause');
      const stop = shadowQuery(hud, 'hud-stop');
      const dismiss = shadowQuery(hud, 'hud-dismiss');

      pause.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true }));
      pause.click();
      stop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true }));
      stop.click();
      // Dismiss is only enabled once the session is terminal.
      hud.update(view({ phase: 'aborted', targetLabel: 'input[type=text]', currentOpIndex: 1, message: 'Stopped by user.', reasonCode: 'user' }));
      dismiss.click();

      expect(onTogglePause).toHaveBeenCalledTimes(1);
      expect(onStop).toHaveBeenCalledTimes(1);
      expect(onDismiss).toHaveBeenCalledTimes(1);
      expect(pageClick).not.toHaveBeenCalled();
      expect(pageMouseDown).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('click', pageClick);
      document.removeEventListener('mousedown', pageMouseDown);
    }
  });

  it('recognizes nodes and events inside the HUD shadow tree', () => {
    const { hud } = makeHud();
    hud.update(view({ phase: 'active', targetLabel: 'textarea', currentOpIndex: 1 }));
    const status = shadowQuery(hud, 'hud-status');
    const host = document.getElementById(HUD_HOST_ID)!;
    const outside = document.createElement('div');
    document.body.appendChild(outside);

    expect(hud.containsNode(status)).toBe(true);
    expect(hud.containsNode(status.firstChild)).toBe(true);
    expect(hud.containsNode(host)).toBe(true);
    expect(hud.containsNode(outside)).toBe(false);
    expect(hud.containsNode(null)).toBe(false);

    let seenByDocument: Event | null = null;
    const listener = (event: Event) => {
      seenByDocument = event;
    };
    document.addEventListener('click', listener);
    try {
      shadowQuery(hud, 'hud-pause').click();
      expect(seenByDocument).toBeNull(); // propagation stopped
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
      shadowQuery(hud, 'hud-pause').dispatchEvent(event);
      // The mousedown was stopped inside the HUD, so document did not see it either.
      expect(seenByDocument).toBeNull();
      expect(hud.containsEvent(event)).toBe(true);

      const outsideEvent = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
      outside.dispatchEvent(outsideEvent);
      expect(hud.containsEvent(outsideEvent)).toBe(false);
    } finally {
      document.removeEventListener('click', listener);
    }
  });

  it('hide() removes the host and update() remounts a fresh host', () => {
    const { hud } = makeHud();
    hud.update(view({ phase: 'active', targetLabel: 'textarea', currentOpIndex: 1 }));
    expect(document.getElementById(HUD_HOST_ID)).not.toBeNull();
    hud.hide();
    expect(document.getElementById(HUD_HOST_ID)).toBeNull();
    expect(hud.mounted).toBe(false);
    expect(hud.getHost()).toBeNull();

    hud.update(view({ phase: 'completed', targetLabel: 'textarea', currentOpIndex: 10 }));
    expect(document.getElementById(HUD_HOST_ID)).not.toBeNull();
    expect(shadowQuery(hud, 'hud-status').textContent).toBe('Done · textarea · 10/10');
  });

  it('ensureMounted() replaces a stale host element left in the page', () => {
    const stale = document.createElement('div');
    stale.id = HUD_HOST_ID;
    stale.textContent = 'stale';
    document.body.appendChild(stale);
    const { hud } = makeHud();
    hud.ensureMounted();
    const host = document.getElementById(HUD_HOST_ID);
    expect(host).not.toBe(stale);
    expect(stale.isConnected).toBe(false);
    expect(host?.shadowRoot).not.toBeNull();
  });

  it('host is appended to documentElement and survives body replacement checks', () => {
    const { hud } = makeHud();
    hud.ensureMounted();
    const host = document.getElementById(HUD_HOST_ID);
    expect(host?.parentElement).toBe(document.documentElement);
  });

  it('shows Continue only for a resumable safety-guard abort and wires it to onResume', () => {
    const { hud, onResume, onTogglePause } = makeHud();
    const resumeBtn = () => shadowQuery(hud, 'hud-resume') as HTMLButtonElement;
    const pauseBtn = () => shadowQuery(hud, 'hud-pause') as HTMLButtonElement;
    const dismissBtn = () => shadowQuery(hud, 'hud-dismiss') as HTMLButtonElement;

    hud.update(view({ phase: 'active', targetLabel: 'textarea', currentOpIndex: 2 }));
    expect(resumeBtn().hidden).toBe(true);
    expect(pauseBtn().disabled).toBe(false);
    expect(shadowQuery(hud, 'hud').getAttribute('data-keyboard-lock')).toBe('off');

    hud.update(
      view({
        phase: 'aborted',
        targetLabel: 'textarea',
        currentOpIndex: 2,
        message: 'Focus moved away from the locked field.',
        reasonCode: 'focus-change',
        resumable: true,
        keyboardLocked: false,
      }),
    );
    expect(resumeBtn().hidden).toBe(false);
    expect(resumeBtn().disabled).toBe(false);
    expect(resumeBtn().textContent).toBe('Continue');
    expect(pauseBtn().hidden).toBe(true);
    expect(dismissBtn().hidden).toBe(false);
    expect(shadowQuery(hud, 'hud').getAttribute('data-reason-code')).toBe('focus-change');

    const md = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
    resumeBtn().dispatchEvent(md);
    expect(md.defaultPrevented).toBe(true);
    resumeBtn().click();
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(onTogglePause).not.toHaveBeenCalled();

    // A plain (non-resumable) abort hides Continue again.
    hud.update(
      view({
        phase: 'aborted',
        targetLabel: 'textarea',
        currentOpIndex: 2,
        message: 'Stopped by user.',
        reasonCode: 'user',
      }),
    );
    expect(resumeBtn().hidden).toBe(true);
    expect(resumeBtn().disabled).toBe(true);
  });

  it('reflects an explicit theme on the panel and clears it when omitted', () => {
    const { hud } = makeHud();
    hud.update(view({ phase: 'active', targetLabel: 'input[type=text]', currentOpIndex: 1, theme: 'dark' }));
    expect(shadowQuery(hud, 'hud').getAttribute('data-theme')).toBe('dark');
    hud.update(view({ phase: 'active', targetLabel: 'input[type=text]', currentOpIndex: 1, theme: 'light' }));
    expect(shadowQuery(hud, 'hud').getAttribute('data-theme')).toBe('light');
    hud.update(view({ phase: 'active', targetLabel: 'input[type=text]', currentOpIndex: 1 }));
    expect(shadowQuery(hud, 'hud').hasAttribute('data-theme')).toBe(false);
  });

  it('marks keyboard-lock state on the panel and announces it in the status text', () => {
    const { hud } = makeHud();
    hud.update(view({ phase: 'active', targetLabel: 'input[type=text]', currentOpIndex: 1, keyboardLocked: true }));
    expect(shadowQuery(hud, 'hud').getAttribute('data-keyboard-lock')).toBe('on');
    expect(shadowQuery(hud, 'hud-detail').textContent).toMatch(/Keyboard input is blocked/i);
    expect(shadowQuery(hud, 'hud-status').textContent).toBe('Typing input[type=text] · 1/10');
    hud.update(view({ phase: 'paused', targetLabel: 'input[type=text]', currentOpIndex: 1, keyboardLocked: true }));
    expect(shadowQuery(hud, 'hud').getAttribute('data-keyboard-lock')).toBe('on');
    hud.update(view({ phase: 'aborted', targetLabel: 'input[type=text]', currentOpIndex: 1, keyboardLocked: false }));
    expect(shadowQuery(hud, 'hud').getAttribute('data-keyboard-lock')).toBe('off');
  });
});
