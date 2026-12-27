import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DEFAULT_TIMING, MAX_INPUT_CHARS, PROFILE_PRESETS, getTimingIssues } from '../core';
import type { Plan, ProfileId, TimingConfig, TimingMode } from '../core/types';
import { ErrorBanner } from './components/ErrorBanner';
import { LockIcon, LogoMark } from './components/Icons';
import { PlanCard } from './components/PlanCard';
import { RhythmCard } from './components/RhythmCard';
import { ScriptCard } from './components/ScriptCard';
import { TimelineCard } from './components/TimelineCard';
import { TransportDock } from './components/TransportDock';
import { WarningList } from './components/WarningList';
import { useSession } from './hooks/useSession';
import { isLivePhase } from './lib/chrome';
import { errorMessage } from './lib/format';
import {
  buildPlanSummary,
  collectWarnings,
  computePlan,
  infeasibleWarning,
  parsePinDraft,
  safeTextStats,
} from './lib/plan';
import {
  SETTINGS_VERSION,
  loadDraftText,
  loadSettings,
  saveDraftText,
  saveSettings,
  type StoredSettings,
} from './lib/persistence';
import { buildSessionStatus, computeProgress } from './lib/sessionText';
import {
  cloneTiming,
  draftFromTiming,
  parseSeedText,
  parseTimingDraft,
  randomSeed,
  timingEquals,
  type TimingDraft,
  type TimingDraftFieldKey,
} from './lib/timingDraft';

/** Plan regeneration debounce (ms) whenever text, timing, seed, toggles or pins change. */
const PLAN_DEBOUNCE_MS = 120;
/** Debounce (ms) before persisting edits to chrome.storage. */
const PERSIST_DEBOUNCE_MS = 150;

/** Initial timing is always a deep copy; presets/defaults are never mutated. */
const INITIAL_TIMING: TimingConfig = cloneTiming(DEFAULT_TIMING);
const DEFAULT_DURATION_MS = INITIAL_TIMING.targetDurationMs > 0 ? INITIAL_TIMING.targetDurationMs : 60_000;

interface PlanState {
  plan: Plan | null;
  errors: string[];
  normalizedWarnings: string[];
}

const EMPTY_PLAN_STATE: PlanState = { plan: null, errors: [], normalizedWarnings: [] };

function matchingProfile(timing: TimingConfig): ProfileId {
  const preset = PROFILE_PRESETS.find((candidate) => timingEquals(candidate.timing, timing));
  return preset ? preset.id : 'custom';
}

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

export function App() {
  const [textInput, setTextInput] = useState('');
  const [seedInput, setSeedInput] = useState('1337');
  const [profileId, setProfileId] = useState<ProfileId>(() => matchingProfile(INITIAL_TIMING));
  const [timingDraft, setTimingDraft] = useState<TimingDraft>(() => draftFromTiming(INITIAL_TIMING));
  const lastValidDurationRef = useRef<number>(DEFAULT_DURATION_MS);

  const [disabledEventIds, setDisabledEventIds] = useState<string[]>([]);
  const [pins, setPins] = useState<Record<string, number>>({});
  const [pinDrafts, setPinDrafts] = useState<Record<string, string>>({});
  const [planState, setPlanState] = useState<PlanState>(EMPTY_PLAN_STATE);

  const {
    phase,
    sessionState,
    sessionError,
    arming,
    stopping,
    pauseBusy,
    resumeBusy,
    liveSpeed,
    countdownRemainingMs,
    start: startSession,
    stop: stopSession,
    togglePause,
    resume: resumeSession,
    updateLiveSpeed,
  } = useSession();

  const isEmpty = textInput.trim().length === 0;
  const seedParse = useMemo(() => parseSeedText(seedInput), [seedInput]);

  // --- Persistence: settings in storage.local, draft text in storage.session
  // Hydrate once on mount before any save effect may run, so defaults never
  // overwrite stored values.
  const hydratedRef = useRef(false);
  const latestDraftRef = useRef(textInput);
  latestDraftRef.current = textInput;
  const latestSettingsRef = useRef<StoredSettings | null>(null);
  latestSettingsRef.current = {
    version: SETTINGS_VERSION,
    profileId,
    timingDraft,
    seedInput,
    disabledEventIds,
    pins,
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [settings, draft] = await Promise.all([loadSettings(), loadDraftText()]);
      if (cancelled) return;
      setSeedInput(settings.seedInput);
      setProfileId(settings.profileId);
      setTimingDraft(settings.timingDraft);
      setDisabledEventIds(settings.disabledEventIds);
      setPins(settings.pins);
      const parsed = parseTimingDraft(settings.timingDraft, lastValidDurationRef.current);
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
      void saveSettings({
        version: SETTINGS_VERSION,
        profileId,
        timingDraft,
        seedInput,
        disabledEventIds,
        pins,
      });
    }, PERSIST_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [profileId, timingDraft, seedInput, disabledEventIds, pins]);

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
    if (parsedTiming.validDurationMs !== null) lastValidDurationRef.current = parsedTiming.validDurationMs;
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

  // --- Debounced plan generation ------------------------------------------
  useEffect(() => {
    if (isEmpty) {
      setPlanState((prev) =>
        prev.plan === null && prev.errors.length === 0 && prev.normalizedWarnings.length === 0
          ? prev
          : EMPTY_PLAN_STATE,
      );
      return;
    }
    if (!timing || timingIssues.length > 0 || seedParse.error !== null) {
      // Invalid numeric input, seed or timing: no plan until resolved.
      setPlanState((prev) =>
        prev.plan === null && prev.errors.length === 0 && prev.normalizedWarnings.length === 0
          ? prev
          : EMPTY_PLAN_STATE,
      );
      return;
    }
    const handle = window.setTimeout(() => {
      const result = computePlan({ text: textInput, timing, seedInput, disabledEventIds, pins });
      setPlanState({
        plan: result.plan,
        errors: result.errors,
        normalizedWarnings: result.normalizedWarnings,
      });
    }, PLAN_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [isEmpty, textInput, timing, timingIssues, seedInput, seedParse.error, disabledEventIds, pins]);

  const plan = planState.plan;
  const planSummary = useMemo(() => (plan ? buildPlanSummary(plan) : null), [plan]);
  const infeasible = useMemo(() => (plan ? infeasibleWarning(plan) : null), [plan]);
  const warnings = useMemo(
    () => collectWarnings(plan, planState.normalizedWarnings, isEmpty),
    [plan, planState.normalizedWarnings, isEmpty],
  );
  const liveStats = useMemo(() => safeTextStats(textInput), [textInput]);

  // --- Errors / readiness --------------------------------------------------
  const planErrors = useMemo(() => {
    if (isEmpty) return [];
    const messages: string[] = [];
    for (const error of parsedTiming.errors) messages.push(error);
    for (const issue of timingIssues) messages.push(issue);
    if (seedParse.error) messages.push(seedParse.error);
    for (const error of planState.errors) messages.push(error);
    // Defensive: input/engine NUL rejection can also surface via normalizeInput.
    if (textInput.includes('\u0000') && !messages.some((message) => /NUL/i.test(message))) {
      messages.push('Input text contains a NUL character (U+0000), which is not supported.');
    }
    return uniqueMessages(messages);
  }, [isEmpty, parsedTiming.errors, timingIssues, seedParse.error, planState.errors, textInput]);

  const errors = useMemo(() => {
    const all = [...planErrors];
    if (sessionError) all.push(sessionError);
    return uniqueMessages(all);
  }, [planErrors, sessionError]);

  const live = isLivePhase(phase);
  const locked = live || arming;
  const planIsValid =
    !isEmpty && timing !== null && parsedTiming.errors.length === 0 && timingIssues.length === 0 && seedParse.error === null && plan !== null && planState.errors.length === 0;
  const canStart = planIsValid && plan !== null && plan.stats.feasible && !live && !arming;

  let startHint = 'Send the plan to the active web page and start the countdown.';
  if (live) startHint = 'Stop the current session before starting another.';
  else if (arming) startHint = 'Checking the page…';
  else if (isEmpty) startHint = 'Paste text to build a plan first.';
  else if (errors.length > 0 || planErrors.length > 0) startHint = 'Resolve the blocking issues before starting.';
  else if (plan && !plan.stats.feasible) startHint = 'Target timing is out of range for this text.';

  const statusText = buildSessionStatus({
    phase,
    plan,
    sessionState,
    countdownRemainingMs,
    arming,
    stopping,
    sessionError,
  });
  const progress = computeProgress(phase, plan, sessionState);

  // --- Text & seed handlers ------------------------------------------------
  const handleTextChange = useCallback((value: string) => {
    // Raw script edits keep the event toggles and pause pins: those settings
    // are keyed by deterministic ids and stay meaningful while refining text.
    // The explicit Clear button resets them along with the script.
    setTextInput(value);
  }, []);

  const handleClearText = useCallback(() => {
    setTextInput('');
    setDisabledEventIds([]);
    setPins({});
    setPinDrafts({});
  }, []);

  const handleSeedChange = useCallback((value: string) => setSeedInput(value), []);
  const handleRerollSeed = useCallback(() => setSeedInput(String(randomSeed())), []);

  // --- Timing handlers -------------------------------------------------------
  const handleProfileChange = useCallback((next: ProfileId) => {
    if (next === 'custom') {
      setProfileId('custom');
      return;
    }
    const preset = PROFILE_PRESETS.find((candidate) => candidate.id === next);
    if (!preset) return;
    // Deep copy: the preset object is never handed to state or the engine.
    const copy = cloneTiming(preset.timing);
    setProfileId(preset.id);
    setTimingDraft(draftFromTiming(copy));
    if (copy.targetDurationMs > 0) lastValidDurationRef.current = copy.targetDurationMs;
  }, []);

  const handleDraftField = useCallback((key: TimingDraftFieldKey, value: string) => {
    setTimingDraft((prev) => {
      if (prev[key] === value) return prev;
      const next = { ...prev, [key]: value };
      // Editing the pacing target leaves Instant mode; randomness/pause knobs
      // still apply to the instant plan.
      if (key === 'targetWpm' || key === 'targetDuration') next.instant = false;
      return next;
    });
    setProfileId('custom');
  }, []);

  const handleLockKeyboardChange = useCallback((enabled: boolean) => {
    setTimingDraft((prev) => (prev.lockKeyboard === enabled ? prev : { ...prev, lockKeyboard: enabled }));
    setProfileId('custom');
  }, []);

  const handleModeChange = useCallback(
    (mode: TimingMode) => {
      if (timingDraft.mode === mode) return;
      setTimingDraft((prev) => ({ ...prev, mode, instant: false }));
      setProfileId('custom');
    },
    [timingDraft.mode],
  );

  const handleResetTiming = useCallback(() => {
    const fresh = cloneTiming(DEFAULT_TIMING);
    setTimingDraft(draftFromTiming(fresh));
    setProfileId(matchingProfile(fresh));
    if (fresh.targetDurationMs > 0) lastValidDurationRef.current = fresh.targetDurationMs;
  }, []);

  // --- Timeline handlers -----------------------------------------------------
  const handleToggleEvent = useCallback((eventId: string, enabled: boolean) => {
    setDisabledEventIds((prev) => {
      const alreadyDisabled = prev.includes(eventId);
      if (enabled) return alreadyDisabled ? prev.filter((id) => id !== eventId) : prev;
      return alreadyDisabled ? prev : [...prev, eventId];
    });
  }, []);

  const handlePinInput = useCallback((opId: string, raw: string) => {
    setPinDrafts((prev) => ({ ...prev, [opId]: raw }));
    const parsed = parsePinDraft(raw);
    setPins((prev) => {
      // Keep any existing pin while the draft is temporarily invalid.
      if (parsed.value === null) return prev;
      if (prev[opId] === parsed.value) return prev;
      return { ...prev, [opId]: parsed.value };
    });
  }, []);

  const handlePinReset = useCallback((opId: string) => {
    setPinDrafts((prev) => {
      if (!(opId in prev)) return prev;
      const next = { ...prev };
      delete next[opId];
      return next;
    });
    setPins((prev) => {
      if (!(opId in prev)) return prev;
      const next = { ...prev };
      delete next[opId];
      return next;
    });
  }, []);

  // --- Start: re-validate synchronously so the armed plan always matches the inputs.
  const handleStart = useCallback(async () => {
    if (arming || isLivePhase(phase) || isEmpty) return;
    const parsedNow = parseTimingDraft(timingDraft, lastValidDurationRef.current);
    if (!parsedNow.timing) {
      setPlanState(EMPTY_PLAN_STATE);
      return;
    }
    const computed = computePlan({ text: textInput, timing: parsedNow.timing, seedInput, disabledEventIds, pins });
    setPlanState({
      plan: computed.plan,
      errors: computed.errors,
      normalizedWarnings: computed.normalizedWarnings,
    });
    if (!computed.plan || computed.errors.length > 0 || !computed.plan.stats.feasible) return;
    await startSession(computed.plan);
  }, [arming, phase, isEmpty, timingDraft, textInput, seedInput, disabledEventIds, pins, startSession]);

  const handleStop = useCallback(() => {
    void stopSession();
  }, [stopSession]);

  const handleTogglePause = useCallback(() => {
    void togglePause();
  }, [togglePause]);

  const handleResume = useCallback(() => {
    void resumeSession();
  }, [resumeSession]);

  return (
    <form
      class="app"
      data-live={live ? 'true' : 'false'}
      noValidate
      onSubmit={(event) => event.preventDefault()}
    >
      <header class="topbar">
        <div class="brand">
          <LogoMark class="brand__mark" />
          <h1 class="brand__name">Typegait</h1>
        </div>
        <span class="local-chip" title="Nothing leaves this browser">
          <LockIcon class="icon icon--xs" />
          <span>Local only</span>
        </span>
      </header>

      <main class="workspace">
        <ErrorBanner errors={errors} />

        <ScriptCard
          value={textInput}
          stats={liveStats}
          maxChars={MAX_INPUT_CHARS}
          seed={seedInput}
          seedInvalid={!isEmpty && seedParse.error !== null}
          disabled={locked}
          onChange={handleTextChange}
          onClear={handleClearText}
          onSeedChange={handleSeedChange}
          onRerollSeed={handleRerollSeed}
        />

        <RhythmCard
          draft={timingDraft}
          parsed={parsedTiming}
          profileId={profileId}
          plan={plan}
          locked={locked}
          onProfileChange={handleProfileChange}
          onDraftField={handleDraftField}
          onModeChange={handleModeChange}
          onLockKeyboardChange={handleLockKeyboardChange}
          onResetTiming={handleResetTiming}
        />

        <WarningList warnings={warnings} />

        <TimelineCard
          plan={plan}
          disabledEventIds={disabledEventIds}
          pins={pins}
          pinDrafts={pinDrafts}
          locked={locked}
          onToggleEvent={handleToggleEvent}
          onPinInput={handlePinInput}
          onPinReset={handlePinReset}
        />
      </main>

      <TransportDock
        phase={phase}
        statusText={statusText}
        sessionState={sessionState}
        progress={progress}
        countdownRemainingMs={countdownRemainingMs}
        liveSpeed={liveSpeed}
        canStart={canStart}
        startHint={startHint}
        arming={arming}
        stopping={stopping}
        pauseBusy={pauseBusy}
        resumeBusy={resumeBusy}
        onStart={() => {
          void handleStart();
        }}
        onStop={handleStop}
        onTogglePause={handleTogglePause}
        onResume={handleResume}
        onLiveSpeed={updateLiveSpeed}
      >
        <PlanCard
          plan={plan}
          summary={planSummary}
          empty={isEmpty}
          blocked={planErrors.length > 0}
          infeasible={infeasible}
        />
      </TransportDock>
    </form>
  );
}
