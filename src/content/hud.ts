import type { AbortReasonCode, SessionPhase } from '../shared/messages';

export interface HudView {
  phase: SessionPhase | 'idle';
  countdownRemainingMs: number;
  targetLabel?: string;
  currentOpIndex: number;
  planOpCount: number;
  speedFactor: number;
  message?: string;
  reasonCode?: AbortReasonCode;
  /** True after a safety-guard abort that can be re-verified and continued. */
  resumable?: boolean;
  /** True while physical keyboard input is blocked during the live session. */
  keyboardLocked?: boolean;
  /** Resolved side-panel theme; omitted falls back to prefers-color-scheme. */
  theme?: 'light' | 'dark';
}

export interface HudCallbacks {
  onTogglePause(): void;
  onStop(): void;
  onDismiss(): void;
  /** Explicit Continue after a safety-guard abort; never called automatically. */
  onResume?(): void;
}

export const HUD_HOST_ID = 'typegait-hud-host';

/**
 * Compact warm-neutral progress box. Deliberately tiny: status, a thin
 * progress line, one short detail line and the few controls the session needs.
 */
const HUD_CSS = `
:host { all: initial; }
.tg-hud {
  --tg-surface: #fffdf9;
  --tg-surface-2: #f6f0e7;
  --tg-ink: #2b2622;
  --tg-muted: #6b6055;
  --tg-border: rgba(74, 60, 46, 0.18);
  --tg-line: rgba(74, 60, 46, 0.10);
  --tg-accent: #bc4f2b;
  --tg-accent-hover: #a44323;
  --tg-accent-ink: #fffaf4;
  --tg-ok: #3f6f54;
  --tg-ok-soft: rgba(63, 111, 84, 0.15);
  --tg-warn: #c1872a;
  --tg-warn-soft: rgba(193, 135, 42, 0.16);
  --tg-danger: #b5453a;
  --tg-danger-soft: rgba(181, 69, 58, 0.12);
  --tg-shadow: 0 10px 28px rgba(62, 48, 34, 0.18), 0 1px 3px rgba(62, 48, 34, 0.10);
  pointer-events: auto;
  box-sizing: border-box;
  width: 268px;
  max-width: calc(100vw - 24px);
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--tg-border);
  background: var(--tg-surface);
  color: var(--tg-ink);
  font: 13px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  box-shadow: var(--tg-shadow);
  text-align: left;
  user-select: none;
  -webkit-user-select: none;
}
.tg-hud[data-theme="dark"] {
  --tg-surface: #211e1b;
  --tg-surface-2: #2a2622;
  --tg-ink: #f3ede5;
  --tg-muted: #c4b8a9;
  --tg-border: rgba(243, 237, 229, 0.16);
  --tg-line: rgba(243, 237, 229, 0.10);
  --tg-accent: #e8784f;
  --tg-accent-hover: #f28b64;
  --tg-accent-ink: #1b1512;
  --tg-ok: #7ec89f;
  --tg-ok-soft: rgba(126, 200, 159, 0.16);
  --tg-warn: #e2b45c;
  --tg-warn-soft: rgba(226, 180, 92, 0.16);
  --tg-danger: #f08a7e;
  --tg-danger-soft: rgba(240, 138, 126, 0.14);
  --tg-shadow: 0 14px 34px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.4);
}
@media (prefers-color-scheme: dark) {
  .tg-hud:not([data-theme="light"]) {
    --tg-surface: #211e1b;
    --tg-surface-2: #2a2622;
    --tg-ink: #f3ede5;
    --tg-muted: #c4b8a9;
    --tg-border: rgba(243, 237, 229, 0.16);
    --tg-line: rgba(243, 237, 229, 0.10);
    --tg-accent: #e8784f;
    --tg-accent-hover: #f28b64;
    --tg-accent-ink: #1b1512;
    --tg-ok: #7ec89f;
    --tg-ok-soft: rgba(126, 200, 159, 0.16);
    --tg-warn: #e2b45c;
    --tg-warn-soft: rgba(226, 180, 92, 0.16);
    --tg-danger: #f08a7e;
    --tg-danger-soft: rgba(240, 138, 126, 0.14);
    --tg-shadow: 0 14px 34px rgba(0, 0, 0, 0.5), 0 1px 3px rgba(0, 0, 0, 0.4);
  }
}
.tg-row { display: flex; align-items: flex-start; gap: 8px; }
.tg-dot {
  flex: 0 0 auto;
  width: 8px; height: 8px; margin-top: 4px;
  border-radius: 50%;
  background: var(--tg-warn);
  box-shadow: 0 0 0 3px var(--tg-warn-soft);
}
.tg-hud[data-phase="active"] .tg-dot,
.tg-hud[data-phase="completed"] .tg-dot { background: var(--tg-ok); box-shadow: 0 0 0 3px var(--tg-ok-soft); }
.tg-hud[data-phase="paused"] .tg-dot { background: var(--tg-warn); box-shadow: 0 0 0 3px var(--tg-warn-soft); }
.tg-hud[data-phase="aborted"] .tg-dot,
.tg-hud[data-phase="error"] .tg-dot { background: var(--tg-danger); box-shadow: 0 0 0 3px var(--tg-danger-soft); }
.tg-hud[data-keyboard-lock="on"] .tg-status::after {
  content: " · keys locked";
  font-weight: 500;
  color: var(--tg-muted);
}
.tg-status {
  flex: 1 1 auto;
  min-width: 0;
  font-weight: 650;
  font-size: 13px;
  letter-spacing: -0.005em;
  color: var(--tg-ink);
  overflow-wrap: anywhere;
}
.tg-progress {
  height: 5px; margin: 9px 0 7px;
  border-radius: 999px;
  background: var(--tg-line);
  overflow: hidden;
}
.tg-progress-fill {
  height: 100%; width: 0%;
  border-radius: inherit;
  background: var(--tg-accent);
  transition: width 80ms linear;
}
.tg-hud[data-phase="paused"] .tg-progress-fill { background: var(--tg-warn); }
.tg-hud[data-phase="completed"] .tg-progress-fill { background: var(--tg-ok); }
.tg-hud[data-phase="aborted"] .tg-progress-fill,
.tg-hud[data-phase="error"] .tg-progress-fill { background: var(--tg-danger); }
.tg-detail {
  font-size: 13px;
  line-height: 1.42;
  color: var(--tg-muted);
  overflow-wrap: anywhere;
}
.tg-actions {
  display: flex; align-items: center; gap: 6px;
  margin-top: 9px;
}
.tg-btn {
  appearance: none;
  font: inherit;
  font-size: 13px;
  font-weight: 650;
  line-height: 1.2;
  min-height: 30px;
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid var(--tg-border);
  background: var(--tg-surface-2);
  color: var(--tg-ink);
  cursor: pointer;
  transition: background-color 110ms ease, border-color 110ms ease;
}
.tg-btn:hover:not(:disabled) { border-color: var(--tg-border); filter: brightness(0.98); }
.tg-btn:focus-visible { outline: 2px solid var(--tg-accent); outline-offset: 2px; }
.tg-btn:disabled { opacity: 0.4; cursor: default; }
.tg-hud[data-phase="paused"] .tg-pause,
.tg-btn.tg-resume {
  background: var(--tg-accent);
  border-color: transparent;
  color: var(--tg-accent-ink);
}
.tg-hud[data-phase="paused"] .tg-pause:hover:not(:disabled),
.tg-btn.tg-resume:hover:not(:disabled) { background: var(--tg-accent-hover); filter: none; }
.tg-btn.tg-stop { color: var(--tg-danger); border-color: var(--tg-border); background: var(--tg-danger-soft); }
.tg-btn.tg-dismiss { margin-left: auto; }
[hidden] { display: none !important; }
@media (prefers-reduced-motion: reduce) {
  .tg-progress-fill, .tg-btn { transition: none; }
}
`;

function formatSpeed(factor: number): string {
  return `${Number(factor.toFixed(2))}×`;
}

function isTerminal(phase: HudView['phase']): boolean {
  return phase === 'completed' || phase === 'aborted' || phase === 'error';
}

export function hudStatusText(view: HudView): string {
  const idx = view.currentOpIndex;
  const total = view.planOpCount;
  const label = view.targetLabel;
  const speed = view.speedFactor !== 1 ? ` · ${formatSpeed(view.speedFactor)}` : '';
  switch (view.phase) {
    case 'countdown':
      return `Starting in ${Math.max(0, Math.ceil(view.countdownRemainingMs / 1000))}…`;
    case 'active':
      return `Typing${label ? ` ${label}` : ''} · ${idx}/${total}${speed}`;
    case 'paused':
      return label
        ? `Paused · ${label} · ${idx}/${total}${speed}`
        : `Paused before start${speed}`;
    case 'completed':
      return `Done${label ? ` · ${label}` : ''} · ${total}/${total}`;
    case 'aborted':
      return `Stopped${view.message ? `: ${view.message}` : ''}${label ? ` · ${label}` : ''}`;
    case 'error':
      return `Error${view.message ? `: ${view.message}` : ''}${label ? ` · ${label}` : ''}`;
    default:
      return '';
  }
}

export function hudDetailText(view: HudView): string {
  switch (view.phase) {
    case 'countdown':
      return 'Field selected. Typing starts when the countdown ends; Alt+Shift+X stops.';
    case 'active':
      return view.keyboardLocked
        ? 'Locked to this field. Keyboard input is blocked while running; Stop ends the session.'
        : 'Locked to this field. Any key press, focus change, or caret move stops the session.';
    case 'paused':
      return view.targetLabel
        ? 'Paused. Click Continue to resume typing, or Stop to end the session.'
        : 'Paused. Click Continue to resume the countdown, or Stop to cancel.';
    case 'completed':
      return 'Session complete. Dismiss to hide.';
    case 'aborted':
      return view.resumable
        ? `Reason: ${view.reasonCode ?? 'user'}. Click Continue to re-check the field and finish, or Dismiss.`
        : `Reason: ${view.reasonCode ?? 'user'}. Dismiss to hide.`;
    case 'error':
      return `Reason: ${view.reasonCode ?? 'error'}. Dismiss to hide.`;
    default:
      return '';
  }
}

function progressPercent(view: HudView): number {
  if (view.phase === 'completed') return 100;
  if (view.planOpCount <= 0) return 0;
  const clamped = Math.max(0, Math.min(view.currentOpIndex, view.planOpCount));
  return Math.round((clamped / view.planOpCount) * 100);
}

export class Hud {
  private host: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private statusEl: HTMLElement | null = null;
  private detailEl: HTMLElement | null = null;
  private pauseBtn: HTMLButtonElement | null = null;
  private resumeBtn: HTMLButtonElement | null = null;
  private stopBtn: HTMLButtonElement | null = null;
  private dismissBtn: HTMLButtonElement | null = null;
  private progressEl: HTMLElement | null = null;
  private progressFill: HTMLElement | null = null;
  private panel: HTMLElement | null = null;

  constructor(private readonly callbacks: HudCallbacks) {}

  get mounted(): boolean {
    return !!(this.host && this.host.isConnected);
  }

  getHost(): HTMLElement | null {
    return this.host;
  }

  getShadowRoot(): ShadowRoot | null {
    return this.shadow;
  }

  /** True when the node/event target lives inside the HUD shadow tree. */
  containsNode(node: Node | null | undefined): boolean {
    if (!node || !this.host) return false;
    if (node === this.host) return true;
    if (this.shadow) {
      const root = typeof node.getRootNode === 'function' ? node.getRootNode() : null;
      if (root === this.shadow) return true;
    }
    return this.host.contains(node);
  }

  containsEvent(event: Event): boolean {
    if (typeof event.composedPath === 'function') {
      const path = event.composedPath();
      if (this.host && path.includes(this.host)) return true;
      if (this.shadow && path.includes(this.shadow)) return true;
    }
    const target = event.target as Node | null;
    if (this.containsNode(target)) return true;
    const related = (event as FocusEvent).relatedTarget as Node | null | undefined;
    return this.containsNode(related);
  }

  ensureMounted(): void {
    if (this.host && this.host.isConnected) return;
    const doc = document;
    // Remove any stale host left behind by an earlier extension context.
    const stale = doc.getElementById(HUD_HOST_ID);
    if (stale) stale.remove();

    const host = doc.createElement('div');
    host.id = HUD_HOST_ID;
    host.setAttribute('data-typegait-hud', 'true');
    host.style.cssText =
      'all: initial; position: fixed !important; right: 16px !important; bottom: 16px !important;' +
      ' top: auto !important; left: auto !important; z-index: 2147483647 !important;' +
      ' display: block !important; visibility: visible !important; pointer-events: none !important;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = doc.createElement('style');
    style.textContent = HUD_CSS;
    shadow.appendChild(style);

    const panel = doc.createElement('div');
    panel.className = 'tg-hud';
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', 'Typegait session');
    panel.setAttribute('data-testid', 'hud');

    const row = doc.createElement('div');
    row.className = 'tg-row';
    const dot = doc.createElement('span');
    dot.className = 'tg-dot';
    dot.setAttribute('aria-hidden', 'true');
    const status = doc.createElement('span');
    status.className = 'tg-status';
    status.setAttribute('data-testid', 'hud-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('aria-atomic', 'true');
    row.append(dot, status);

    const progress = doc.createElement('div');
    progress.className = 'tg-progress';
    progress.setAttribute('data-testid', 'hud-progress');
    progress.setAttribute('role', 'progressbar');
    progress.setAttribute('aria-label', 'Typing progress');
    progress.setAttribute('aria-valuemin', '0');
    progress.setAttribute('aria-valuemax', '100');
    progress.setAttribute('aria-valuenow', '0');
    const fill = doc.createElement('div');
    fill.className = 'tg-progress-fill';
    progress.appendChild(fill);

    const detail = doc.createElement('div');
    detail.className = 'tg-detail';
    detail.setAttribute('data-testid', 'hud-detail');

    const actions = doc.createElement('div');
    actions.className = 'tg-actions';
    const pause = doc.createElement('button');
    pause.type = 'button';
    pause.className = 'tg-btn tg-pause';
    pause.setAttribute('data-testid', 'hud-pause');
    pause.setAttribute('aria-pressed', 'false');
    pause.textContent = 'Pause';
    const resume = doc.createElement('button');
    resume.type = 'button';
    resume.className = 'tg-btn tg-resume';
    resume.setAttribute('data-testid', 'hud-resume');
    resume.textContent = 'Continue';
    resume.title = 'Re-check the locked field and continue';
    resume.hidden = true;
    const stop = doc.createElement('button');
    stop.type = 'button';
    stop.className = 'tg-btn tg-stop';
    stop.setAttribute('data-testid', 'hud-stop');
    stop.textContent = 'Stop';
    const dismiss = doc.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'tg-btn tg-dismiss';
    dismiss.setAttribute('data-testid', 'hud-dismiss');
    dismiss.textContent = 'Dismiss';
    dismiss.hidden = true;
    actions.append(pause, resume, stop, dismiss);

    // Mousedown must never move DOM focus off the locked field.
    for (const btn of [pause, resume, stop, dismiss]) {
      btn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
    }
    pause.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.callbacks.onTogglePause();
    });
    resume.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.callbacks.onResume?.();
    });
    stop.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.callbacks.onStop();
    });
    dismiss.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.callbacks.onDismiss();
    });

    panel.append(row, progress, detail, actions);
    shadow.appendChild(panel);
    (doc.documentElement ?? doc.body).appendChild(host);

    this.host = host;
    this.shadow = shadow;
    this.panel = panel;
    this.statusEl = status;
    this.detailEl = detail;
    this.pauseBtn = pause;
    this.resumeBtn = resume;
    this.stopBtn = stop;
    this.dismissBtn = dismiss;
    this.progressEl = progress;
    this.progressFill = fill;
  }

  update(view: HudView): void {
    this.ensureMounted();
    if (!this.panel) return;
    const status = hudStatusText(view);
    const detail = hudDetailText(view);
    const pct = progressPercent(view);
    const terminal = isTerminal(view.phase);
    const canPause =
      view.phase === 'countdown' || view.phase === 'active' || view.phase === 'paused';
    const resumable = view.phase === 'aborted' && view.resumable === true;

    this.panel.setAttribute('data-phase', view.phase);
    if (view.theme) this.panel.setAttribute('data-theme', view.theme);
    else this.panel.removeAttribute('data-theme');
    this.panel.setAttribute('data-keyboard-lock', view.keyboardLocked ? 'on' : 'off');
    if (view.reasonCode) this.panel.setAttribute('data-reason-code', view.reasonCode);
    else this.panel.removeAttribute('data-reason-code');

    if (this.statusEl && this.statusEl.textContent !== status) this.statusEl.textContent = status;
    if (this.detailEl && this.detailEl.textContent !== detail) this.detailEl.textContent = detail;
    if (this.progressFill) this.progressFill.style.width = `${pct}%`;
    if (this.progressEl) this.progressEl.setAttribute('aria-valuenow', String(pct));

    if (this.pauseBtn) {
      const label = view.phase === 'paused' ? 'Continue' : 'Pause';
      if (this.pauseBtn.textContent !== label) this.pauseBtn.textContent = label;
      // Terminal states only offer Dismiss (and Continue when resumable).
      this.pauseBtn.hidden = terminal;
      this.pauseBtn.disabled = !canPause;
      this.pauseBtn.setAttribute('aria-pressed', view.phase === 'paused' ? 'true' : 'false');
      this.pauseBtn.setAttribute(
        'title',
        view.phase === 'paused' ? 'Continue the session' : 'Pause the session',
      );
    }
    if (this.resumeBtn) {
      this.resumeBtn.hidden = !resumable;
      this.resumeBtn.disabled = !resumable;
      this.resumeBtn.textContent = 'Continue';
    }
    if (this.stopBtn) {
      this.stopBtn.hidden = terminal;
      this.stopBtn.disabled = terminal || view.phase === 'idle';
    }
    if (this.dismissBtn) {
      this.dismissBtn.hidden = !terminal;
      this.dismissBtn.disabled = !terminal;
    }
  }

  hide(): void {
    if (this.host) {
      this.host.remove();
    }
    this.host = null;
    this.shadow = null;
    this.panel = null;
    this.statusEl = null;
    this.detailEl = null;
    this.pauseBtn = null;
    this.resumeBtn = null;
    this.stopBtn = null;
    this.dismissBtn = null;
    this.progressEl = null;
    this.progressFill = null;
  }
}
