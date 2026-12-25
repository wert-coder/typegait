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

`custom` is a UI-only profile state (popup/side panel) for edited timing; it is not an engine preset. The UI sorts built-in presets slowest to fastest (Careful, Distracted, Casual, Average, Fast, Turbo, Warp, Lightspeed, Instant, then Custom), labels Instant as `Instant · copy-paste speed`, and edits target WPM anywhere in the validated 10–10,000 range. Editing the WPM or duration target, or switching mode, clears `instant`; editing randomness/pause knobs keeps it.

## Popup and side panel

- The toolbar action opens the manifest-declared `popup.html` (`action.default_popup`);
  the same UI is copied to `sidepanel.html` for the optional per-tab side panel. The
  background worker never calls `chrome.sidePanel.setPanelBehavior`.
- `popup.html` carries `data-surface="popup"` on `<html>`: fixed 380px width, 580px
  idle height with the workspace scrolling, and `height: auto` while `data-live="true"`
  so Chrome shrinks the popup to the live dock (under 320px). Terminal phases restore
  the 580px editor. `sidepanel.html` keeps the full-height panel viewport and hides the
  editor in live phases, leaving the same compact dock at the top.
- Preact + TypeScript, bundled into `dist/sidepanel.js`; compact warm-neutral light
  design matching the in-page HUD (page `#f4efe7`, surface `#fffdf9`, ink `#2b2622`,
  single terracotta accent `#bc4f2b`, green/amber/danger support tones; no external
  fonts or images).
- `src/sidepanel/index.html` and `src/sidepanel/popup.html` reference `./sidepanel.css` and `./sidepanel.js`.
- All controls editable; profile select + timing inputs + advanced timing ranges.
  Secondary controls live in `<details>` disclosures (`seed-section`,
  `tuning-section`, `advanced-section`, `timeline-section`) but remain reachable and
  editable.
- Visible keyboard-lock toggle `lock-keyboard-input` (**Block keys while running**)
  bound to `timing.lockKeyboard`. When an Instant timing is active, `instant-hint`
  explains that Instant ignores speed, pauses, and pins while every step still runs and
  verifies.
- Live speed trim while countdown/active/paused (0.5x–2.0x). The plan card shows an
  `plan-instant` chip (`Instant copy-paste`) instead of a WPM readout when the plan is
  instant.
- Timeline: toggle events, pin/reset pause durations.
- Transport actions are labelled **Start**, **Pause**, **Continue**, and **Stop**. The
  pause control is enabled during `countdown`, `active`, and `paused`. When the session
  is paused, that control (and the HUD's pause control) is labelled **Continue** and
  resumes either the frozen countdown (paused before lock) or the frozen typing wait
  (paused after lock).
- After a resumable safety-guard abort (`phase === 'aborted'` and
  `sessionState.resumable === true`), both the dock (`resume-button`, labelled
  **Continue**) and the HUD (`hud-resume`) offer **Continue**. It is never automatic.
  Clicking sends `TG_RESUME`; the controller re-verifies the same locked field and
  either resumes the remaining ops or refuses safely. The dock shows the button only
  while the abort is resumable.
- The plan card (`PlanCard`) is rendered inside the transport dock (`.dock__plan`) so
  the default panel is shorter and the plan stays visible in terminal phases.
- Live-session minimal mode: the root `form.app` carries `data-live="true"` during
  `countdown`, `active`, and `paused`, hiding the top bar, workspace, and dock plan
  readout so only the compact progress/transport dock is shown; terminal phases set
  `data-live="false"` and restore the full panel. The dock shows live speed trim only
  while live and the progress bar only while live or completed.
- Per-tab hydration: reads `?tabId=<id>` from the panel URL (`readPanelTabId`). Start
  targets that tab when it is a valid http(s) page; the popup has no `tabId`, so it
  falls back to the active http(s) tab (the page the user invoked it on). On mount and when the panel becomes visible with no session of its own, it
  queries the content script's `TG_GET_STATE` and, if unreachable, accepts only a cached
  terminal state from the background worker. `TG_STATE` is accepted only for the current
  session id from the owning tab. Commands go to the tab that owns the session.
- Sends `TG_ARM`, `TG_TOGGLE_PAUSE`, `TG_RESUME`, `TG_ABORT`, `TG_SET_SPEED`,
  `TG_PING`, `TG_GET_STATE`, and `TG_DISMISS_HUD`.
- Handles `TG_STATE` and `TG_EXTERNAL_ABORT`. `TG_STATE` parsing defensively accepts
  optional `resumable`, `keyboardLocked`, and positive `stateSeq`. After a terminal
  phase, the panel accepts only strictly newer sequenced states for the same session
  when they correspond to an explicit Continue (panel `resumeBusy` or HUD-initiated
  continuation of a resumable abort); stale, equal-sequence, or foreign-session states
  are ignored.

Required `data-testid` attributes (contract minimum; the implementation also exposes
`mode-wpm`, `mode-duration`, `countdown-input`, `live-speed-value`, `reset-timing-button`,
`clear-text-button`, `reroll-seed-button`, `duration-error`, `countdown-remaining`,
`infeasible-warning`, `progress-bar`, `session-status-text`, `plan-instant`,
`instant-hint`, `advanced-section`, `tuning-section`, `seed-section`,
`timeline-section`, `events-list`, and `pause-list`):

- `text-input`, `seed-input`, `profile-select`
- `mode-wpm`, `mode-duration`, `wpm-input`, `duration-input`
- `countdown-input`, `mistake-rate-input`, `rewrite-rate-input`, `pause-scale-input`
- `lock-keyboard-input`
- `plan-summary`, `warning-list`, `error-banner`, `status-pill`
- `start-button`, `stop-button`, `pause-button`, `resume-button`, `live-speed-input`
- `advanced-section`, `timeline-section`
- `events-list`, `pause-list`

`status-pill` carries `data-phase` with the current UI phase (`idle`, `countdown`,
`active`, `paused`, `completed`, `aborted`, or `error`).

## Content script

- Injected programmatically by the popup/side-panel UI via `chrome.scripting.executeScript`.
- Idempotent initialization (ping first, or guard global flag).
- Loads a HUD in an open shadow root on host `#typegait-hud-host`: a small warm-neutral
  progress box with `data-testid="hud"`, status `hud-status`, progress `hud-progress`,
  one detail line `hud-detail`, buttons `hud-pause`, `hud-resume`, `hud-stop`,
  `hud-dismiss`, and panel attributes `data-phase`, `data-keyboard-lock="on|off"`, and
  `data-reason-code` (when aborted/error). The pause button is labelled `Pause` /
  `Continue` (while paused) and enabled during `countdown`, `active`, and `paused`;
  `hud-resume` is labelled `Continue` and shown/enabled only when `phase === 'aborted'`
  and `resumable === true`; `hud-dismiss` appears only in terminal phases.
- Countdown, then captures `document.activeElement` as the exact locked target.
- Supported adapters: text-like `<input>` (text/search/email/url/tel), `<textarea>`,
  and plain `contenteditable`. Password fields, non-editable targets, unsupported input
  types, nested/rich/multiline contenteditable, non-collapsed selections, hidden targets,
  `aria-disabled="true"` targets, and `maxLength` overflow are rejected. Existing plain
  text is allowed when the caret is collapsed: the plan is inserted at the locked caret
  and the whole field is verified as initial prefix + typed ops + initial suffix. For an
  empty field the final value equals the plan text.
- Email inputs have no selection API in Chromium; they use value-only capture and
  verification with native editing commands and caret sentinel `-1`.
- Newlines are rejected on single-line inputs and on contenteditable in v0.3 (clear error
  before any edit). Textarea supports newlines.
- Capture/preflight rejection (invalid target, hidden target, unsupported newline plan,
  maxLength, non-collapsed selection) ends in phase `error` with zero edits and reasonCode
  `unsupported-target`, `target-readonly`, or `selection-moved`. Runtime violations
  after lock end in phase `aborted`.
- Target loss, focus change to another element, selection/caret drift, value drift,
  target DOM removal, navigation/unload, unexpected trusted typing (when keyboard lock is
  off), or verification failure => hard abort. Page visibility changes, window blur,
  focus moving to browser UI, and tab activation are not aborts: the locked original tab
  keeps typing. Closing or navigating the owning tab is still terminal via the background
  worker and/or `beforeunload`/`pagehide`. Never automatically resumes into a new target
  or retries. The only continuation is an explicit `TG_RESUME` for a resumable
  safety-guard abort (below).
- **Instant execution.** When the armed plan has `timing.instant === true`, after lock
  the controller runs `runInstantSession`: one non-timed `yieldToMain()` settle, then
  time-sliced batches bounded by `INSTANT_BATCH_MS = 8` ms and
  `INSTANT_BATCH_MAX_OPS = 400` operations. Every op still runs the full `guardLock()`
  check and the same adapter edit with synchronous read-back verification and metrics;
  pause ops apply no DOM edit. After each batch the HUD updates and state is emitted at
  most about every 100 ms or on finish. Between batches it yields through
  `MessageChannel` (fallback `setTimeout(0)` when unavailable), so background-tab timer
  throttling does not pace typing. Pausing exits the loop; Continue while instant bumps
  the generation and restarts `runSession(gen, currentOpIndex)` under a fresh generation.
  Guards, explicit Continue, Stop, and completion behave exactly as in timed mode.
- **State query.** `TG_GET_STATE` responds synchronously with
  `{ ok: true, state: SessionState | null }`. `state` is the controller's authoritative
  current state, including terminal states (retained for panel hydration); it is `null`
  only when the phase is `idle`.
- Pause/Continue freezes and resumes the schedule. `TG_TOGGLE_PAUSE` is accepted in
  `countdown`, `active`, and `paused`:
  - Paused during `countdown` (before any target lock): the remaining countdown is frozen
    and reported as `SessionState.countdownRemainingMs`; no field is captured or locked.
    A later `TG_TOGGLE_PAUSE` (Continue) restarts the countdown for the frozen remainder.
  - Paused during `active` (after lock): the remaining delay of the current wait is frozen
    while the field stays locked and guards stay active. Continue resumes from the same
    remaining delay; elapsed time is not re-run.
  - Guards, navigation, and supervisor aborts still apply while paused. Page visibility
    changes and window/tab switches do not abort while paused either.
- Keyboard lock: while the phase is `countdown`, `active`, or `paused` and the running
  plan's `timing.lockKeyboard === true`, a window capture `keydown` listener ignores
  untrusted events, HUD-originated events, pure modifier keys, and the extension command
  combos (`Alt+Shift+P`, `Alt+Shift+X`), and cancels every other trusted keydown with
  `preventDefault()`, `stopPropagation()` and `stopImmediatePropagation()` without
  aborting. With `lockKeyboard === false`, trusted non-modifier typing keys during a
  locked phase (`active`/`paused` after lock) abort with `input-detected`. Keyboard lock
  is page-level only: browser/OS-level shortcuts, keys while browser UI has focus, page
  listeners registered earlier in the capture phase, and non-keyboard input are not
  prevented and remain guarded by aborts. `SessionState.keyboardLocked` is true while a
  running phase has lock enabled; the HUD reflects it via `data-keyboard-lock` and its
  detail/status copy.
- Resumable safety-guard abort and `TG_RESUME`:
  - Guard-originated aborts (`focus-change`, `selection-moved`, `input-detected`,
    `verification-failed`, `target-readonly`, `lock-lost`) call
    `abortWithRecovery`; when such an abort transitions to `aborted`, the controller
    retains a recovery snapshot (plan, ops, op count, `currentOpIndex`, locked target,
    adapter, expected `FieldState`, target label, metrics, elapsed time, speed factor)
    and emits `SessionState.resumable = true`. User Stop, external/supervisor/tab-close
    aborts, navigation, capture errors, completion, and teardown never retain a snapshot
    and are not resumable.
  - `TG_RESUME` is accepted only while `phase === 'aborted'` with a recovery snapshot.
    It restores the live refs and runs `guardLock()` to re-verify the same element:
    connected, visible, editable, focused, exact expected value, and expected
    caret/selection. On success it clears the snapshot, creates a fresh
    `TimingScheduler` with the preserved speed factor, sets phase `active`, increments
    the generation, reattaches safety listeners, emits state, and runs remaining ops
    from `currentOpIndex`. On failure it clears the snapshot and live plan/target refs,
    keeps phase `aborted`, records the failure `reasonCode`/`message`, emits a
    non-resumable state, and returns `{ ok: false, phase, error, reasonCode, message }`
    with no edits. Response shape: `{ ok: boolean, phase, error?, reasonCode?, message? }`.
    If called while running it returns `{ ok: false, phase, error: 'A session is already
    running.' }`; with no snapshot it returns `{ ok: false, phase, error: 'Nothing to
    continue.' }`.
  - Every `SessionState` emitted by the controller carries a monotonic per-controller
    `stateSeq`. `resumable` is true only for `phase === 'aborted'` with a retained
    snapshot; `keyboardLocked` is true while running with lock enabled.
- Speed factor (clamped 0.5–2.0) rescales the un-elapsed remainder of the current unpinned
  wait and all future unpinned ops; pinned waits stay in real time. Factor resets to 1 on
  each `TG_ARM` and on terminal phases.
- Sends `TG_STATE` updates (throttled progress, immediate on phase changes; for Instant
  plans at most about every 100 ms plus batch HUD updates and finish). Active phases
  (`countdown`/`active`/`paused`) are registered per tab by the background worker in
  `chrome.storage.session` under `SESSION_STORAGE_KEY` as a JSON-encoded array of
  `{ tabId, windowId, sessionId }` records (ids only); terminal phases clear the matching
  tab's record.

## Background service worker

- Leaves the toolbar popup to the manifest (`action.default_popup: "popup.html"`) and
  never calls `setPanelBehavior`. For each http(s) tab it sets optional per-tab side
  panel options `{ tabId, path: "sidepanel.html?tabId=<tabId>", enabled: true }` on tab
  activation/update and on install/startup; failures are swallowed.
- Tracks live sessions in an in-memory Map keyed by tab id plus a memory-only latest
  state cache per tab. Persists only an ids-only JSON array of `{ tabId, windowId,
  sessionId }` records under `SESSION_STORAGE_KEY` (`typegait.activeSession`) in
  `chrome.storage.session`; restores it on worker start and accepts the legacy
  single-record shape. Never stores text, plans, field values, or URLs.
- Does **not** abort on tab activation, window focus changes, or page visibility changes.
  It aborts only the owning session when its tab is removed or reports `status:
  "loading"`: clear that tab's registration, message the tab `TG_ABORT` when reachable,
  and broadcast `TG_EXTERNAL_ABORT` to extension pages. Lifecycle events are serialized.
- Routes `toggle-pause` and `abort-session` commands: with exactly one live session,
  send to that session's tab directly; otherwise query the active tab
  (`{ active: true, lastFocusedWindow: true }`) and send there (the content script
  ignores commands when idle).
- Answers `TG_GET_STATE` from extension pages asynchronously with
  `{ ok: true, session, state }` for the requested `tabId` (or sender tab id), where
  `session` is the live record and `state` is the cached latest state. The cache is
  memory-only and cleared when the owning tab is removed.
- Has no network access and stores no page content.

## Build

- `scripts/build.mjs` bundles the three entry points and copies static assets to `dist/`
  (`sidepanel.html`, `popup.html`, `sidepanel.css`, `manifest.json`, icons); preflight
  requires `side_panel.default_path: "sidepanel.html"` and
  `action.default_popup: "popup.html"`.
- Load unpacked from `dist/`.
- `scripts/package.mjs` creates a zip under `release/` from `dist/` and requires the
  `popup.html` output alongside the bundles and `sidepanel.html`.
- `scripts/make-icons.mjs` generates the toolbar/extension PNG icons in `public/icons/`
  using only Node built-ins and no PNG metadata.
