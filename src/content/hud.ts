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
}

export interface HudCallbacks {
  onTogglePause(): void;
  onStop(): void;
  onDismiss(): void;
}

export const HUD_HOST_ID = 'typegait-hud-host';

const HUD_CSS = `
:host { all: initial; }
.tg-hud {
  pointer-events: auto;
  box-sizing: border-box;
  width: 268px;
  max-width: calc(100vw - 24px);
  padding: 10px 12px 9px;
  border-radius: 10px;
  border: 1px solid rgba(15, 23, 42, 0.18);
  background: #ffffff;
  color: #0f172a;
  font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.22), 0 1px 3px rgba(15, 23, 42, 0.14);
  text-align: left;
  user-select: none;
  -webkit-user-select: none;
}
.tg-row { display: flex; align-items: flex-start; gap: 8px; }
.tg-dot {
  flex: 0 0 auto;
  width: 8px; height: 8px; margin-top: 5px;
  border-radius: 50%;
  background: #eab308;
}
.tg-hud[data-phase="active"] .tg-dot,
.tg-hud[data-phase="completed"] .tg-dot { background: #16a34a; }
.tg-hud[data-phase="paused"] .tg-dot { background: #f59e0b; }
.tg-hud[data-phase="aborted"] .tg-dot,
.tg-hud[data-phase="error"] .tg-dot { background: #dc2626; }
.tg-status {
  flex: 1 1 auto;
  min-width: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.tg-progress {
  height: 4px; margin: 8px 0 4px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.12);
  overflow: hidden;
}
.tg-progress-fill {
  height: 100%; width: 0%;
  border-radius: inherit;
  background: #16a34a;
  transition: width 80ms linear;
}
.tg-hud[data-phase="paused"] .tg-progress-fill { background: #f59e0b; }
.tg-hud[data-phase="aborted"] .tg-progress-fill,
.tg-hud[data-phase="error"] .tg-progress-fill { background: #dc2626; }
.tg-detail {
  margin-top: 4px;
  font-size: 11.5px;
  color: #475569;
  overflow-wrap: anywhere;
}
.tg-actions {
  display: flex; align-items: center; gap: 6px;
  margin-top: 9px;
}
.tg-btn {
  appearance: none;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
  padding: 5px 10px;
  border-radius: 6px;
  border: 1px solid rgba(15, 23, 42, 0.22);
  background: #f8fafc;
  color: #0f172a;
  cursor: pointer;
}
.tg-btn:hover:not(:disabled) { background: #eef2f7; }
.tg-btn:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
.tg-btn:disabled { opacity: 0.45; cursor: default; }
.tg-btn.tg-stop { color: #b91c1c; border-color: rgba(185, 28, 28, 0.35); }
.tg-btn.tg-dismiss { margin-left: auto; }
[hidden] { display: none !important; }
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
      return `Click a field… ${Math.max(0, Math.ceil(view.countdownRemainingMs / 1000))}`;
    case 'active':
      return `Typing${label ? ` ${label}` : ''} · ${idx}/${total}${speed}`;
    case 'paused':
      return `Paused${label ? ` · ${label}` : ''} · ${idx}/${total}${speed}`;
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
      return 'Click the field you want to type into.';
    case 'active':
      return 'Locked to this field. Any key press, focus change, or caret move stops the session.';
    case 'paused':
      return 'Paused. Resume to continue, or Stop to abort.';
    case 'completed':
      return 'Session complete. Dismiss to hide.';
    case 'aborted':
      return `Reason: ${view.reasonCode ?? 'user'}. Dismiss to hide.`;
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
    actions.append(pause, stop, dismiss);

    // Mousedown must never move DOM focus off the locked field.
    for (const btn of [pause, stop, dismiss]) {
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
    const live = view.phase === 'active' || view.phase === 'paused';

    this.panel.setAttribute('data-phase', view.phase);
    if (view.reasonCode) this.panel.setAttribute('data-reason-code', view.reasonCode);
    else this.panel.removeAttribute('data-reason-code');

    if (this.statusEl && this.statusEl.textContent !== status) this.statusEl.textContent = status;
    if (this.detailEl && this.detailEl.textContent !== detail) this.detailEl.textContent = detail;
    if (this.progressFill) this.progressFill.style.width = `${pct}%`;
    if (this.progressEl) this.progressEl.setAttribute('aria-valuenow', String(pct));

    if (this.pauseBtn) {
      const label = view.phase === 'paused' ? 'Resume' : 'Pause';
      if (this.pauseBtn.textContent !== label) this.pauseBtn.textContent = label;
      this.pauseBtn.disabled = !live;
      this.pauseBtn.setAttribute('aria-pressed', view.phase === 'paused' ? 'true' : 'false');
    }
    if (this.stopBtn) {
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
    this.stopBtn = null;
    this.dismissBtn = null;
    this.progressEl = null;
    this.progressFill = null;
  }
}
