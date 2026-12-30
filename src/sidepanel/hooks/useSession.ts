import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Plan } from '../../core/types';
import type {
  AbortMessage,
  AbortReasonCode,
  CancelPickMessage,
  DismissHudMessage,
  PickMessage,
  ResumeMessage,
  SessionPhase,
  SessionState,
  SetSpeedMessage,
  TogglePauseMessage,
} from '../../shared/messages';
import {
  ensureContentScript,
  getHttpTab,
  hasChromeTabs,
  isBusyPhase,
  isLivePhase,
  isTerminalPhase,
  makeSessionId,
  queryBackgroundState,
  queryTabState,
  readExternalAbort,
  readPanelTabId,
  readPickCancelled,
  readStateMessage,
  resolveStartTab,
  resolveTargetTab,
  sendToTab,
  type ExternalAbortInfo,
} from '../lib/chrome';
import { clamp, errorMessage } from '../lib/format';
import { describeReason } from '../lib/plan';
import {
  EMPTY_STATE_TRACK,
  nextStateTrack,
  shouldAcceptIncomingState,
  type AcceptedStateTrack,
} from '../lib/sessionGuard';
import type { UiPhase } from '../lib/sessionText';

const STOP_FALLBACK_MS = 900;
const STOP_FALLBACK_UNREACHABLE_MS = 180;
const SPEED_PENDING_WINDOW_MS = 600;

export interface SessionController {
  phase: UiPhase;
  sessionState: SessionState | null;
  sessionError: string | null;
  arming: boolean;
  stopping: boolean;
  pauseBusy: boolean;
  resumeBusy: boolean;
  liveSpeed: number;
  countdownRemainingMs: number;
  start: (plan: Plan, options?: { theme?: 'light' | 'dark' }) => Promise<void>;
  stop: () => Promise<void>;
  cancelPick: () => Promise<void>;
  togglePause: () => Promise<void>;
  resume: () => Promise<void>;
  /** Leaves a completed/aborted/error view and returns to the main screen. */
  dismiss: () => void;
  /** Clears a stale picker/start error shown on the main screen. */
  clearError: () => void;
  updateLiveSpeed: (factor: number) => void;
}

function hostOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/**
 * Owns the side panel's session state machine:
 * idle/terminal -> arming -> countdown -> active <-> paused -> completed/aborted/error.
 *
 * Accepts TG_STATE only from the locked tab and only for the current session id;
 * treats TG_EXTERNAL_ABORT for the locked tab/session as a hard stop.
 */
export function useSession(): SessionController {
  const [phase, setPhase] = useState<UiPhase>('idle');
  const phaseRef = useRef<UiPhase>('idle');
  const sessionIdRef = useRef<string | null>(null);
  const targetTabIdRef = useRef<number | null>(null);
  /** Tab id encoded in this panel document's URL, if any. */
  const [panelTabId] = useState<number | null>(() => readPanelTabId());

  const [sessionState, setSessionState] = useState<SessionState | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [arming, setArming] = useState(false);
  const armingRef = useRef(false);
  const [stopping, setStopping] = useState(false);
  const stoppingRef = useRef(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const pauseBusyRef = useRef(false);
  const [resumeBusy, setResumeBusy] = useState(false);
  const resumeBusyRef = useRef(false);
  /** True while an explicit Continue (TG_RESUME) is awaiting its first state. */
  const resumingRef = useRef(false);
  /** Last accepted content-script state revision for this session. */
  const stateTrackRef = useRef<AcceptedStateTrack>(EMPTY_STATE_TRACK);
  const [liveSpeed, setLiveSpeedState] = useState(1);
  const liveSpeedRef = useRef(1);
  const [countdownRemainingMs, setCountdownRemainingMs] = useState(0);

  const countdownDeadlineRef = useRef<number | null>(null);
  const stopFallbackRef = useRef<number | null>(null);
  const lastSpeedSentRef = useRef<{ factor: number; at: number } | null>(null);

  const setPhaseBoth = useCallback((next: UiPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const resetLiveSpeed = useCallback(() => {
    lastSpeedSentRef.current = null;
    if (liveSpeedRef.current !== 1) {
      liveSpeedRef.current = 1;
      setLiveSpeedState(1);
    }
  }, []);

  const clearStopFallback = useCallback(() => {
    if (stopFallbackRef.current !== null) {
      window.clearTimeout(stopFallbackRef.current);
      stopFallbackRef.current = null;
    }
  }, []);

  // Local ticker for a smooth countdown display.
  useEffect(() => {
    if (phase !== 'countdown') return;
    const tick = (): void => {
      const deadline = countdownDeadlineRef.current;
      const next = deadline === null ? 0 : Math.max(0, deadline - Date.now());
      setCountdownRemainingMs(next);
    };
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [phase]);

  // Clear any pending timers when the panel unmounts.
  useEffect(
    () => () => {
      if (stopFallbackRef.current !== null) {
        window.clearTimeout(stopFallbackRef.current);
        stopFallbackRef.current = null;
      }
    },
    [],
  );

  /** Fallback used when the page script never confirms a stop request. */
  const finalizeStopLocally = useCallback(
    (message: string) => {
      clearStopFallback();
      stoppingRef.current = false;
      setStopping(false);
      stateTrackRef.current = { ...stateTrackRef.current, resumable: false };
      setPhaseBoth('aborted');
      setSessionState((prev) =>
        prev
          ? {
              ...prev,
              phase: 'aborted',
              message,
              reasonCode: prev.reasonCode && prev.reasonCode !== 'external' ? prev.reasonCode : 'user',
            }
          : prev,
      );
      resetLiveSpeed();
    },
    [clearStopFallback, resetLiveSpeed, setPhaseBoth],
  );

  /**
   * Returns to the main screen when the in-page picker was cancelled (Esc or
   * Cancel), without touching any running session.
   */
  const resetPickToIdle = useCallback(
    (sid?: string): boolean => {
      if (phaseRef.current !== 'picking') return false;
      if (sid !== undefined && sessionIdRef.current !== sid) return false;
      clearStopFallback();
      stoppingRef.current = false;
      setStopping(false);
      sessionIdRef.current = null;
      targetTabIdRef.current = null;
      stateTrackRef.current = EMPTY_STATE_TRACK;
      countdownDeadlineRef.current = null;
      setCountdownRemainingMs(0);
      setSessionState(null);
      setSessionError(null);
      setPhaseBoth('idle');
      resetLiveSpeed();
      return true;
    },
    [clearStopFallback, resetLiveSpeed, setPhaseBoth],
  );

  const applyIncomingState = useCallback(
    (incoming: SessionState) => {
      const currentPhase = phaseRef.current;
      // Once a session reaches a terminal phase (completed/aborted/error),
      // ignore later TG_STATE for it so stale or duplicate broadcasts cannot
      // rewrite the outcome or resurrect the session. Exceptions: an explicit
      // panel-initiated Continue, and strictly newer sequenced states after a
      // resumable safety abort (the in-page HUD's Continue/resume check).
      const wasResuming = resumingRef.current;
      if (
        !shouldAcceptIncomingState({
          currentPhase,
          resuming: wasResuming,
          tracked: stateTrackRef.current,
          incoming,
        })
      ) {
        return;
      }

      if (incoming.phase === 'countdown') {
        if (typeof incoming.countdownRemainingMs === 'number') {
          countdownDeadlineRef.current = Date.now() + Math.max(0, incoming.countdownRemainingMs);
        }
        const deadline = countdownDeadlineRef.current;
        if (deadline !== null) setCountdownRemainingMs(Math.max(0, deadline - Date.now()));
      }

      const terminal = isTerminalPhase(incoming.phase);
      if (stoppingRef.current && !terminal) {
        // A stop was requested: ignore in-flight progress until the page
        // confirms the terminal state (or the local fallback fires), so a
        // stale echo cannot cancel the safety fallback.
        return;
      }

      clearStopFallback();
      stoppingRef.current = false;
      setStopping(false);
      pauseBusyRef.current = false;
      setPauseBusy(false);
      if (wasResuming && !isLivePhase(incoming.phase)) {
        // The Continue attempt settled as terminal (refused); a live phase
        // settles it as successfully resumed.
        resumingRef.current = false;
      } else if (wasResuming && isLivePhase(incoming.phase)) {
        resumingRef.current = false;
      }

      stateTrackRef.current = nextStateTrack(stateTrackRef.current, incoming);
      setSessionState(incoming);
      setPhaseBoth(incoming.phase);

      if (incoming.phase === 'error') {
        const message =
          incoming.message?.trim() ||
          `Session error — ${describeReason(incoming.reasonCode ?? 'error')}.`;
        setSessionError(message);
      } else {
        setSessionError(null);
      }

      if (terminal) {
        // The session is over: return the speed trim to neutral so the next
        // start begins cleanly. Ignore the dead session's reported factor.
        resetLiveSpeed();
      } else {
        // Adopt the page script's reported speed factor unless we just sent a
        // newer value and this state is likely a stale echo.
        const reported = incoming.speedFactor;
        if (typeof reported === 'number' && Number.isFinite(reported)) {
          const next = clamp(reported, 0.5, 2);
          const pending = lastSpeedSentRef.current;
          const pendingFresh =
            pending !== null &&
            Math.abs(pending.factor - next) > 0.001 &&
            Date.now() - pending.at < SPEED_PENDING_WINDOW_MS;
          if (!pendingFresh) {
            if (Math.abs(next - liveSpeedRef.current) > 0.001) {
              liveSpeedRef.current = next;
              setLiveSpeedState(next);
            }
            if (pending !== null && Math.abs(pending.factor - next) <= 0.001) {
              lastSpeedSentRef.current = null;
            }
          }
        }
      }
    },
    [clearStopFallback, resetLiveSpeed, setPhaseBoth],
  );

  const applyExternalAbort = useCallback(
    (info: ExternalAbortInfo) => {
      if (!isBusyPhase(phaseRef.current)) return;
      const target = targetTabIdRef.current;
      if (info.tabId === undefined && info.sessionId === undefined) return;
      if (info.tabId !== undefined && (target === null || info.tabId !== target)) return;
      if (info.sessionId !== undefined && info.sessionId !== sessionIdRef.current) return;

      // A picker never locked or edited anything: returning to the main
      // screen is clearer than a "typing stopped" view.
      if (phaseRef.current === 'picking') {
        resetPickToIdle();
        setSessionError(`Picker closed — ${describeReason(info.reason)}.`);
        return;
      }

      const sid = sessionIdRef.current ?? info.sessionId ?? '';
      const message = `Stopped — ${describeReason(info.reason)}. Target field released.`;
      clearStopFallback();
      stoppingRef.current = false;
      setStopping(false);
      pauseBusyRef.current = false;
      setPauseBusy(false);
      resumingRef.current = false;
      resumeBusyRef.current = false;
      setResumeBusy(false);
      setPhaseBoth('aborted');
      setSessionState((prev) =>
        prev
          ? { ...prev, phase: 'aborted', resumable: undefined, message, reasonCode: 'external' }
          : {
              sessionId: sid,
              phase: 'aborted',
              planOpCount: 0,
              currentOpIndex: 0,
              speedFactor: liveSpeedRef.current,
              elapsedMs: 0,
              message,
              reasonCode: 'external',
              updatedAt: Date.now(),
            },
      );
      setSessionError(null);
      stateTrackRef.current = { ...stateTrackRef.current, resumable: false };
      // Ignore late TG_STATE from this dead session.
      sessionIdRef.current = null;
      resetLiveSpeed();
    },
    [clearStopFallback, resetLiveSpeed, resetPickToIdle, setPhaseBoth],
  );

  /**
   * Restores this tab's session after a tab/window switch or panel remount.
   * The content script's TG_GET_STATE is authoritative. If no content script
   * answers, the background's cached terminal state fills in; stale live
   * records are never resurrected without a page script behind them.
   */
  const hydrateFromTab = useCallback(async () => {
    if (sessionIdRef.current !== null || isBusyPhase(phaseRef.current) || armingRef.current) return;
    if (!hasChromeTabs()) return;

    let tabId: number | null = panelTabId;
    if (tabId !== null && !(await getHttpTab(tabId))) tabId = null;
    if (tabId === null) {
      try {
        const tab = await resolveTargetTab();
        tabId = tab ? tab.id : null;
      } catch {
        tabId = null;
      }
    }
    if (tabId === null) return;
    if (sessionIdRef.current !== null || isBusyPhase(phaseRef.current) || armingRef.current) return;

    const content = await queryTabState(tabId);
    let state = content.state;
    if (!state && !content.responded) {
      const background = await queryBackgroundState(tabId);
      if (background.state && isTerminalPhase(background.state.phase)) {
        state = background.state;
      }
    }
    if (!state) return;
    if (sessionIdRef.current !== null || isBusyPhase(phaseRef.current) || armingRef.current) return;

    targetTabIdRef.current = tabId;
    sessionIdRef.current = state.sessionId;
    stateTrackRef.current = { sessionId: state.sessionId, stateSeq: -1, resumable: false };
    lastSpeedSentRef.current = null;
    applyIncomingState(state);
  }, [panelTabId, applyIncomingState]);

  // Rehydrate once on mount and whenever the panel becomes visible again
  // while it has no session of its own (for example a shared panel document
  // that stayed open across a tab switch).
  useEffect(() => {
    void hydrateFromTab();
    const onVisible = (): void => {
      if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
      if (sessionIdRef.current !== null || isBusyPhase(phaseRef.current) || armingRef.current) return;
      void hydrateFromTab();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [hydrateFromTab]);

  // Single runtime message listener for the lifetime of the panel.
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    const listener = (message: unknown, sender: chrome.runtime.MessageSender): void => {
      const stateMessage = readStateMessage(message);
      if (stateMessage) {
        const sid = sessionIdRef.current;
        const target = targetTabIdRef.current;
        if (sid === null || target === null) return;
        if (stateMessage.sessionId !== sid) return;
        const senderTabId = sender?.tab?.id;
        if (typeof senderTabId === 'number') {
          if (senderTabId !== target) return;
        }
        // A sender without a tab is accepted only when the unguessable
        // session id matches exactly (e.g. an extension-page probe in tests).
        applyIncomingState(stateMessage);
        return;
      }
      const cancelled = readPickCancelled(message);
      if (cancelled) {
        const target = targetTabIdRef.current;
        const senderTabId = sender?.tab?.id;
        if (typeof senderTabId === 'number' && target !== null && senderTabId !== target) return;
        resetPickToIdle(cancelled.sessionId);
        return;
      }
      const external = readExternalAbort(message);
      if (external) applyExternalAbort(external);
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      try {
        chrome.runtime.onMessage.removeListener(listener);
      } catch {
        // Listener already gone (extension context invalidated).
      }
    };
  }, [applyIncomingState, applyExternalAbort, resetPickToIdle]);

  const start = useCallback(
    async (plan: Plan, options?: { theme?: 'light' | 'dark' }): Promise<void> => {
      if (armingRef.current) return;
      if (isBusyPhase(phaseRef.current) || isTerminalPhase(phaseRef.current)) return;
      if (!plan || !plan.stats.feasible) return;

      armingRef.current = true;
      setArming(true);
      setSessionError(null);

      try {
        if (!hasChromeTabs()) {
          throw new Error('Tab APIs are unavailable. Open Typegait as a side panel in Chromium and try again.');
        }

        let tab;
        try {
          // A per-tab panel always targets its own tab; a global/default
          // panel falls back to the active http(s) tab.
          tab = await resolveStartTab(panelTabId);
        } catch (error) {
          throw new Error(`Couldn't inspect open tabs: ${errorMessage(error)}`);
        }
        if (!tab) {
          throw new Error('Open a web page and click the field you want typed into.');
        }

        // Ping first; inject content.js only when it is missing, then confirm.
        await ensureContentScript(tab.id, tab.url);

        const sessionId = makeSessionId();
        const countdownMs = Math.max(0, Math.round(plan.timing.countdownSec * 1000));

        clearStopFallback();
        stoppingRef.current = false;
        setStopping(false);
        pauseBusyRef.current = false;
        setPauseBusy(false);
        resumingRef.current = false;
        resumeBusyRef.current = false;
        setResumeBusy(false);
        sessionIdRef.current = sessionId;
        targetTabIdRef.current = tab.id;
        stateTrackRef.current = { sessionId, stateSeq: -1, resumable: false };
        countdownDeadlineRef.current = null;
        lastSpeedSentRef.current = null;
        liveSpeedRef.current = 1;
        setLiveSpeedState(1);
        setCountdownRemainingMs(0);
        setSessionState(null);
        // Picking starts immediately; the countdown begins only after a valid pick.
        setPhaseBoth('picking');

        const pickMessage: PickMessage = {
          type: 'TG_PICK',
          plan,
          countdownMs,
          sessionId,
          ...(options?.theme ? { theme: options.theme } : {}),
        };

        let ack: unknown;
        try {
          ack = await sendToTab(tab.id, pickMessage);
        } catch (error) {
          // The picker never opened; reset the UI to a safe idle state.
          clearStopFallback();
          sessionIdRef.current = null;
          targetTabIdRef.current = null;
          stateTrackRef.current = EMPTY_STATE_TRACK;
          countdownDeadlineRef.current = null;
          setSessionState(null);
          setPhaseBoth('idle');
          const host = hostOf(tab.url);
          throw new Error(
            `Couldn't open the field picker${host ? ` on ${host}` : ''}: ${errorMessage(error)}. Reload the page and try again.`,
          );
        }

        if (ack && typeof ack === 'object' && (ack as { ok?: unknown }).ok === false) {
          clearStopFallback();
          sessionIdRef.current = null;
          targetTabIdRef.current = null;
          stateTrackRef.current = EMPTY_STATE_TRACK;
          countdownDeadlineRef.current = null;
          setSessionState(null);
          setPhaseBoth('idle');
          const errorField = (ack as { error?: unknown }).error;
          const errorText = typeof errorField === 'string' ? errorField.trim() : '';
          if (errorText === 'busy') {
            throw new Error(
              'The page script is busy with another session. Stop it in the page HUD or reload the page, then try again.',
            );
          }
          throw new Error(errorText || 'The page script rejected the field picker.');
        }
      } catch (error) {
        setSessionError(errorMessage(error));
      } finally {
        armingRef.current = false;
        setArming(false);
      }
    },
    [clearStopFallback, panelTabId, setPhaseBoth],
  );

  const stop = useCallback(async (): Promise<void> => {
    const current = phaseRef.current;
    const tabId = targetTabIdRef.current;
    if (!isLivePhase(current) || tabId === null || stoppingRef.current) return;

    clearStopFallback();
    stoppingRef.current = true;
    setStopping(true);
    const sid = sessionIdRef.current;

    const scheduleFallback = (delay: number): void => {
      clearStopFallback();
      stopFallbackRef.current = window.setTimeout(() => {
        stopFallbackRef.current = null;
        if (sessionIdRef.current !== sid) return;
        if (!isLivePhase(phaseRef.current)) return;
        finalizeStopLocally('Stopped — target field released.');
      }, delay);
    };

    // Safety net: if the page script never confirms, finish locally.
    scheduleFallback(STOP_FALLBACK_MS);

    const abortMessage: AbortMessage = { type: 'TG_ABORT', reason: 'user' };
    try {
      const ack = await sendToTab(tabId, abortMessage);
      if (
        ack &&
        typeof ack === 'object' &&
        (ack as { ok?: unknown }).ok === false &&
        sessionIdRef.current === sid &&
        isLivePhase(phaseRef.current)
      ) {
        // The page script answered but could not abort; don't wait long.
        scheduleFallback(60);
      }
    } catch {
      // Content script unreachable (tab closed, navigated, reloaded).
      if (sessionIdRef.current === sid && isLivePhase(phaseRef.current)) {
        scheduleFallback(STOP_FALLBACK_UNREACHABLE_MS);
      }
    }
  }, [clearStopFallback, finalizeStopLocally]);

  /** Cancels the in-page picker (Cancel button or Esc broadcast). */
  const cancelPick = useCallback(async (): Promise<void> => {
    if (phaseRef.current !== 'picking' || stoppingRef.current) return;
    const tabId = targetTabIdRef.current;
    if (tabId === null) {
      resetPickToIdle();
      return;
    }
    const sid = sessionIdRef.current;
    clearStopFallback();
    stoppingRef.current = true;
    setStopping(true);

    const finish = (): void => {
      clearStopFallback();
      stoppingRef.current = false;
      setStopping(false);
      if (sessionIdRef.current !== sid) return;
      resetPickToIdle(sid ?? undefined);
    };

    // Safety net: if the page script never confirms, clear locally.
    stopFallbackRef.current = window.setTimeout(() => {
      stopFallbackRef.current = null;
      finish();
    }, STOP_FALLBACK_MS);

    const message: CancelPickMessage = { type: 'TG_CANCEL_PICK' };
    try {
      // ok:true (cancelled) or ok:false (already idle): either way the picker is gone.
      await sendToTab(tabId, message);
      finish();
    } catch {
      // Content script unreachable (tab closed/navigated): clear immediately.
      finish();
    }
  }, [clearStopFallback, resetPickToIdle]);

  /** Leaves a completed/aborted/error view, hides the page HUD, returns to idle. */
  const dismiss = useCallback((): void => {
    if (!isTerminalPhase(phaseRef.current)) return;
    const tabId = targetTabIdRef.current;
    if (tabId !== null) {
      const message: DismissHudMessage = { type: 'TG_DISMISS_HUD' };
      void sendToTab(tabId, message).catch(() => {
        // The page may be gone; leaving the terminal view is still local.
      });
    }
    clearStopFallback();
    stoppingRef.current = false;
    setStopping(false);
    pauseBusyRef.current = false;
    setPauseBusy(false);
    resumingRef.current = false;
    resumeBusyRef.current = false;
    setResumeBusy(false);
    countdownDeadlineRef.current = null;
    setCountdownRemainingMs(0);
    setSessionState(null);
    setSessionError(null);
    setPhaseBoth('idle');
    resetLiveSpeed();
  }, [clearStopFallback, resetLiveSpeed, setPhaseBoth]);

  const togglePause = useCallback(async (): Promise<void> => {
    const current = phaseRef.current;
    const tabId = targetTabIdRef.current;
    if (
      (current !== 'countdown' && current !== 'active' && current !== 'paused') ||
      tabId === null ||
      pauseBusyRef.current
    ) {
      return;
    }

    pauseBusyRef.current = true;
    setPauseBusy(true);
    const toggleMessage: TogglePauseMessage = { type: 'TG_TOGGLE_PAUSE' };
    try {
      const ack = await sendToTab(tabId, toggleMessage);
      if (ack && typeof ack === 'object' && (ack as { ok?: unknown }).ok === false) {
        const errorField = (ack as { error?: unknown }).error;
        setSessionError(
          typeof errorField === 'string' && errorField.trim() !== ''
            ? errorField
            : 'The page script could not pause or resume.',
        );
      }
    } catch (error) {
      setSessionError(`Couldn't reach the page script: ${errorMessage(error)}`);
    } finally {
      pauseBusyRef.current = false;
      setPauseBusy(false);
    }
  }, []);

  /**
   * Explicit Continue after a safety-guard abort. Sends TG_RESUME to the same
   * locked tab; the page script re-verifies the field before resuming, and a
   * refusal comes back as a safe terminal aborted state without a snapshot.
   */
  const resume = useCallback(async (): Promise<void> => {
    const current = phaseRef.current;
    const tabId = targetTabIdRef.current;
    if (current !== 'aborted' || tabId === null || resumeBusyRef.current) return;
    resumeBusyRef.current = true;
    setResumeBusy(true);
    resumingRef.current = true;
    setSessionError(null);
    try {
      const message: ResumeMessage = { type: 'TG_RESUME' };
      const ack = await sendToTab(tabId, message);
      const record = ack && typeof ack === 'object' ? (ack as Record<string, unknown>) : null;
      if (record && record.ok === true) {
        // The page verified the field and entered active; its fresh TG_STATE
        // follows, but reflect it immediately so the controls never lag.
        resumingRef.current = false;
        setPhaseBoth('active');
        setSessionState((prev) =>
          prev
            ? { ...prev, phase: 'active', resumable: undefined, message: undefined, reasonCode: undefined }
            : prev,
        );
        return;
      }
      resumingRef.current = false;
      const errorText =
        record && typeof record.error === 'string' && record.error.trim() !== ''
          ? record.error.trim()
          : 'The field changed since typing stopped, so the session was not continued.';
      const reason = record && typeof record.reasonCode === 'string' ? (record.reasonCode as AbortReasonCode) : undefined;
      const detail = record && typeof record.message === 'string' && record.message.trim() !== '' ? record.message.trim() : errorText;
      setSessionState((prev) =>
        prev
          ? {
              ...prev,
              phase: 'aborted',
              resumable: undefined,
              reasonCode: reason ?? prev.reasonCode,
              message: detail,
            }
          : prev,
      );
    } catch (error) {
      resumingRef.current = false;
      setSessionError(`Couldn't reach the page script: ${errorMessage(error)}`);
    } finally {
      resumeBusyRef.current = false;
      setResumeBusy(false);
    }
  }, [setPhaseBoth]);

  const clearError = useCallback((): void => {
    setSessionError(null);
  }, []);

  const updateLiveSpeed = useCallback((factor: number): void => {
    if (!Number.isFinite(factor)) return;
    const next = clamp(Math.round(factor * 100) / 100, 0.5, 2);
    liveSpeedRef.current = next;
    setLiveSpeedState(next);

    const current = phaseRef.current;
    const tabId = targetTabIdRef.current;
    if (!isLivePhase(current) || tabId === null) return;

    lastSpeedSentRef.current = { factor: next, at: Date.now() };
    const message: SetSpeedMessage = { type: 'TG_SET_SPEED', factor: next };
    void sendToTab(tabId, message).catch(() => {
      // The content script may be gone; TG_STATE / the target tab tell the real story.
    });
  }, []);

  return {
    phase,
    sessionState,
    sessionError,
    arming,
    stopping,
    pauseBusy,
    resumeBusy,
    liveSpeed,
    countdownRemainingMs,
    start,
    stop,
    cancelPick,
    togglePause,
    resume,
    dismiss,
    clearError,
    updateLiveSpeed,
  };
}

/** Re-exported for convenience in components. */
export type { SessionPhase };
