# Internal contracts

This document freezes the interfaces the implementation is built against. The current frozen engine versions are `ENGINE_VERSION = "1.3.0"` and `ALGORITHM_VERSION = "1.3.0"`.

## Core (`src/core`)

Public API exported from `src/core/index.ts`:

```ts
export const ENGINE_VERSION: string;      // "1.3.0"
export const ALGORITHM_VERSION: string;   // "1.3.0"
export const MAX_INPUT_CHARS = 50_000;
export const WPM_MIN = 10;
export const WPM_MAX = 10_000;
export const DURATION_MIN_MS = 500;
export const DURATION_MAX_MS = 3_600_000;
export const COUNTDOWN_MIN_SEC = 0;
export const COUNTDOWN_MAX_SEC = 15;
export const MISTAKE_RATE_MIN = 0;
export const MISTAKE_RATE_MAX = 10;
export const REWRITE_RATE_MIN = 0;
export const REWRITE_RATE_MAX = 20;
export const PAUSE_SCALE_MIN = 0.25;
export const PAUSE_SCALE_MAX = 2;
export const DEFAULT_TIMING: TimingConfig;
export const PROFILE_PRESETS: ProfilePreset[];

export function normalizeInput(input: string): NormalizedInput;
export function countTextStats(text: string): TextStats;
export function getTimingIssues(timing: TimingConfig): string[];
export function generatePlan(request: PlanRequest): Plan;
export function replayPlan(plan: Pick<Plan, 'ops'>): string;
export function validatePlan(plan: Plan): PlanValidation;
```

Engine rules:

- Pure and deterministic. No `Date`, `Math.random`, timers, DOM or Chrome APIs.
- `generatePlan` throws `Error` with a clear message for invalid input/timing.
- CRLF and CR normalize to LF. NUL is rejected. Every other character is preserved.
- Ops are sequential; `delayMs` is the wait before the op. Pauses are timed ops.
- `type.text` is one grapheme cluster. Safe edit zones are ASCII printable non-control
  characters; backspace only happens inside safe runs and never crosses a line break,
  tab, non-ASCII grapheme or a non-ASCII character.
- `notice` pauses mark the start of a mistake correction or phrase rewind and sample
  `detectionDelayMs` (times `pauseScale`).
- Mistake and rewrite selection must be identical for the same text, timing rates and
  seed regardless of disabled events (event ids are stable).
- Pauses inserted for structure use semantic anchors so unrelated toggles do not rename
  their ids.
- `replayPlan` applies `type` (append) and `backspace` (pop one grapheme).
- `validatePlan` proves exact replay and rejects empty/backspace-underflow plans.
- `stats.mistakes` and `stats.rewinds` count enabled events only.
- `stats.activeWpm = (chars / 5) / (activeDelayMs / 60000)`.
- `stats.wallWpm = (chars / 5) / (totalDelayMs / 60000)`.
- Per-op type delays are sampled deterministically with a skewed lognormal spread that
  grows with `rhythmVariation` (`sigma = 0.14 + 0.46 * rhythmVariation`, factor clamped
  to `0.25–4`), plus an occasional hesitation multiplier (`1.25–1.95×`) with probability
  `0.06 + 0.16 * rhythmVariation`. Character class, punctuation slowdown, and role scale
  the raw sample. The same seed, timing, and op identity always produce the same delay.
- In `wpm` mode, unpinned active ops are solved to hit `targetWpm`'s active typing time.
  The solver water-fills the budget above each unpinned ordering's lower bound in
  proportion to its sampled raw delay, respecting per-entry caps, so relative random
  spread survives at high speed instead of flattening to the floor. Both
  `activeDelayBoundsMs.minMs` and `backspaceIntervalMs.minMs` are `1 ms`, keeping
  targets up to 10,000 WPM feasible when the text allows. If a target is impossible,
  return the closest feasible plan and set `stats.feasible = false` with
  `infeasibleReason`.
- In `duration` mode, unpinned ops are scaled by one common factor to hit
  `targetDurationMs` (subject to each op category's bounds). If impossible, set
  `stats.feasible = false` and report `feasibleMinMs`/`feasibleMaxMs`.
- Pinned delay values override solved delays, survive retiming, and are excluded from
  the corresponding solve. They are always respected exactly.
- Duration feasibility range is returned for both modes.
- `TimingConfig.lockKeyboard` is a required boolean option (`true` blocks physical key
  presses in the page while a session is running; `false` keeps abort-on-typing). It is
  validated (`true` or `false`), cloned by `cloneTiming`, and defaults to `true` in
  `DEFAULT_TIMING` and every `PROFILE_PRESETS` entry.
- `TimingConfig.instant` is an optional boolean (`true` runs the full deterministic plan at
  copy-paste speed; omitted or `false` keeps normal WPM/duration pacing). It is validated
  when present (`true` or `false`), cloned by `cloneTiming` only when `true`, and compared
  by timing equality. In instant mode `solveTiming` keeps every emitted op (mistakes,
  backspaces, corrections, rewinds, pauses, and pinned ops) and sets every `delayMs` to
  `0`; pins are ignored for pacing. Event selection and op IDs/kinds are identical with
  and without `instant`. Instant plans are always feasible (`feasibleMinMs = feasibleMaxMs
  = 0`) and report `activeWpm = wallWpm = 0`.

Built-in timing profiles (`PROFILE_PRESETS`, in declaration order):

| Id | Label | Target WPM | Notes |
| --- | --- | --- | --- |
| `careful` | Careful | 36 | Slow, deliberate typing with few mistakes and short pauses |
| `average` | Average | 62 | Equals `DEFAULT_TIMING` |
| `casual` | Casual | 48 | Relaxed everyday pace, more slips and longer pauses |
| `fast` | Fast | 140 | Brisk, confident typing with rapid corrections |
| `turbo` | Turbo | 350 | Very fast, fluent bursts with minimal hesitation |
| `warp` | Warp | 1,000 | Blistering speed for bulk entry and long passages |
| `lightspeed` | Lightspeed | 6,000 | Instant-feeling burst for massive text with tiny human pauses |
| `instant` | Instant | 10,000 (ignored) | Copy-paste speed: full deterministic plan with every delay set to zero; ignores speed, pauses, and pins |
| `distracted` | Distracted | 42 | Slow and error-prone, with frequent rewinds and long pauses |

Built-in presets are an engine contract only. The main screen exposes three pace modes (**Natural** 62 WPM, **Fast** 140 WPM, **Instant** copy-paste speed with `instant: true` and target WPM 10,000) and a logarithmic 10–10,000 WPM slider in Natural/Fast; it no longer renders a profile select, seed input, pins, event toggles, or timeline. Editing the WPM or duration target, or switching mode, clears `instant`; editing randomness/pause knobs keeps it. Detailed rates, delay ranges, countdown, keyboard lock, and theme live in Settings.

## Side panel

- **Surface.** The toolbar action opens the Chrome side panel (`chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`). There is no manifest popup and no `popup.html`. Per-tab panels load `sidepanel.html?tabId=<id>`; a panel without a tab id targets the active `http`/`https` tab. `src/sidepanel/index.html` references `./sidepanel.css` and `./sidepanel.js`.
- **Stack and theme.** Preact + TypeScript bundled into `dist/sidepanel.js`; warm-neutral light and dark palettes as CSS custom properties, applied through `data-theme="light|dark"` on `<html>` and on the root `div.app` (`data-testid="app"`, also carrying `data-phase`, `data-view`, `data-theme`). The theme setting is `system` (follows `prefers-color-scheme`), `light`, or `dark`. Body text is at least 13px and interactive controls have visible `:focus-visible` outlines. No external fonts or images.
- **Views.** The panel renders one view at a time:
  - `view-main` (idle or idle with a session error): `Header` with brand, `status-pill` (`data-phase="idle"`, label `Ready`), `Local` chip, and `settings-button`; `text-input` with `clear-text-button`; `plan-summary` meta row with `word-count`, `estimated-time`, and character count; `error-banner` and `warning-list` when applicable; pace group with `pace-readout`, segmented mode radios `mode-natural` / `mode-fast` / `mode-instant`, `wpm-slider` and `speed-value` (hidden in Instant), or `instant-hint` in Instant; typos group `typos-off` / `typos-few` / `typos-lots` with `typos-custom` hint (`Custom rates in Settings`) when detailed rates match no preset; primary `pick-button` (**Pick field & type**) with `pick-hint`.
  - `view-settings`: `settings-back-button`, `reset-settings-button` (**Reset typing defaults**), Appearance theme radios `theme-system` / `theme-light` / `theme-dark`, Typing `countdown-input` (0–15 s) and `lock-keyboard-input` (**Block keys while running**), Detailed rates `mistake-rate-input`, `rewrite-rate-input`, `pause-scale-input`, `rhythm-variation-input`, `punctuation-slowdown-input`, `distraction-rate-input`, `immediate-correction-input`, and `advanced-section` disclosure with range pairs (`key-min`/`key-max`, `backspace-min`/`backspace-max`, `detection-min`/`detection-max`, `comma-min`/`comma-max`, `sentence-min`/`sentence-max`, `paragraph-min`/`paragraph-max`, `distraction-min`/`distraction-max`). Invalid timing blocks picking and is listed in `error-banner`; inline per-field errors are also shown.
  - `view-picking` (phase `picking`): `status-pill` (`data-phase="picking"`, label `Pick a field`), `session-status-text`, `<kbd>Esc</kbd>` hint, and `cancel-pick-button` (**Cancel**, `Cancelling…` while stopping).
  - `view-running` (`countdown`, `active`, `paused`): only `status-pill` (`Get ready` / `Typing` / `Paused` with `data-phase`), `time-left`, `progress-bar` (`role="progressbar"`, `aria-valuenow` percent), `progress-text`, `pause-button` (**Pause**, labelled **Continue** while paused), and `stop-button` (**Stop**). No other inputs or links are rendered.
  - `view-aborted` / `view-error` (terminal `aborted` / `error`): `status-pill` (`Stopped` / `Error`), plain-language reason in `session-status-text`, `resume-button` (**Continue**) only when `phase === 'aborted'` and `sessionState.resumable === true`, and `back-button` (**Back**) to dismiss.
  - `view-completed` (terminal `completed`): `status-pill` (`Done`), typed-character/elapsed summary in `session-status-text`, and `done-button` (**Done**) to dismiss.
- **Picking flow.** Clicking `pick-button` recomputes and validates the plan synchronously, sets local phase `picking`, and sends `TG_PICK` with `{ plan, countdownMs, sessionId, theme }` (`theme` is the resolved `light`/`dark`). The countdown starts only inside the content script after a valid pick. `cancelPick()` sends `TG_CANCEL_PICK` and resets locally (with a timeout fallback); the `TG_PICK_CANCELLED` broadcast for the matching `sessionId` resets the panel to idle. An external abort while picking resets to idle and shows `Picker closed — <reason>.` in `error-banner` on the main screen.
- **Messaging.** Sends `TG_PICK`, `TG_CANCEL_PICK`, `TG_TOGGLE_PAUSE`, `TG_RESUME`, `TG_ABORT`, `TG_SET_SPEED`, `TG_PING`, `TG_GET_STATE`, and `TG_DISMISS_HUD`. The UI no longer exposes live speed trim, so `TG_SET_SPEED` is only a hook/engine capability. Handles `TG_STATE`, `TG_EXTERNAL_ABORT`, and `TG_PICK_CANCELLED`. `dismiss()` is accepted only in terminal phases, sends `TG_DISMISS_HUD`, and returns to idle.
- **Per-tab hydration.** Reads `?tabId=<id>` from the panel URL (`readPanelTabId`); picking targets that tab when it is a valid http(s) page, else the active http(s) tab. On mount and when the panel becomes visible with no session of its own, it queries the content script's `TG_GET_STATE` and, only if unreachable, accepts the background worker's memory-only cached terminal state. `TG_STATE` is accepted only for the current session id from the owning tab. Commands go to the tab that owns the session. After a terminal phase, the panel accepts only strictly newer sequenced states for the same session when they correspond to an explicit Continue (panel `resumeBusy` or HUD-initiated continuation of a resumable abort); stale, equal-sequence, or foreign-session states are ignored.
- **Persistence (`src/sidepanel/lib/persistence.ts`).** Storage split:
  - `typegait.settings` in `chrome.storage.local`, version 2: `{ version: 2, theme: 'system' | 'light' | 'dark', mode: 'natural' | 'fast' | 'instant', timingDraft }` where `timingDraft` holds the string/boolean fields of `TimingDraft` (`mode`, `targetWpm`, `targetDuration`, `countdownSec`, mistake/rewrite/pause/rhythm/punctuation/distraction/immediate-correction fields, the seven advanced min/max delay ranges, `lockKeyboard`, `instant`). `sanitizeSettings` validates field by field, migrates v1 payloads (`profileId` in fast/turbo/warp/lightspeed → `fast`, `timingDraft.instant` → `instant`, otherwise `natural`), drops legacy `seedInput`/`disabledEventIds`/`pins`, and normalizes Instant to `instant: true` with `targetWpm: "10000"`. Explicit v2 `mode` wins.
  - `typegait.draftText` in `chrome.storage.session`: the pasted draft text only; removed when cleared.
  - Hydration runs once on mount before any save; saves debounce at 150 ms with a `pagehide` flush; all storage failures are swallowed.
- **Pace model (`src/sidepanel/lib/pace.ts`).** `NATURAL_WPM = 62`, `FAST_WPM = 140`, `INSTANT_WPM = WPM_MAX = 10000`; `TYPOS_PRESETS` maps Off → (0, 0), Few → (2.2, 1.2), Lots → (4.5, 3) for mistake rate per 100 chars and rewrite rate per 100 words; `modeFromDraft`/`applyMode`/`typosFromDraft`/`applyTypos` derive and apply the UI state; the slider maps positions 0–1000 logarithmically (`wpmToSlider`/`sliderToWpm`), with position 0 = 10 WPM and 1000 = 10,000 WPM.
- **Plan summary.** Shows word count, estimated time (`~m:ss`), and character count only; WPM/Instant live in `pace-readout`/`speed-value`/`instant-hint`.

Required `data-testid` attributes rendered by the Phase 2 UI:

- `app`, `view-main`, `view-settings`, `view-picking`, `view-running`, `view-aborted`, `view-error`, `view-completed`
- `settings-button`, `settings-back-button`, `reset-settings-button`
- `text-input`, `clear-text-button`, `plan-summary`, `word-count`, `estimated-time`, `error-banner`, `warning-list`, `status-pill`
- `pace-readout`, `mode-natural`, `mode-fast`, `mode-instant`, `wpm-slider`, `speed-value`, `instant-hint`
- `typos-off`, `typos-few`, `typos-lots`, `typos-custom`, `pick-button`, `pick-hint`
- `theme-system`, `theme-light`, `theme-dark`, `countdown-input`, `lock-keyboard-input`, `mistake-rate-input`, `rewrite-rate-input`, `pause-scale-input`, `rhythm-variation-input`, `punctuation-slowdown-input`, `distraction-rate-input`, `immediate-correction-input`, `advanced-section`, `key-min`, `key-max`, `backspace-min`, `backspace-max`, `detection-min`, `detection-max`, `comma-min`, `comma-max`, `sentence-min`, `sentence-max`, `paragraph-min`, `paragraph-max`, `distraction-min`, `distraction-max`
- `session-status-text`, `cancel-pick-button`, `time-left`, `progress-bar`, `progress-text`, `pause-button`, `stop-button`, `resume-button`, `back-button`, `done-button`

`status-pill` carries `data-phase` with the current phase (`idle`, `picking`, `countdown`, `active`, `paused`, `completed`, `aborted`, or `error`).

- **In-page picker and HUD theme.** `TG_PICK` forwards the resolved `theme`; the content script applies it as `data-theme="light|dark"` on the picker root and HUD panel, falling back to `prefers-color-scheme` when omitted.

## Content script

- Injected programmatically by the side-panel UI via `chrome.scripting.executeScript` (ping first, inject if missing). Idempotent initialization.
- **Picking phase (`TG_PICK`).** `pick(message)` validates the message like `TG_ARM`, adopts the plan/session id, sets phase `picking`, and mounts `FieldPicker` in an open shadow root on host `#typegait-picker-host` without focusing, locking, or editing anything. The picker root `[data-testid="field-picker"]` carries `data-state="ready|valid|invalid"` and optional `data-theme`; it contains `picker-banner` (`Click a text field to type into it. Esc cancels.` / `Click to type here.` / `This field cannot be used. Pick another text field or press Esc.`), `picker-highlight` (`data-kind="valid|invalid"`), and `picker-reason` (hidden unless an editable candidate fails validation).
  - `checkTarget` validates supported editable controls, visibility, non-HUD nodes, plan preflight (password, unsupported input types, newline-incompatible single-line fields, `maxLength` peak overflow, read-only/disabled), and plain contenteditable markup. Non-editable targets resolve to no candidate (hover shows no highlight; clicking shows banner `That is not a text field. Click a text input, textarea, or editable area.`, root stays `ready`).
  - Hover highlights valid candidates green and invalid candidates red with the plain reason; clicking an invalid candidate is prevented, leaves the picker active, and explains why. Clicking a valid candidate calls `onSelect` → controller `onPicked`, which re-checks connection/target/inspect, focuses the field, runs adapter `capture()` + `preflight(plan)`, and only then stops the picker and starts the countdown (`beginCountdown(target, countdownMs)`). Any failure keeps the picker active with the reason and zero edits.
  - `Esc` (window keydown capture) or `TG_CANCEL_PICK` runs `cancelPick()`: only valid in `picking`, tears down picker/plan, sets phase `idle`, clears `sessionId`, and broadcasts `TG_PICK_CANCELLED { sessionId }`. `TG_ABORT` during picking cancels the picker the same way. `TG_ARM`/`TG_PICK` return `{ ok: false, phase, error: 'busy' }` while picking or running. `pick()`/`cancelPick()` return `{ ok, phase, sessionId? }`; `cancelPick()` returns `{ ok: false, phase }` when not picking.
  - `finishCountdown` verifies the pending picked target is still connected and focused before locking; focus moved away during countdown ends in phase `error` (`focus-change`) with zero edits. `TG_ARM` remains a legacy flow (captures `document.activeElement` at countdown end; no picker) for tests/back-compat.
- **HUD.** Open shadow root on `#typegait-hud-host`: `data-testid="hud"` (warm-neutral light/dark via `data-theme`, attributes `data-phase`, `data-keyboard-lock="on|off"`, `data-reason-code` when aborted/error), `hud-status`, `hud-progress`, `hud-detail`, and buttons `hud-pause` (**Pause** / **Continue** while paused, enabled in `countdown`/`active`/`paused`), `hud-resume` (**Continue**, shown/enabled only for resumable `aborted`), `hud-stop` (**Stop**), `hud-dismiss` (**Dismiss**, terminal phases only). In terminal phases Pause and Stop are hidden; resumable aborts show Continue and Dismiss, other terminal states show only Dismiss. Typography is 13px with `:focus-visible` outlines. HUD mousedown handlers prevent focus from leaving the locked field.
- **Capture and adapters.** Countdown ends and the controller captures the target (picked target or focused element), validates visibility/eligibility/preflight, and locks only after every check passes. Supported adapters: text-like `<input>` (text/search/email/url/tel), `<textarea>`, and plain `contenteditable`. Password fields, non-editable targets, unsupported input types, nested/rich/multiline contenteditable, non-collapsed selections, hidden targets, `aria-disabled="true"` targets, and `maxLength` overflow are rejected. Existing plain text is allowed when the caret is collapsed: the plan is inserted at the locked caret and the whole field is verified as initial prefix + typed ops + initial suffix. Email inputs use value-only capture/verification with caret sentinel `-1`. Newlines are rejected on single-line inputs and contenteditable; textarea supports LF.
- **Error vs abort.** Capture/preflight rejection (invalid target, hidden target, unsupported newline plan, maxLength, non-collapsed selection, focus moved during countdown) ends in phase `error` with zero edits and reasonCode `unsupported-target`, `target-readonly`, `selection-moved`, `focus-change`, `target-gone`, or `error`. Runtime violations after lock end in phase `aborted`.
- **Aborts and recovery.** Target loss, focus change to another element, selection/caret drift, value drift, target DOM removal, navigation/unload, unexpected trusted typing (when keyboard lock is off), or verification failure hard-abort. Page visibility changes, window blur, focus moving to browser UI, and tab activation are not aborts. Closing or navigating the owning tab is terminal via the background worker and/or `beforeunload`/`pagehide`. Nothing auto-resumes or retries; the only continuation is explicit `TG_RESUME` for a resumable safety-guard abort (below).
- **Instant execution.** When the armed plan has `timing.instant === true`, after lock the controller runs `runInstantSession`: one non-timed `yieldToMain()` settle, then time-sliced batches bounded by `INSTANT_BATCH_MS = 8` ms and `INSTANT_BATCH_MAX_OPS = 400` operations. Every op still runs `guardLock()` and the same adapter edit with synchronous read-back verification and metrics; pause ops apply no DOM edit. After each batch the HUD updates and state is emitted at most about every 100 ms or on finish. Between batches it yields through `MessageChannel` (fallback `setTimeout(0)`), so background-tab timer throttling does not pace typing. Pausing exits the loop; Continue while instant bumps the generation and restarts `runSession(gen, currentOpIndex)` under a fresh generation. Guards, explicit Continue, Stop, and completion behave as in timed mode.
- **State query.** `TG_GET_STATE` responds synchronously with `{ ok: true, state: SessionState | null }`; `state` includes terminal states (retained for panel hydration) and is `null` only when idle.
- **Pause/Continue.** `TG_TOGGLE_PAUSE` is accepted in `countdown`, `active`, and `paused`. Paused during `countdown` (before lock): remaining countdown is frozen and reported as `SessionState.countdownRemainingMs`; no field is captured or locked; Continue restarts the frozen remainder. Paused during `active` (after lock): remainder of the current wait is frozen while the field stays locked and guards stay active; Continue resumes from the same remaining delay. Guards, navigation, and supervisor aborts still apply while paused; visibility changes and tab/window switches do not abort.
- **Keyboard lock.** In `countdown`/`active`/`paused` with `timing.lockKeyboard === true`, a window capture `keydown` listener ignores untrusted events, HUD-originated events, pure modifier keys, and the extension command combos (`Alt+Shift+P`, `Alt+Shift+X`), and cancels every other trusted keydown with `preventDefault()`, `stopPropagation()` and `stopImmediatePropagation()` without aborting. With `lockKeyboard === false`, trusted non-modifier typing keys during a locked phase abort with `input-detected`. Keyboard lock is page-level only; browser/OS shortcuts, keys while browser UI has focus, earlier capture-phase page listeners, and non-keyboard input are not prevented and remain guarded by aborts. `SessionState.keyboardLocked` is true while a running phase has lock enabled.
- **Resumable safety-guard abort and `TG_RESUME`.** Guard-originated aborts (`focus-change`, `selection-moved`, `input-detected`, `verification-failed`, `target-readonly`, `lock-lost`) call `abortWithRecovery`; when such an abort transitions to `aborted`, the controller retains a recovery snapshot (plan, ops, op count, `currentOpIndex`, locked target, adapter, expected `FieldState`, target label, metrics, elapsed time, speed factor) and emits `SessionState.resumable = true`. User Stop, external/supervisor/tab-close aborts, navigation, capture errors, completion, and teardown never retain a snapshot. `TG_RESUME` is accepted only while `phase === 'aborted'` with a snapshot: it restores live refs and runs `guardLock()` to re-verify the same element (connected, visible, editable, focused, exact expected value, expected caret/selection). On success it clears the snapshot, creates a fresh `TimingScheduler` with the preserved speed factor, sets phase `active`, increments the generation, reattaches safety listeners, emits state, and runs remaining ops from `currentOpIndex`. On failure it clears the snapshot and live refs, keeps `aborted`, records the failure `reasonCode`/`message`, emits a non-resumable state, and returns `{ ok: false, phase, error, reasonCode, message }` with no edits. Response shape `{ ok, phase, error?, reasonCode?, message? }`; running returns `{ ok: false, phase, error: 'A session is already running.' }`, no snapshot `{ ok: false, phase, error: 'Nothing to continue.' }`. Every emitted `SessionState` carries a monotonic per-controller `stateSeq`.
- **Speed factor.** `TG_SET_SPEED` (clamped 0.5–2.0, no Phase 2 UI controls it) rescales the un-elapsed remainder of the current unpinned wait and future unpinned ops; pinned waits stay real time; factor resets to 1 on each `TG_ARM`/`TG_PICK` and on terminal phases.
- **State updates.** Sends `TG_STATE` (throttled progress, immediate on phase changes; Instant at most about every 100 ms plus batch HUD updates and finish). Active phases (`picking`/`countdown`/`active`/`paused`) are registered per tab by the background worker in `chrome.storage.session` under `SESSION_STORAGE_KEY` as a JSON-encoded array of `{ tabId, windowId, sessionId }` records (ids only); terminal phases clear the matching tab's record.

## Background service worker

- Opens the side panel from the toolbar action: calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on module load, install, and startup (failures swallowed); the manifest declares no `action.default_popup`. For each http(s) tab it sets per-tab side panel options `{ tabId, path: "sidepanel.html?tabId=<tabId>", enabled: true }` on tab activation/update and on install/startup; failures are swallowed.
- Tracks live sessions in an in-memory Map keyed by tab id plus a memory-only latest state cache per tab. Persists only an ids-only JSON array of `{ tabId, windowId, sessionId }` records under `SESSION_STORAGE_KEY` (`typegait.activeSession`) in `chrome.storage.session`; restores on worker start and accepts the legacy single-record shape. Never stores text, plans, field values, or URLs. Active phases include `picking`, so closing or navigating a tab during picking cancels its picker.
- Does **not** abort on tab activation, window focus changes, or page visibility changes. It aborts only the owning session when its tab is removed or reports `status: "loading"`: clear that tab's registration and cached state, message the tab `TG_ABORT` when reachable (which cancels a picker during `picking`), and broadcast `TG_EXTERNAL_ABORT` to extension pages. Lifecycle events are serialized.
- Handles the `TG_PICK_CANCELLED` broadcast from the content script: validates a non-empty `sessionId` and clears the tab's live record and latest state only when the stored record's `sessionId` matches (then rewrites/removes the `typegait.activeSession` array for the sender tab).
- Routes `toggle-pause` and `abort-session` commands: with exactly one live session, send to that session's tab directly; otherwise query the active tab (`{ active: true, lastFocusedWindow: true }`) and send there (the content script ignores commands when idle; abort cancels an active picker).
- Answers `TG_GET_STATE` from extension pages asynchronously with `{ ok: true, session, state }` for the requested `tabId` (or sender tab id), where `session` is the live record and `state` is the cached latest state; memory-only and cleared when the owning tab is removed.
- Has no network access and stores no page content.

## Build

- `scripts/build.mjs` bundles the three entry points (`sidepanel`, `content`, `background`) and copies static assets to `dist/` (`sidepanel.html`, `sidepanel.css`, `manifest.json`, icons); preflight requires `side_panel.default_path: "sidepanel.html"` and fails if `action.default_popup` is declared. No source maps.
- Load unpacked from `dist/`.
- `scripts/package.mjs` zips `dist/` under `release/` and requires `sidepanel.html` plus the three bundles (no `popup.html`).
- `scripts/make-icons.mjs` generates the toolbar/extension PNG icons in `public/icons/` using only Node built-ins and no PNG metadata.
