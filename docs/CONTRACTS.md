# Internal contracts

This document freezes the interfaces the implementation is built against. The current frozen engine versions are `ENGINE_VERSION = "1.2.0"` and `ALGORITHM_VERSION = "1.2.0"`.

## Core (`src/core`)

Public API exported from `src/core/index.ts`:

```ts
export const ENGINE_VERSION: string;      // "1.2.0"
export const ALGORITHM_VERSION: string;   // "1.2.0"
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
| `distracted` | Distracted | 42 | Slow and error-prone, with frequent rewinds and long pauses |

`custom` is a side-panel-only profile state for edited timing; it is not an engine preset. The side panel sorts built-in presets slowest to fastest (Careful, Distracted, Casual, Average, Fast, Turbo, Warp, Lightspeed, then Custom) and edits target WPM anywhere in the validated 10–10,000 range.

## Side panel

- Preact + TypeScript, bundled into `dist/sidepanel.js`; compact warm-neutral light
  design matching the in-page HUD (page `#f4efe7`, surface `#fffdf9`, ink `#2b2622`,
  single terracotta accent `#bc4f2b`, green/amber/danger support tones; no external
  fonts or images).
- `src/sidepanel/index.html` references `./sidepanel.css` and `./sidepanel.js`.
- All controls editable; profile select + timing inputs + advanced timing ranges.
  Secondary controls live in `<details>` disclosures (`seed-section`,
  `tuning-section`, `advanced-section`, `timeline-section`) but remain reachable and
  editable.
- Visible keyboard-lock toggle `lock-keyboard-input` (**Block keys while running**)
  bound to `timing.lockKeyboard`.
- Live speed trim while countdown/active/paused (0.5x–2.0x).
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
- Live-session minimal mode: the root `form.app` carries `data-live="true"` during
  `countdown`, `active`, and `paused`, hiding the top bar and workspace so only the
  compact progress/transport dock is shown; terminal phases set `data-live="false"`
  and restore the full panel. The dock shows live speed trim only while live and the
  progress bar only while live or completed.
- Sends `TG_ARM`, `TG_TOGGLE_PAUSE`, `TG_RESUME`, `TG_ABORT`, `TG_SET_SPEED`,
  `TG_PING`, and `TG_DISMISS_HUD`.
- Handles `TG_STATE` and `TG_EXTERNAL_ABORT`. `TG_STATE` parsing defensively accepts
  optional `resumable`, `keyboardLocked`, and positive `stateSeq`. After a terminal
  phase, the panel accepts only strictly newer sequenced states for the same session
  when they correspond to an explicit Continue (panel `resumeBusy` or HUD-initiated
  continuation of a resumable abort); stale, equal-sequence, or foreign-session states
  are ignored.

Required `data-testid` attributes (contract minimum; the implementation also exposes
`mode-wpm`, `mode-duration`, `countdown-input`, `live-speed-value`, `reset-timing-button`,
`clear-text-button`, `reroll-seed-button`, `duration-error`, `countdown-remaining`,
`infeasible-warning`, `progress-bar`, `session-status-text`, `advanced-section`,
`tuning-section`, `seed-section`, `timeline-section`, `events-list`, and `pause-list`):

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

- Injected programmatically by the side panel via `chrome.scripting.executeScript`.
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
- Newlines are rejected on single-line inputs and on contenteditable in v0.2 (clear error
  before any edit). Textarea supports newlines.
- Capture/preflight rejection (invalid target, hidden target, unsupported newline plan,
  maxLength, non-collapsed selection) ends in phase `error` with zero edits and reasonCode
  `unsupported-target`, `target-readonly`, or `selection-moved`. Runtime violations
  after lock end in phase `aborted`.
- Target loss, focus change, selection/caret drift, value drift, target DOM removal,
  visibility hidden, navigation, unexpected trusted typing (when keyboard lock is off),
  or verification failure => hard abort. Never automatically resumes into a new target
  or retries. The only continuation is an explicit `TG_RESUME` for a resumable
  safety-guard abort (below).
- Pause/Continue freezes and resumes the schedule. `TG_TOGGLE_PAUSE` is accepted in
  `countdown`, `active`, and `paused`:
  - Paused during `countdown` (before any target lock): the remaining countdown is frozen
    and reported as `SessionState.countdownRemainingMs`; no field is captured or locked.
    A later `TG_TOGGLE_PAUSE` (Continue) restarts the countdown for the frozen remainder.
  - Paused during `active` (after lock): the remaining delay of the current wait is frozen
    while the field stays locked and guards stay active. Continue resumes from the same
    remaining delay; elapsed time is not re-run.
  - Guards, visibility, navigation, and supervisor aborts still apply while paused.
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
    and emits `SessionState.resumable = true`. User Stop, external/supervisor/tab/window
    aborts, navigation, visibility, capture errors, completion, and teardown never
    retain a snapshot and are not resumable.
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
- Sends `TG_STATE` updates (throttled progress, immediate on phase changes). Active
  phases (`countdown`/`active`/`paused`) are registered by the background worker in
  `chrome.storage.session` under `SESSION_STORAGE_KEY` (JSON-encoded `{ tabId, windowId,
  sessionId }`); terminal phases clear the matching session.

## Background service worker

- Opens the side panel when the extension action is clicked.
- Routes `toggle-pause` and `abort-session` commands to the registered active-session tab
  when one exists (so the shortcut works from the side panel or another surface and lands
  on the tab that owns the session), falling back to the active tab otherwise.
- Watches tab activation, tab removal, tab load and window focus loss while a session is
  registered in `chrome.storage.session`; aborts by messaging the locked tab and
  broadcasts `TG_EXTERNAL_ABORT` to extension pages.
- Has no network access and stores no page content.

## Build

- `scripts/build.mjs` bundles the three entry points and copies static assets to `dist/`.
- Load unpacked from `dist/`.
- `scripts/package.mjs` creates a zip under `release/` from `dist/`.
- `scripts/make-icons.mjs` generates the toolbar/extension PNG icons in `public/icons/`
  using only Node built-ins and no PNG metadata.
