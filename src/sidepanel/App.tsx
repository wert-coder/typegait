import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DEFAULT_TIMING, MAX_INPUT_CHARS, getTimingIssues } from '../core';
import type { Plan } from '../core/types';
import { CompletedView } from './components/CompletedView';
import { MainView } from './components/MainView';
import { PickingView } from './components/PickingView';
import { RunningView } from './components/RunningView';
import { SettingsView } from './components/SettingsView';
import { StoppedView } from './components/StoppedView';
import { useSession } from './hooks/useSession';
import { isBusyPhase } from './lib/chrome';
import { errorMessage } from './lib/format';
import {
  applyMode,
  applyTypos,
  modeFromDraft,
  sliderToWpm,
  typosFromDraft,
  wpmToSlider,
  type MainMode,
  type TyposLevel,
} from './lib/pace';
import {
  SETTINGS_VERSION,
  DEFAULT_SEED_INPUT,
  loadDraftText,
  loadSettings,
  saveDraftText,
  saveSettings,
  type StoredSettings,
  type ThemeSetting,
} from './lib/persistence';
import {
  buildPlanSummary,
  collectWarnings,
  computePlan,
  safeTextStats,
} from './lib/plan';
import {
  buildCompletedSummary,
  computeProgress,
  describeStoppedReason,
  runningTimeLeftText,
} from './lib/sessionText';
import {
  cloneTiming,
  draftFromTiming,
  parseTimingDraft,
  type TimingDraft,
  type TimingDraftFieldKey,
} from './lib/timingDraft';

/** Plan regeneration debounce (ms) whenever text or timing changes. */
const PLAN_DEBOUNCE_MS = 120;
/** Debounce (ms) before persisting edits to chrome.storage. */
const PERSIST_DEBOUNCE_MS = 150;

const INITIAL_TIMING = cloneTiming(DEFAULT_TIMING);
const DEFAULT_DURATION_MS = INITIAL_TIMING.targetDurationMs > 0 ? INITIAL_TIMING.targetDurationMs : 60_000;

interface PlanState {
  /** The text this plan was computed for (empty or stale text hides the plan). */
  text: string;
  plan: Plan | null;
  errors: string[];
  normalizedWarnings: string[];
}

const EMPTY_PLAN_STATE: PlanState = {
  text: '',
  plan: null,
  errors: [],
  normalizedWarnings: [],
};

function uniqueMessages(messages: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    const text = message.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function prefersDark(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  } catch {
    return false;
  }
}

export function App() {
  const [textInput, setTextInput] = useState('');
  const [timingDraft, setTimingDraft] = useState<TimingDraft>(() => draftFromTiming(INITIAL_TIMING));
  const [theme, setTheme] = useState<ThemeSetting>('system');
  const [view, setView] = useState<'main' | 'settings'>('main');
  const [systemDark, setSystemDark] = useState<boolean>(() => prefersDark());
  const lastValidDurationRef = useRef<number>(DEFAULT_DURATION_MS);
  const [planState, setPlanState] = useState<PlanState>(EMPTY_PLAN_STATE);

  const {
    phase,
    sessionState,
    sessionError,
    arming,
    stopping,
    pauseBusy,
    resumeBusy,
    countdownRemainingMs,
    start: startSession,
    stop: stopSession,
    cancelPick,
    togglePause,
    resume: resumeSession,
    dismiss,
    clearError,
  } = useSession();

  const resolvedTheme: 'light' | 'dark' =
    theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  // Track OS colour preference while the theme is set to "system".
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (): void => setSystemDark(query.matches);
    onChange();
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onChange);
      return () => query.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  // Reflect the resolved theme on the document so CSS and form controls match.
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', resolvedTheme);
    root.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  // --- Persistence: settings in storage.local, draft text in storage.session
  // Hydrate once on mount before any save effect may run, so defaults never
  // overwrite stored values.
  const hydratedRef = useRef(false);
  const latestDraftRef = useRef(textInput);
  latestDraftRef.current = textInput;
  const mode = useMemo(() => modeFromDraft(timingDraft), [timingDraft]);
  const latestSettingsRef = useRef<StoredSettings | null>(null);
  latestSettingsRef.current = {
    version: SETTINGS_VERSION,
    theme,
    mode,
    timingDraft,
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [settings, draft] = await Promise.all([loadSettings(), loadDraftText()]);
      if (cancelled) return;
      setTheme(settings.theme);
      setTimingDraft(settings.timingDraft);
      const parsed = parseTimingDraft(settings.timingDraft, DEFAULT_DURATION_MS);
      if (parsed.validDurationMs !== null) lastValidDurationRef.current = parsed.validDurationMs;
      setTextInput(draft);
      hydratedRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const handle = window.setTimeout(() => {
      const settings = latestSettingsRef.current;
      if (settings) void saveSettings(settings);
    }, PERSIST_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [theme, mode, timingDraft]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const handle = window.setTimeout(() => {
      void saveDraftText(textInput);
    }, PERSIST_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [textInput]);

  // Flush the draft and settings if the panel closes before the debounce fires.
  useEffect(() => {
    const flush = () => {
      if (!hydratedRef.current) return;
      void saveDraftText(latestDraftRef.current);
      const settings = latestSettingsRef.current;
      if (settings) void saveSettings(settings);
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  // --- Timing draft -> TimingConfig --------------------------------------
  const parsedTiming = useMemo(
    () => parseTimingDraft(timingDraft, lastValidDurationRef.current),
    [timingDraft],
  );
  useEffect(() => {
    if (parsedTiming.validDurationMs !== null) {
      lastValidDurationRef.current = parsedTiming.validDurationMs;
    }
  }, [parsedTiming.validDurationMs]);

  const timing = parsedTiming.timing;
  const timingIssues = useMemo(() => {
    if (!timing) return [];
    try {
      return getTimingIssues(timing);
    } catch (error) {
      return [`Timing check failed: ${errorMessage(error)}`];
    }
  }, [timing]);
  const timingErrors = useMemo(
    () => uniqueMessages([...parsedTiming.errors, ...timingIssues]),
    [parsedTiming.errors, timingIssues],
  );

  // --- Debounced plan generation ------------------------------------------
  const isEmpty = textInput.trim().length === 0;
  useEffect(() => {
    if (isEmpty || !timing || timingIssues.length > 0) {
      setPlanState((prev) =>
        prev.text === textInput &&
        prev.plan === null &&
        prev.errors.length === 0 &&
        prev.normalizedWarnings.length === 0
          ? prev
          : { text: textInput, plan: null, errors: [], normalizedWarnings: [] },
      );
      return;
    }
    const handle = window.setTimeout(() => {
      const result = computePlan({
        text: textInput,
        timing,
        seedInput: DEFAULT_SEED_INPUT,
        disabledEventIds: [],
        pins: {},
      });
      setPlanState({
        text: textInput,
        plan: result.plan,
        errors: result.errors,
        normalizedWarnings: result.normalizedWarnings,
      });
    }, PLAN_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [isEmpty, textInput, timing, timingIssues]);

  const planReady = planState.text === textInput;
  const plan = planReady ? planState.plan : null;
  const pending = !isEmpty && !planReady && timingErrors.length === 0;
  const planSummary = useMemo(() => (plan ? buildPlanSummary(plan) : null), [plan]);
  const warnings = useMemo(
    () => collectWarnings(plan, planReady ? planState.normalizedWarnings : [], isEmpty || !planReady),
    [plan, planReady, planState.normalizedWarnings, isEmpty],
  );
  const liveStats = useMemo(() => safeTextStats(textInput), [textInput]);

  // --- Errors / readiness --------------------------------------------------
  const planErrors = useMemo(() => {
    const messages: string[] = [...timingErrors];
    if (planReady) {
      for (const error of planState.errors) messages.push(error);
    }
    // Defensive: input/engine NUL rejection can also surface via normalizeInput.
    if (!isEmpty && textInput.includes('\u0000') && !messages.some((message) => /NUL/i.test(message))) {
      messages.push('Input text contains a NUL character (U+0000), which is not supported.');
    }
    return uniqueMessages(messages);
  }, [isEmpty, timingErrors, planReady, planState.errors, textInput]);

  const errors = useMemo(
    () => uniqueMessages(sessionError ? [...planErrors, sessionError] : planErrors),
    [planErrors, sessionError],
  );

  const canPick =
    !isEmpty &&
    planReady &&
    plan !== null &&
    planState.errors.length === 0 &&
    timingErrors.length === 0 &&
    plan.stats.feasible &&
    !arming &&
    !isBusyPhase(phase);

  const typos = useMemo(() => typosFromDraft(timingDraft), [timingDraft]);
  const speedRaw = timingDraft.targetWpm.trim();
  const speedNumber = speedRaw === '' ? Number.NaN : Number(speedRaw);
  const speedWpm = Number.isFinite(speedNumber)
    ? Math.max(10, Math.min(10_000, Math.round(speedNumber)))
    : 62;

  const progress = computeProgress(phase, plan, sessionState);
  const resumable = phase === 'aborted' && sessionState?.resumable === true;

  // Any non-idle session view takes over from settings.
  useEffect(() => {
    if (phase !== 'idle' && view !== 'main') setView('main');
  }, [phase, view]);

  // --- Text handlers -------------------------------------------------------
  const handleTextChange = useCallback(
    (value: string) => {
      setTextInput(value);
      clearError();
    },
    [clearError],
  );

  const handleClearText = useCallback(() => {
    setTextInput('');
    clearError();
  }, [clearError]);

  // --- Pace / timing handlers ---------------------------------------------
  const handleModeChange = useCallback(
    (next: MainMode) => {
      setTimingDraft((prev) => applyMode(prev, next));
      clearError();
    },
    [clearError],
  );

  const handleSpeedInput = useCallback(
    (position: number) => {
      const wpm = sliderToWpm(position);
      setTimingDraft((prev) => {
        const targetWpm = String(wpm);
        if (!prev.instant && prev.mode === 'wpm' && prev.targetWpm === targetWpm) return prev;
        return { ...prev, mode: 'wpm', instant: false, targetWpm };
      });
      clearError();
    },
    [clearError],
  );

  const handleTyposChange = useCallback(
    (level: TyposLevel) => {
      setTimingDraft((prev) => applyTypos(prev, level));
      clearError();
    },
    [clearError],
  );

  const handleDraftField = useCallback(
    (key: TimingDraftFieldKey, value: string) => {
      setTimingDraft((prev) => {
        if (prev[key] === value) return prev;
        const next = { ...prev, [key]: value };
        // Editing the pacing target leaves Instant mode; randomness/pause knobs
        // still apply to the instant plan.
        if (key === 'targetWpm' || key === 'targetDuration') next.instant = false;
        return next;
      });
      clearError();
    },
    [clearError],
  );

  const handleLockKeyboardChange = useCallback(
    (enabled: boolean) => {
      setTimingDraft((prev) => (prev.lockKeyboard === enabled ? prev : { ...prev, lockKeyboard: enabled }));
      clearError();
    },
    [clearError],
  );

  const handleResetTiming = useCallback(() => {
    const fresh = cloneTiming(DEFAULT_TIMING);
    setTimingDraft(draftFromTiming(fresh));
    if (fresh.targetDurationMs > 0) lastValidDurationRef.current = fresh.targetDurationMs;
    clearError();
  }, [clearError]);

  const handleThemeChange = useCallback((next: ThemeSetting) => {
    setTheme(next);
  }, []);

  const handleOpenSettings = useCallback(() => setView('settings'), []);
  const handleCloseSettings = useCallback(() => setView('main'), []);

  // --- Pick: re-validate synchronously so the picked plan matches the inputs.
  const handlePick = useCallback(() => {
    if (arming || isBusyPhase(phase) || isEmpty) return;
    const parsedNow = parseTimingDraft(timingDraft, lastValidDurationRef.current);
    if (!parsedNow.timing) {
      setPlanState({ text: textInput, plan: null, errors: parsedNow.errors, normalizedWarnings: [] });
      return;
    }
    const computed = computePlan({
      text: textInput,
      timing: parsedNow.timing,
      seedInput: DEFAULT_SEED_INPUT,
      disabledEventIds: [],
      pins: {},
    });
    setPlanState({
      text: textInput,
      plan: computed.plan,
      errors: computed.errors,
      normalizedWarnings: computed.normalizedWarnings,
    });
    if (!computed.plan || computed.errors.length > 0 || !computed.plan.stats.feasible) return;
    setView('main');
    void startSession(computed.plan, { theme: resolvedTheme });
  }, [arming, phase, isEmpty, timingDraft, textInput, resolvedTheme, startSession]);

  let content;
  if (phase === 'picking') {
    content = (
      <PickingView
        stopping={stopping}
        onCancel={() => {
          void cancelPick();
        }}
      />
    );
  } else if (phase === 'countdown' || phase === 'active' || phase === 'paused') {
    content = (
      <RunningView
        phase={phase}
        progress={progress}
        timeLeftText={runningTimeLeftText(phase, plan, sessionState, countdownRemainingMs)}
        pauseBusy={pauseBusy}
        stopping={stopping}
        onTogglePause={() => {
          void togglePause();
        }}
        onStop={() => {
          void stopSession();
        }}
      />
    );
  } else if (phase === 'completed') {
    content = (
      <CompletedView summary={buildCompletedSummary(plan, sessionState)} onDone={dismiss} />
    );
  } else if (phase === 'aborted' || phase === 'error') {
    content = (
      <StoppedView
        phase={phase}
        reasonText={describeStoppedReason(phase, sessionState, sessionError)}
        resumable={resumable}
        resumeBusy={resumeBusy}
        onResume={() => {
          void resumeSession();
        }}
        onBack={dismiss}
      />
    );
  } else if (view === 'settings') {
    content = (
      <SettingsView
        draft={timingDraft}
        parsed={parsedTiming}
        errors={timingErrors}
        theme={theme}
        onThemeChange={handleThemeChange}
        onDraftField={handleDraftField}
        onLockKeyboardChange={handleLockKeyboardChange}
        onReset={handleResetTiming}
        onBack={handleCloseSettings}
      />
    );
  } else {
    content = (
      <MainView
        text={textInput}
        maxChars={MAX_INPUT_CHARS}
        stats={liveStats}
        etaText={planSummary?.etaText ?? null}
        mode={mode}
        speedWpm={speedWpm}
        sliderValue={wpmToSlider(speedWpm)}
        typos={typos}
        errors={errors}
        warnings={warnings}
        canPick={canPick}
        pending={pending}
        arming={arming}
        onTextChange={handleTextChange}
        onClear={handleClearText}
        onModeChange={handleModeChange}
        onSpeedInput={handleSpeedInput}
        onTyposChange={handleTyposChange}
        onPick={handlePick}
        onOpenSettings={handleOpenSettings}
      />
    );
  }

  return (
    <div
      class="app"
      data-phase={phase}
      data-view={view}
      data-theme={resolvedTheme}
      data-testid="app"
    >
      {content}
    </div>
  );
}
