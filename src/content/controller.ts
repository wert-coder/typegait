import type { Plan, PlanOp } from '../core/types';
import type {
  AbortMessage,
  AbortReasonCode,
  ArmMessage,
  PickCancelledMessage,
  PickMessage,
  PingResponse,
  SessionMetrics,
  SessionPhase,
  SessionState,
  SetSpeedMessage,
  StateMessage,
} from '../shared/messages';
import { createFieldAdapter } from './adapters';
import type { FieldAdapter } from './adapters';
import { TargetRejection, isElementVisible } from './dom';
import type { EditResult, FieldState, GuardFailure } from './types';
import { Hud } from './hud';
import type { HudView } from './hud';
import { FieldPicker, PICKER_HOST_ID, checkTarget } from './picker';
import type { TargetCheck } from './picker';
import { TimingScheduler, clampSpeedFactor } from './scheduler';
import { WorkerTimers } from './worker-timer';

/** Small settle delay between locking the target and executing the first op. */
export const INITIAL_SETTLE_MS = 50;
/** Throttled progress emission interval during countdown/active. */
export const PROGRESS_EMIT_INTERVAL_MS = 100;
/** Also emit progress after this many executed ops. */
export const PROGRESS_EMIT_EVERY_OPS = 3;
/** Countdown HUD refresh interval. */
export const COUNTDOWN_TICK_MS = 100;
/** Instant mode time slice before yielding to the event loop (ms). */
export const INSTANT_BATCH_MS = 8;
/** Fallback per-op cap inside one instant slice for very heavy fields. */
export const INSTANT_BATCH_MAX_OPS = 400;

export type ActivePhase = 'countdown' | 'active' | 'paused';
export type AnyPhase = SessionPhase | 'idle';

export interface ResumeResult {
  ok: boolean;
  phase: AnyPhase;
  error?: string;
  reasonCode?: AbortReasonCode;
  message?: string;
}

interface ResumeSnapshot {
  plan: Plan;
  ops: PlanOp[];
  planOpCount: number;
  currentOpIndex: number;
  lockedTarget: HTMLElement;
  adapter: FieldAdapter;
  expected: FieldState;
  targetLabel?: string;
  metrics: SessionMetrics;
  elapsedAccumMs: number;
  speedFactor: number;
}

/**
 * Yield to the event loop without timer throttling. Background tabs clamp
 * setTimeout to about once per second, but MessageChannel messages still run
 * promptly, so instant typing keeps flowing while another tab or window is in
 * front. Falls back to setTimeout(0) when MessageChannel is unavailable.
 */
export function yieldToMain(): Promise<void> {
  if (typeof MessageChannel === 'function') {
    return new Promise((resolve) => {
      let settled = false;
      const channel = new MessageChannel();
      const finish = (): void => {
        if (settled) return;
        settled = true;
        channel.port1.onmessage = null;
        try {
          channel.port1.close();
          channel.port2.close();
        } catch {
          /* ports may already be closed */
        }
        resolve();
      };
      channel.port1.onmessage = finish;
      channel.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function isRunningPhase(phase: AnyPhase): phase is ActivePhase {
  return phase === 'countdown' || phase === 'active' || phase === 'paused';
}

export function isTerminalPhase(phase: AnyPhase): boolean {
  return phase === 'completed' || phase === 'aborted' || phase === 'error';
}

const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'AltGraph',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'Fn',
  'FnLock',
  'OS',
  'Symbol',
  'SymbolLock',
  'Hyper',
  'Super',
]);

function emptyMetrics(): SessionMetrics {
  return { mistakesCorrected: 0, backspaces: 0, typedOps: 0 };
}

/** Alt+Shift+P / Alt+Shift+X belong to the extension commands. */
export function isExtensionCommandCombo(event: Pick<KeyboardEvent, 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'code' | 'key'>): boolean {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return false;
  if (event.code === 'KeyP' || event.code === 'KeyX') return true;
  const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
  return key === 'p' || key === 'x';
}

/** Which trusted keydowns abort the session while active/paused. */
export function isAbortingKeydown(
  event: Pick<KeyboardEvent, 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'code' | 'key'>,
): boolean {
  const key = typeof event.key === 'string' ? event.key : '';
  if (key === '' || MODIFIER_KEYS.has(key)) return false;
  if (isExtensionCommandCombo(event)) return false;
  if (key === 'Backspace' || key === 'Enter' || key === 'Tab' || key === 'Delete') return true;
  // Printable keys have single-character key values (letters, digits, punctuation, space).
  return key.length === 1;
}

/** True for pure modifier keys (and empty key values), which never type text. */
export function isModifierKey(key: string): boolean {
  return key === '' || MODIFIER_KEYS.has(key);
}

export function validateArmMessage(message: ArmMessage): string | null {
  if (!message || typeof message !== 'object') return 'Malformed arm message.';
  if (typeof message.sessionId !== 'string' || message.sessionId.length === 0) return 'Missing sessionId.';
  if (typeof message.countdownMs !== 'number' || !Number.isFinite(message.countdownMs) || message.countdownMs < 0) {
    return 'Invalid countdownMs.';
  }
  const plan = message.plan;
  if (!plan || typeof plan !== 'object') return 'Missing plan.';
  if (typeof plan.text !== 'string') return 'Plan text is missing.';
  if (!Array.isArray(plan.ops) || plan.ops.length === 0) return 'Plan has no operations.';
  for (const op of plan.ops) {
    if (!op || typeof op !== 'object') return 'Malformed plan operation.';
    if (typeof op.kind !== 'string') return 'Malformed plan operation.';
    if (typeof op.delayMs !== 'number' || !Number.isFinite(op.delayMs) || op.delayMs < 0) {
      return 'Malformed plan delay.';
    }
    if (op.kind === 'type') {
      if (typeof op.text !== 'string' || op.text.length === 0) return 'Malformed type operation.';
    } else if (op.kind !== 'backspace' && op.kind !== 'pause') {
      return 'Unknown plan operation kind.';
    }
  }
  return null;
}

function sendRuntimeMessage(message: StateMessage | PickCancelledMessage): void {
  try {
    const chromeApi = (globalThis as { chrome?: typeof chrome }).chrome;
    const runtime = chromeApi?.runtime as unknown as { sendMessage?: (msg: unknown) => unknown } | undefined;
    if (!runtime || typeof runtime.sendMessage !== 'function') return;
    const maybe = runtime.sendMessage.call(runtime, message);
    if (maybe && typeof (maybe as Promise<unknown>).then === 'function') {
      (maybe as Promise<unknown>).then(undefined, () => {
        /* side panel / extension page closed: ignore */
      });
    }
  } catch {
    /* extension context invalidated or no receiver */
  }
}

function mapAbortMessage(message: AbortMessage): { reasonCode: AbortReasonCode; message: string } {
  const reason = typeof message.reason === 'string' ? message.reason.trim() : '';
  const lower = reason.toLowerCase();
  if (lower === '') {
    return message.external === true
      ? { reasonCode: 'external', message: 'Stopped by Typegait.' }
      : { reasonCode: 'user', message: 'Stopped by user.' };
  }
  if (lower === 'user') return { reasonCode: 'user', message: 'Stopped by user.' };
  if (
    lower === 'tab-or-window-changed' ||
    lower === 'tab-changed' ||
    lower === 'tab-switch' ||
    lower === 'window-changed' ||
    lower === 'window-blur' ||
    /tab.*(chang|switch|clos)/.test(lower) ||
    /window.*(chang|focus|lost|blur)/.test(lower)
  ) {
    return { reasonCode: 'tab-or-window-changed', message: 'The active tab or window changed.' };
  }
  if (lower === 'navigation' || lower.includes('navigat')) {
    return { reasonCode: 'navigation', message: 'The page is navigating away.' };
  }
  if (lower === 'visibility-hidden' || lower.includes('hidden')) {
    return { reasonCode: 'visibility-hidden', message: 'The page became hidden.' };
  }
  if (lower === 'timeout') {
    return { reasonCode: 'timeout', message: 'The session timed out.' };
  }
  if (lower === 'external') {
    return { reasonCode: 'external', message: 'Stopped by Typegait.' };
  }
  if (lower === 'emergency shortcut' || lower === 'emergency' || message.external === true) {
    return { reasonCode: 'external', message: `Stopped by Typegait (${reason}).` };
  }
  return { reasonCode: 'user', message: 'Stopped by user.' };
}

export class ContentController {
  private phase: AnyPhase = 'idle';
  private sessionId = '';
  private plan: Plan | null = null;
  private ops: PlanOp[] = [];
  private planOpCount = 0;
  private currentOpIndex = 0;
  private countdownRemainingMs: number | undefined;
  private targetLabel: string | undefined;
  private speedFactor = 1;
  private elapsedAccumMs = 0;
  private activeSegmentStart: number | null = null;
  private message: string | undefined;
  private reasonCode: AbortReasonCode | undefined;
  private metrics: SessionMetrics = emptyMetrics();
  private lockedTarget: HTMLElement | null = null;
  /** Field selected in the picker; locked only after the countdown verifies it. */
  private pendingTarget: HTMLElement | null = null;
  private pendingCountdownMs = 0;
  private picker: FieldPicker | null = null;
  /** Resolved side-panel theme sent with the pick request; used by HUD/picker. */
  private hudTheme: 'light' | 'dark' | undefined;
  private adapter: FieldAdapter | null = null;
  private expected: FieldState | null = null;
  private scheduler: TimingScheduler | null = null;
  private generation = 0;
  /** Strictly increasing revision attached to every built SessionState. */
  private stateSeq = 0;
  private applying = false;
  /** True while a pause was requested during countdown, before any target lock. */
  private pausedBeforeLock = false;
  /**
   * Recovery snapshot kept only after a safety-guard abort. It holds the exact
   * target, adapter and expected field state so an explicit Continue can
   * re-verify everything before finishing the remaining ops. Never auto-resumed.
   */
  private resumeSnapshot: ResumeSnapshot | null = null;

  private countdownTimer: unknown | null = null;
  private countdownEndsAt = 0;
  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEmitAt = 0;
  private opsSinceEmit = 0;

  /** Deadlines routed through the background worker so hidden tabs stay on pace. */
  private readonly timers = new WorkerTimers();

  private observer: MutationObserver | null = null;
  private listenersAttached = false;

  private readonly hud: Hud;

  constructor() {
    this.hud = new Hud({
      onTogglePause: () => {
        this.togglePause();
      },
      onStop: () => {
        this.userAbort();
      },
      onDismiss: () => {
        this.dismissHud();
      },
      onResume: () => {
        this.resumeSession();
      },
    });
  }

  /* ---------------------------------------------------------------------- */
  /* Introspection                                                          */
  /* ---------------------------------------------------------------------- */

  getPhase(): AnyPhase {
    return this.phase;
  }

  isHudMounted(): boolean {
    return this.hud.mounted;
  }

  getHud(): Hud {
    return this.hud;
  }

  getState(): SessionState | null {
    if (this.phase === 'idle') return null;
    return this.buildState();
  }

  private now(): number {
    return Date.now();
  }

  /* ---------------------------------------------------------------------- */
  /* Message dispatch                                                       */
  /* ---------------------------------------------------------------------- */

  /**
   * Handle a chrome.runtime message. Responses are always synchronous, so the
   * listener returns false. Unknown messages are ignored (no response).
   */
  handleMessage(message: unknown, sendResponse: (response: unknown) => void): boolean {
    if (!message || typeof message !== 'object') return false;
    const type = (message as { type?: unknown }).type;
    switch (type) {
      case 'TG_PING':
        sendResponse(this.ping());
        return false;
      case 'TG_GET_STATE':
        sendResponse({ ok: true, state: this.getState() });
        return false;
      case 'TG_ARM':
        sendResponse(this.arm(message as ArmMessage));
        return false;
      case 'TG_PICK':
        sendResponse(this.pick(message as PickMessage));
        return false;
      case 'TG_CANCEL_PICK':
        sendResponse(this.cancelPick());
        return false;
      case 'TG_TOGGLE_PAUSE':
        sendResponse(this.handleTogglePauseMessage());
        return false;
      case 'TG_ABORT':
        sendResponse(this.handleAbortMessage(message as AbortMessage));
        return false;
      case 'TG_SET_SPEED':
        sendResponse(this.handleSetSpeedMessage(message as SetSpeedMessage));
        return false;
      case 'TG_DISMISS_HUD':
        sendResponse({ ok: true, dismissed: this.dismissHud(), phase: this.phase });
        return false;
      case 'TG_RESUME':
        sendResponse(this.resumeSession());
        return false;
      default:
        return false;
    }
  }

  ping(): PingResponse {
    return { ok: true, ready: true, phase: this.phase };
  }

  /* ---------------------------------------------------------------------- */
  /* Arm / countdown                                                        */
  /* ---------------------------------------------------------------------- */

  arm(message: ArmMessage): { ok: boolean; phase: AnyPhase; sessionId?: string; error?: string } {
    if (isRunningPhase(this.phase) || this.phase === 'picking') {
      // Never allow concurrent sessions; restate the current state.
      this.emitStateNow();
      return { ok: false, phase: this.phase, error: 'busy' };
    }
    const invalid = validateArmMessage(message);
    if (invalid) {
      return { ok: false, phase: this.phase, error: invalid };
    }

    this.teardownSession();
    this.adoptPlan(message.plan, message.sessionId);
    this.hudTheme = undefined;
    // Legacy arm flow: the target is captured from document.activeElement
    // when the countdown ends.
    this.beginCountdown(null, message.countdownMs);
    return { ok: true, phase: 'countdown', sessionId: this.sessionId };
  }

  /**
   * Enter the in-page picker. Nothing is focused, locked, or edited until the
   * user clicks a valid field; the countdown starts only after that pick.
   */
  pick(message: PickMessage): { ok: boolean; phase: AnyPhase; sessionId?: string; error?: string } {
    if (isRunningPhase(this.phase) || this.phase === 'picking') {
      this.emitStateNow();
      return { ok: false, phase: this.phase, error: 'busy' };
    }
    const invalid = validateArmMessage({
      type: 'TG_ARM',
      plan: message.plan,
      countdownMs: message.countdownMs,
      sessionId: message.sessionId,
    });
    if (invalid) {
      return { ok: false, phase: this.phase, error: invalid };
    }

    this.teardownSession();
    this.adoptPlan(message.plan, message.sessionId);
    this.hudTheme =
      message.theme === 'light' || message.theme === 'dark' ? message.theme : undefined;
    this.pendingCountdownMs = message.countdownMs;
    this.phase = 'picking';
    const picker = new FieldPicker({
      inspect: (target) => checkTarget(target, this.plan as Plan),
      onSelect: (target) => this.onPicked(target),
      onCancel: () => {
        this.cancelPick();
      },
      ...(this.hudTheme ? { theme: this.hudTheme } : {}),
    });
    this.picker = picker;
    picker.start();
    this.emitStateNow();
    return { ok: true, phase: 'picking', sessionId: this.sessionId };
  }

  /** Cancels the picker (side-panel Cancel or Esc) and returns to idle. */
  cancelPick(): { ok: boolean; phase: AnyPhase; sessionId?: string } {
    if (this.phase !== 'picking') return { ok: false, phase: this.phase };
    const sessionId = this.sessionId;
    this.teardownSession();
    this.phase = 'idle';
    this.sessionId = '';
    sendRuntimeMessage({ type: 'TG_PICK_CANCELLED', sessionId });
    return { ok: true, phase: 'idle', sessionId };
  }

  isPickerActive(): boolean {
    return this.picker !== null && this.picker.isActive;
  }

  private adoptPlan(plan: Plan, sessionId: string): void {
    this.sessionId = sessionId;
    this.plan = plan;
    this.ops = plan.ops;
    this.planOpCount = plan.ops.length;
    this.currentOpIndex = 0;
  }

  /**
   * Called by the picker once a valid field was clicked. Verifies the field is
   * still eligible, focused, and has a usable caret before starting the
   * countdown; on failure nothing starts and the picker explains why.
   */
  private onPicked(target: HTMLElement): TargetCheck {
    const plan = this.plan;
    if (this.phase !== 'picking' || !plan) {
      return { ok: false, reasonCode: 'error', message: 'The field picker is no longer active.' };
    }
    if (!target.isConnected) {
      return { ok: false, reasonCode: 'target-gone', message: 'The selected field was removed from the page.' };
    }
    const check = checkTarget(target, plan);
    if (!check.ok) return check;
    if (document.activeElement !== target) {
      try {
        target.focus({ preventScroll: true });
      } catch {
        /* fall through to the focus check */
      }
    }
    if (document.activeElement !== target) {
      return {
        ok: false,
        reasonCode: 'unsupported-target',
        message: 'This field could not be focused. Click inside it and try again.',
      };
    }
    try {
      const adapter = createFieldAdapter(target);
      // Clicking may have left a selection or an unreadable caret; verify now
      // so the picker can explain it before any countdown starts.
      adapter.capture();
      adapter.preflight(plan);
    } catch (error) {
      if (error instanceof TargetRejection) {
        return { ok: false, reasonCode: error.reasonCode, message: error.message };
      }
      return { ok: false, reasonCode: 'error', message: 'Could not inspect this field. Try another text box.' };
    }
    this.picker = null;
    this.beginCountdown(target, this.pendingCountdownMs);
    return { ok: true };
  }

  private stopPicker(): void {
    const picker = this.picker;
    this.picker = null;
    if (picker) picker.stop();
  }

  private beginCountdown(pendingTarget: HTMLElement | null, countdownMs: number): void {
    this.pendingTarget = pendingTarget;
    this.pendingCountdownMs = countdownMs;
    this.phase = 'countdown';
    this.speedFactor = 1;
    this.countdownRemainingMs = countdownMs;
    this.countdownEndsAt = this.now() + countdownMs;
    this.targetLabel = undefined;
    this.message = undefined;
    this.reasonCode = undefined;
    this.elapsedAccumMs = 0;
    this.activeSegmentStart = null;
    this.metrics = emptyMetrics();
    this.lastEmitAt = 0;
    this.opsSinceEmit = 0;
    this.pausedBeforeLock = false;
    this.scheduler = new TimingScheduler(() => this.now(), this.timers);

    this.attachSafetyListeners();
    this.startCountdown();
    this.updateHud();
    this.emitStateNow();
  }

  private startCountdown(): void {
    const gen = this.generation;
    const tick = (): void => {
      if (gen !== this.generation || this.phase !== 'countdown') return;
      const remaining = Math.max(0, this.countdownEndsAt - this.now());
      this.countdownRemainingMs = remaining;
      if (remaining <= 0) {
        this.countdownTimer = null;
        this.finishCountdown(gen);
        return;
      }
      this.updateHud();
      this.emitProgressThrottled();
      this.countdownTimer = this.timers.setTimeout(tick, Math.min(COUNTDOWN_TICK_MS, remaining));
    };
    const firstDelay = Math.max(0, Math.min(COUNTDOWN_TICK_MS, this.countdownEndsAt - this.now()));
    this.countdownTimer = this.timers.setTimeout(tick, firstDelay);
  }

  private finishCountdown(gen: number): void {
    if (gen !== this.generation || this.phase !== 'countdown') return;
    this.countdownRemainingMs = undefined;
    const picked = this.pendingTarget;
    const anchor = picked ?? (document.activeElement as HTMLElement | null);
    try {
      if (picked) {
        if (!picked.isConnected) {
          throw new TargetRejection('target-gone', 'The selected field was removed from the page.');
        }
        if (document.activeElement !== picked) {
          throw new TargetRejection(
            'focus-change',
            'Focus moved away from the selected field during the countdown. Nothing was typed.',
          );
        }
      }
      if (!anchor || anchor === document.body || anchor === document.documentElement) {
        throw new TargetRejection(
          'unsupported-target',
          'No editable text field is focused. Click a text input, textarea, or plain contenteditable field and try again.',
        );
      }
      if (this.isHudNode(anchor)) {
        throw new TargetRejection('unsupported-target', 'Fields inside the Typegait HUD cannot be locked.');
      }
      if (!isElementVisible(anchor)) {
        throw new TargetRejection('unsupported-target', 'The selected field is hidden or not rendered.');
      }
      const adapter = createFieldAdapter(anchor);
      const initial = adapter.capture();
      adapter.preflight(this.plan as Plan);
      // Lock established only after every validation passed.
      this.pendingTarget = null;
      this.pendingCountdownMs = 0;
      this.lockedTarget = anchor;
      this.adapter = adapter;
      this.expected = initial;
      this.targetLabel = adapter.label;
      this.phase = 'active';
      this.currentOpIndex = 0;
      this.elapsedAccumMs = 0;
      this.activeSegmentStart = this.now();
      this.updateHud();
      this.emitStateNow();
      void this.runSession(gen);
    } catch (error) {
      if (error instanceof TargetRejection) {
        this.abortSession(error.reasonCode, error.message, 'error');
      } else {
        this.abortSession('error', 'Could not lock the selected field.', 'error');
      }
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Active loop                                                            */
  /* ---------------------------------------------------------------------- */

  private isInstantPlan(): boolean {
    return this.plan?.timing?.instant === true;
  }

  private async runSession(gen: number, startIndex = 0): Promise<void> {
    if (this.isInstantPlan()) {
      await this.runInstantSession(gen, startIndex);
      return;
    }
    const scheduler = this.scheduler;
    const ops = this.ops;
    if (!scheduler) return;
    try {
      const settled = await scheduler.wait(INITIAL_SETTLE_MS, { pinned: true });
      if (settled === 'aborted' || gen !== this.generation || this.phase !== 'active') return;

      for (let index = startIndex; index < ops.length; index += 1) {
        if (!this.guardOrAbort(gen)) return;
        const op = ops[index];
        if (!op) return;

        const waited = await scheduler.wait(op.delayMs, { pinned: op.pinned === true });
        if (waited === 'aborted' || gen !== this.generation || this.phase !== 'active') return;

        // Immediately after every wait, and before executing the op: full guard.
        if (!this.guardOrAbort(gen)) return;

        if (!this.executeOp(gen, op)) return;

        if (gen !== this.generation || this.phase !== 'active') return;
        this.currentOpIndex = index + 1;
        this.updateHud();
        this.opsSinceEmit += 1;
        this.emitProgressThrottled();
      }

      if (gen !== this.generation || this.phase !== 'active') return;
      // Final verification before completing.
      if (!this.guardOrAbort(gen)) return;
      this.terminate('completed', undefined, 'Done');
    } catch {
      if (gen === this.generation && this.phase === 'active') {
        this.abortSession('error', 'Unexpected error while typing.');
      }
    }
  }

  /**
   * Execute one type/backspace op through the adapter with full guard,
   * verification and metrics. Returns false when the session must stop.
   * Pause ops have no DOM edit and return true.
   */
  private executeOp(gen: number, op: PlanOp): boolean {
    if (op.kind !== 'type' && op.kind !== 'backspace') return true;
    const adapter = this.adapter;
    const expected = this.expected;
    if (!adapter || !expected) {
      this.abortSession('lock-lost', 'The locked field is no longer available.');
      return false;
    }
    this.applying = true;
    let edit: EditResult;
    try {
      edit = op.kind === 'type' ? adapter.type(op.text, expected) : adapter.backspace(expected);
    } catch {
      edit = { ok: false, reasonCode: 'verification-failed', message: 'The edit could not be applied.' };
    } finally {
      this.applying = false;
    }
    if (gen !== this.generation || this.phase !== 'active') return false;
    if (!edit.ok) {
      this.abortWithRecovery('verification-failed', edit.message);
      return false;
    }
    this.expected = edit.state;
    if (op.kind === 'type') {
      this.metrics.typedOps += 1;
    } else {
      this.metrics.backspaces += 1;
      if (op.role === 'correction') this.metrics.mistakesCorrected += 1;
    }
    return true;
  }

  /**
   * Instant mode: run the complete deterministic plan (mistakes, rewinds,
   * pauses and guards included) with every op delay treated as zero. Work is
   * sliced into short batches and yields go through MessageChannel so a
   * background tab keeps typing at full speed while still handling Pause/Stop.
   */
  private async runInstantSession(gen: number, startIndex = 0): Promise<void> {
    const ops = this.ops;
    const clock = (): number =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    try {
      // Replace the timed initial settle with one non-throttled yield.
      await yieldToMain();
      if (gen !== this.generation || this.phase !== 'active') return;

      let index = startIndex;
      while (index < ops.length) {
        const batchStart = clock();
        let processed = 0;
        while (index < ops.length) {
          if (gen !== this.generation || this.phase !== 'active') return;
          if (!this.guardOrAbort(gen)) return;
          const op = ops[index];
          if (!op) return;
          if (!this.executeOp(gen, op)) return;
          if (gen !== this.generation || this.phase !== 'active') return;
          this.currentOpIndex = index + 1;
          index += 1;
          processed += 1;
          this.opsSinceEmit += 1;
          if (processed >= INSTANT_BATCH_MAX_OPS || clock() - batchStart >= INSTANT_BATCH_MS) break;
        }

        // Batch-level UI/state refresh only: DOM HUD per batch, state message
        // at most ~10 times per second. Timers are not used to pace typing.
        this.updateHud();
        if (index >= ops.length || this.now() - this.lastEmitAt >= PROGRESS_EMIT_INTERVAL_MS) {
          this.emitStateNow();
        }
        if (index >= ops.length) break;
        await yieldToMain();
        if (gen !== this.generation || this.phase !== 'active') return;
      }

      if (gen !== this.generation || this.phase !== 'active') return;
      if (!this.guardOrAbort(gen)) return;
      this.terminate('completed', undefined, 'Done');
    } catch {
      if (gen === this.generation && this.phase === 'active') {
        this.abortSession('error', 'Unexpected error while typing.');
      }
    }
  }

  private guardOrAbort(gen: number): boolean {
    if (gen !== this.generation || this.phase !== 'active') return false;
    const failure = this.guardLock();
    if (failure) {
      this.abortWithRecovery(failure.reasonCode, failure.message);
      return false;
    }
    return true;
  }

  /** Full safety-guard evaluation against the exact locked field and caret. */
  private guardLock(): GuardFailure | null {
    const target = this.lockedTarget;
    const adapter = this.adapter;
    const expected = this.expected;
    if (!target || !adapter || !expected) {
      return { reasonCode: 'lock-lost', message: 'The locked field is no longer available.' };
    }
    if (!target.isConnected) {
      return { reasonCode: 'target-gone', message: 'The locked field was removed from the page.' };
    }
    if (!isElementVisible(target)) {
      return { reasonCode: 'lock-lost', message: 'The locked field is no longer visible.' };
    }
    const editable = adapter.checkEditable();
    if (editable) return editable;
    if (document.activeElement !== target) {
      return { reasonCode: 'focus-change', message: 'Focus moved away from the locked field.' };
    }
    return adapter.verify(expected);
  }

  /* ---------------------------------------------------------------------- */
  /* Pause / resume / speed                                                 */
  /* ---------------------------------------------------------------------- */

  togglePause(): { ok: boolean; phase: AnyPhase; ignored?: boolean } {
    if (this.phase === 'countdown') {
      // Pause before a target is locked: freeze the countdown remainder. No
      // field is locked yet, so nothing needs re-verification when continuing.
      const remaining = Math.max(0, this.countdownEndsAt - this.now());
      if (this.countdownTimer !== null) {
        this.timers.clearTimeout(this.countdownTimer);
        this.countdownTimer = null;
      }
      this.countdownRemainingMs = remaining;
      this.pausedBeforeLock = true;
      this.phase = 'paused';
      this.updateHud();
      this.emitStateNow();
      return { ok: true, phase: 'paused' };
    }
    if (this.phase === 'active') {
      this.pauseActiveTiming();
      this.pausedBeforeLock = false;
      this.phase = 'paused';
      this.scheduler?.pause();
      this.updateHud();
      this.emitStateNow();
      return { ok: true, phase: 'paused' };
    }
    if (this.phase === 'paused') {
      if (this.pausedBeforeLock) {
        // Continue the countdown from its frozen remainder; capture still
        // happens only at countdown end, exactly like a fresh session.
        const remaining = Math.max(0, this.countdownRemainingMs ?? 0);
        this.pausedBeforeLock = false;
        this.phase = 'countdown';
        this.countdownRemainingMs = remaining;
        this.countdownEndsAt = this.now() + remaining;
        this.startCountdown();
        this.updateHud();
        this.emitStateNow();
        return { ok: true, phase: 'countdown' };
      }
      // Re-verify lock/caret before continuing.
      const failure = this.guardLock();
      if (failure) {
        this.abortWithRecovery(failure.reasonCode, failure.message);
        return { ok: false, phase: this.phase };
      }
      this.phase = 'active';
      this.activeSegmentStart = this.now();
      if (this.isInstantPlan()) {
        // The instant loop exits when paused; restart it from the next op
        // under a fresh generation so any stale yield cannot resume work.
        this.generation += 1;
        const gen = this.generation;
        this.updateHud();
        this.emitStateNow();
        void this.runSession(gen, this.currentOpIndex);
        return { ok: true, phase: 'active' };
      }
      this.scheduler?.resume();
      this.updateHud();
      this.emitStateNow();
      return { ok: true, phase: 'active' };
    }
    return { ok: false, phase: this.phase, ignored: true };
  }

  private handleTogglePauseMessage(): { ok: boolean; phase: AnyPhase; ignored?: boolean } {
    return this.togglePause();
  }

  setSpeed(factor: number): number {
    if (!isRunningPhase(this.phase)) return this.speedFactor;
    const applied = this.scheduler ? this.scheduler.setSpeed(factor) : clampSpeedFactor(factor);
    this.speedFactor = applied;
    this.updateHud();
    this.emitProgressThrottled();
    return applied;
  }

  private handleSetSpeedMessage(message: SetSpeedMessage): { ok: boolean; speedFactor: number; phase: AnyPhase } {
    const factor = this.setSpeed(message.factor);
    return { ok: isRunningPhase(this.phase), speedFactor: factor, phase: this.phase };
  }

  /* ---------------------------------------------------------------------- */
  /* Abort / completion                                                     */
  /* ---------------------------------------------------------------------- */

  userAbort(): void {
    if (isRunningPhase(this.phase)) this.abortSession('user', 'Stopped by user.');
  }

  private handleAbortMessage(message: AbortMessage): { ok: boolean; phase: AnyPhase } {
    if (this.phase === 'picking') {
      this.cancelPick();
      return { ok: true, phase: this.phase };
    }
    if (isRunningPhase(this.phase)) {
      const mapped = mapAbortMessage(message);
      this.abortSession(mapped.reasonCode, mapped.message);
    }
    return { ok: true, phase: this.phase };
  }

  /**
   * Explicit Continue after a safety-guard abort. Never called automatically:
   * the same locked field, visibility, editability, focus, exact value and
   * expected caret must all verify again before the remaining ops resume from
   * `currentOpIndex`. On any mismatch the snapshot is dropped and the session
   * stays safely aborted with the failure reason.
   */
  resumeSession(): ResumeResult {
    if (isRunningPhase(this.phase)) {
      return { ok: false, phase: this.phase, error: 'A session is already running.' };
    }
    const snapshot = this.resumeSnapshot;
    if (this.phase !== 'aborted' || !snapshot) {
      return { ok: false, phase: this.phase, error: 'Nothing to continue.' };
    }

    // Restore the exact live refs so guardLock() re-verifies the same field
    // (connected, visible, editable, focused) and the expected value/caret.
    this.plan = snapshot.plan;
    this.ops = snapshot.ops;
    this.planOpCount = snapshot.planOpCount;
    this.currentOpIndex = snapshot.currentOpIndex;
    this.lockedTarget = snapshot.lockedTarget;
    this.adapter = snapshot.adapter;
    this.expected = snapshot.expected;
    this.targetLabel = snapshot.targetLabel;
    this.metrics = { ...snapshot.metrics };
    this.elapsedAccumMs = snapshot.elapsedAccumMs;
    this.speedFactor = snapshot.speedFactor;
    this.message = undefined;
    this.reasonCode = undefined;

    const failure = this.guardLock();
    if (failure) {
      this.resumeSnapshot = null;
      this.plan = null;
      this.ops = [];
      this.lockedTarget = null;
      this.adapter = null;
      this.expected = null;
      this.reasonCode = failure.reasonCode;
      this.message = failure.message;
      this.updateHud();
      this.emitStateNow();
      return {
        ok: false,
        phase: this.phase,
        error: failure.message,
        reasonCode: failure.reasonCode,
        message: failure.message,
      };
    }

    // Re-verification passed: resume the remaining ops from the saved index.
    this.resumeSnapshot = null;
    this.pausedBeforeLock = false;
    this.countdownRemainingMs = undefined;
    this.activeSegmentStart = this.now();
    const scheduler = new TimingScheduler(() => this.now(), this.timers);
    if (this.speedFactor !== 1) scheduler.setSpeed(this.speedFactor);
    this.scheduler = scheduler;
    this.phase = 'active';
    this.generation += 1;
    const gen = this.generation;
    this.attachSafetyListeners();
    this.updateHud();
    this.emitStateNow();
    void this.runSession(gen, this.currentOpIndex);
    return { ok: true, phase: 'active' };
  }

  /**
   * Hard abort. No auto-resume, no retry, no relock. Guard-originated aborts
   * may retain a recovery snapshot that only an explicit TG_RESUME can use
   * after re-verifying the field; all other aborts drop it.
   */
  abortSession(
    reasonCode: AbortReasonCode,
    message: string,
    phase: 'aborted' | 'error' = 'aborted',
    resumable = false,
  ): boolean {
    if (!isRunningPhase(this.phase)) return false;
    this.terminate(phase, reasonCode, message, resumable);
    return true;
  }

  private abortWithRecovery(reasonCode: AbortReasonCode, message: string): boolean {
    return this.abortSession(reasonCode, message, 'aborted', true);
  }

  private captureResumeSnapshot(): ResumeSnapshot | null {
    if (!this.plan || !this.lockedTarget || !this.adapter || !this.expected) return null;
    return {
      plan: this.plan,
      ops: this.ops,
      planOpCount: this.planOpCount,
      currentOpIndex: this.currentOpIndex,
      lockedTarget: this.lockedTarget,
      adapter: this.adapter,
      expected: this.expected,
      targetLabel: this.targetLabel,
      metrics: { ...this.metrics },
      elapsedAccumMs: this.elapsedAccumMs,
      speedFactor: this.speedFactor,
    };
  }

  private terminate(
    phase: 'completed' | 'aborted' | 'error',
    reasonCode: AbortReasonCode | undefined,
    message: string,
    resumable = false,
  ): void {
    // Invalidate any in-flight countdown/loop/trailing emit first.
    this.generation += 1;
    this.clearTimers();
    const scheduler = this.scheduler;
    this.scheduler = null;
    if (scheduler) scheduler.abort();
    this.stopPicker();
    this.pauseActiveTiming();
    this.cleanupSafetyListeners();
    this.applying = false;
    this.pendingTarget = null;
    this.pendingCountdownMs = 0;

    // Retain the exact target + expected state only for guard-originated
    // aborts; everything else (stop, external, navigation, completion, error)
    // drops it immediately.
    const snapshot = resumable && phase === 'aborted' ? this.captureResumeSnapshot() : null;
    this.resumeSnapshot = snapshot;

    this.phase = phase;
    this.countdownRemainingMs = undefined;
    this.pausedBeforeLock = false;
    this.reasonCode = reasonCode;
    this.message = message;

    // Drop live plan/target references; keep only generic session metadata
    // (and the opt-in recovery snapshot above).
    this.plan = null;
    this.ops = [];
    this.lockedTarget = null;
    this.adapter = null;
    this.expected = null;

    this.updateHud();
    this.emitStateNow();
  }

  /* ---------------------------------------------------------------------- */
  /* HUD dismiss                                                            */
  /* ---------------------------------------------------------------------- */

  dismissHud(): boolean {
    if (isTerminalPhase(this.phase) || this.phase === 'idle') {
      this.hud.hide();
      return true;
    }
    return false;
  }

  /** Full cleanup (used when the script is torn down / by tests). */
  dispose(): void {
    this.teardownSession();
    this.phase = 'idle';
    this.sessionId = '';
    this.countdownEndsAt = 0;
  }

  private teardownSession(): void {
    this.generation += 1;
    this.clearTimers();
    const scheduler = this.scheduler;
    this.scheduler = null;
    if (scheduler) scheduler.abort();
    this.stopPicker();
    this.cleanupSafetyListeners();
    this.hud.hide();

    this.plan = null;
    this.ops = [];
    this.planOpCount = 0;
    this.currentOpIndex = 0;
    this.countdownRemainingMs = undefined;
    this.countdownEndsAt = 0;
    this.pausedBeforeLock = false;
    this.resumeSnapshot = null;
    this.hudTheme = undefined;
    this.targetLabel = undefined;
    this.pendingTarget = null;
    this.pendingCountdownMs = 0;
    this.lockedTarget = null;
    this.adapter = null;
    this.expected = null;
    this.speedFactor = 1;
    this.elapsedAccumMs = 0;
    this.activeSegmentStart = null;
    this.message = undefined;
    this.reasonCode = undefined;
    this.metrics = emptyMetrics();
    this.applying = false;
    this.lastEmitAt = 0;
    this.opsSinceEmit = 0;
  }

  private clearTimers(): void {
    if (this.countdownTimer !== null) {
      this.timers.clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }
    if (this.progressTimer !== null) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Elapsed time                                                           */
  /* ---------------------------------------------------------------------- */

  private pauseActiveTiming(): void {
    if (this.activeSegmentStart !== null) {
      this.elapsedAccumMs += Math.max(0, this.now() - this.activeSegmentStart);
      this.activeSegmentStart = null;
    }
  }

  private currentElapsedMs(): number {
    if (this.phase === 'countdown' || this.phase === 'idle') return 0;
    const live = this.activeSegmentStart !== null ? Math.max(0, this.now() - this.activeSegmentStart) : 0;
    return this.elapsedAccumMs + live;
  }

  /* ---------------------------------------------------------------------- */
  /* State emission                                                         */
  /* ---------------------------------------------------------------------- */

  private buildState(): SessionState {
    const phase: SessionPhase = this.phase === 'idle' ? 'error' : this.phase;
    const state: SessionState = {
      sessionId: this.sessionId,
      phase,
      stateSeq: ++this.stateSeq,
      planOpCount: this.planOpCount,
      currentOpIndex: this.currentOpIndex,
      lockLevel: 'exact-field',
      speedFactor: this.speedFactor,
      elapsedMs: Math.round(this.currentElapsedMs()),
      metrics: { ...this.metrics },
      updatedAt: this.now(),
    };
    if (phase === 'countdown' || (phase === 'paused' && this.pausedBeforeLock)) {
      state.countdownRemainingMs = Math.max(0, Math.round(this.countdownRemainingMs ?? 0));
    }
    if (this.targetLabel !== undefined) state.targetLabel = this.targetLabel;
    if (this.message !== undefined) state.message = this.message;
    if (this.reasonCode !== undefined) state.reasonCode = this.reasonCode;
    if (phase === 'aborted' && this.resumeSnapshot !== null) state.resumable = true;
    if (this.isKeyboardLockActive()) state.keyboardLocked = true;
    return state;
  }

  private emitStateNow(): void {
    if (this.phase === 'idle') return;
    if (this.progressTimer !== null) {
      clearTimeout(this.progressTimer);
      this.progressTimer = null;
    }
    this.lastEmitAt = this.now();
    this.opsSinceEmit = 0;
    sendRuntimeMessage({ type: 'TG_STATE', state: this.buildState() });
  }

  private emitProgressThrottled(): void {
    if (this.phase === 'idle') return;
    const now = this.now();
    if (now - this.lastEmitAt >= PROGRESS_EMIT_INTERVAL_MS || this.opsSinceEmit >= PROGRESS_EMIT_EVERY_OPS) {
      this.emitStateNow();
      return;
    }
    if (this.progressTimer !== null) return;
    const gen = this.generation;
    const delay = Math.max(0, PROGRESS_EMIT_INTERVAL_MS - (now - this.lastEmitAt));
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      if (gen !== this.generation) return;
      if (this.phase === 'idle') return;
      this.emitStateNow();
    }, delay);
  }

  /* ---------------------------------------------------------------------- */
  /* HUD helpers                                                            */
  /* ---------------------------------------------------------------------- */

  private isHudNode(node: Node | null | undefined): boolean {
    return this.hud.containsNode(node);
  }

  private buildHudView(): HudView {
    return {
      phase: this.phase,
      countdownRemainingMs: this.countdownRemainingMs ?? 0,
      targetLabel: this.targetLabel,
      currentOpIndex: this.currentOpIndex,
      planOpCount: this.planOpCount,
      speedFactor: this.speedFactor,
      message: this.message,
      reasonCode: this.reasonCode,
      resumable: this.phase === 'aborted' && this.resumeSnapshot !== null,
      keyboardLocked: isRunningPhase(this.phase) && this.isKeyboardLockEnabled(),
      theme: this.hudTheme,
    };
  }

  /** Keyboard lock applies while running (countdown, active, paused) if the plan opted in. */
  private isKeyboardLockEnabled(): boolean {
    return this.plan?.timing?.lockKeyboard === true;
  }

  private isKeyboardLockActive(): boolean {
    return isRunningPhase(this.phase) && this.isKeyboardLockEnabled();
  }

  private updateHud(): void {
    if (this.phase === 'idle') return;
    this.hud.update(this.buildHudView());
  }

  /* ---------------------------------------------------------------------- */
  /* Safety listeners                                                       */
  /* ---------------------------------------------------------------------- */

  private isLockedPhase(): boolean {
    return this.phase === 'active' || this.phase === 'paused';
  }

  private isWithinLockedTarget(node: Node): boolean {
    const locked = this.lockedTarget;
    if (!locked) return false;
    return node === locked || locked.contains(node);
  }

  private attachSafetyListeners(): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    window.addEventListener('focusin', this.onFocusIn, true);
    window.addEventListener('focusout', this.onFocusOut, true);
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('pagehide', this.onPageHide, true);
    window.addEventListener('beforeunload', this.onBeforeUnload, true);
    document.addEventListener('selectionchange', this.onSelectionChange, true);
    document.addEventListener('input', this.onInput, true);
    if (typeof MutationObserver === 'function') {
      this.observer = new MutationObserver(() => {
        if (!this.isLockedPhase() || !this.lockedTarget) return;
        if (!this.lockedTarget.isConnected) {
          this.abortSession('target-gone', 'The locked field was removed from the page.');
        }
      });
      const root = document.documentElement ?? document;
      this.observer.observe(root, { childList: true, subtree: true });
    }
  }

  private cleanupSafetyListeners(): void {
    if (!this.listenersAttached) return;
    this.listenersAttached = false;
    window.removeEventListener('focusin', this.onFocusIn, true);
    window.removeEventListener('focusout', this.onFocusOut, true);
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('pagehide', this.onPageHide, true);
    window.removeEventListener('beforeunload', this.onBeforeUnload, true);
    document.removeEventListener('selectionchange', this.onSelectionChange, true);
    document.removeEventListener('input', this.onInput, true);
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  private onFocusIn = (event: FocusEvent): void => {
    if (!this.isLockedPhase() || !this.lockedTarget) return;
    if (this.hud.containsEvent(event)) return; // HUD internal focus events are ignored
    if (!this.lockedTarget.isConnected) {
      this.abortSession('target-gone', 'The locked field was removed from the page.');
      return;
    }
    const target = event.target as Node | null;
    if (target && this.isWithinLockedTarget(target)) return;
    this.abortWithRecovery('focus-change', 'Focus moved away from the locked field.');
  };

  private onFocusOut = (event: FocusEvent): void => {
    if (!this.isLockedPhase() || !this.lockedTarget) return;
    if (this.hud.containsEvent(event)) return;
    if (!this.lockedTarget.isConnected) {
      this.abortSession('target-gone', 'The locked field was removed from the page.');
      return;
    }
    const target = event.target as Node | null;
    if (!target || !this.isWithinLockedTarget(target)) return;
    const related = event.relatedTarget as Node | null;
    if (related && (this.hud.containsNode(related) || this.isWithinLockedTarget(related))) return;
    // Window blur (e.g. clicking the side panel) keeps activeElement on the
    // locked field: that is not a DOM focus change and must not abort.
    if (document.activeElement === this.lockedTarget) return;
    this.abortWithRecovery('focus-change', 'Focus moved away from the locked field.');
  };

  private onSelectionChange = (): void => {
    if (!this.isLockedPhase()) return;
    const adapter = this.adapter;
    const expected = this.expected;
    const target = this.lockedTarget;
    if (!adapter || !expected || !target) return;
    if (!target.isConnected) {
      this.abortSession('target-gone', 'The locked field was removed from the page.');
      return;
    }
    if (document.activeElement !== target) {
      this.abortWithRecovery('focus-change', 'Focus moved away from the locked field.');
      return;
    }
    const failure = adapter.verify(expected);
    if (failure) this.abortWithRecovery(failure.reasonCode, failure.message);
  };

  private onInput = (event: Event): void => {
    if (this.applying || !this.isLockedPhase()) return;
    if (this.hud.containsEvent(event)) return;
    const target = event.target as Node | null;
    if (!target || !this.isWithinLockedTarget(target)) return;
    this.abortWithRecovery('input-detected', 'Unexpected input detected in the locked field.');
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!isRunningPhase(this.phase)) return;
    if (event.isTrusted !== true) return; // synthetic key events are not physical input
    if (this.hud.containsEvent(event)) return; // allow keyboard use of HUD buttons
    if (isExtensionCommandCombo(event)) return; // Alt+Shift+P / Alt+Shift+X stay available
    if (this.isKeyboardLockActive()) {
      // Keyboard-lock mode: swallow physical keys before the page or field see
      // them. Pure modifiers pass so extension shortcuts still form.
      if (isModifierKey(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
      return;
    }
    if (!this.isLockedPhase()) return;
    if (!isAbortingKeydown(event)) return;
    this.abortWithRecovery('input-detected', 'Keyboard input detected');
  };

  private onPageHide = (): void => {
    if (!isRunningPhase(this.phase)) return;
    this.abortSession('navigation', 'The page is navigating away.');
  };

  private onBeforeUnload = (): void => {
    if (!isRunningPhase(this.phase)) return;
    this.abortSession('navigation', 'The page is navigating away.');
  };
}
