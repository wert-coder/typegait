# Internal contracts

This document freezes the interfaces the implementation is built against. The current frozen engine versions are `ENGINE_VERSION = "1.1.0"` and `ALGORITHM_VERSION = "1.1.0"`.

## Core (`src/core`)

Public API exported from `src/core/index.ts`:

```ts
export const ENGINE_VERSION: string;      // "1.1.0"
export const ALGORITHM_VERSION: string;   // "1.1.0"
export const MAX_INPUT_CHARS = 50_000;
export const WPM_MIN = 10;
export const WPM_MAX = 2_000;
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
- In `wpm` mode, unpinned active ops are scaled so active time matches `targetWpm`
  (subject to clamp bounds; `activeDelayBoundsMs.minMs` is 1 ms and
  `backspaceIntervalMs.minMs` is 2 ms so targets up to 2,000 WPM are feasible when the
  text allows). If impossible, return the closest feasible plan and set
  `stats.feasible = false` with a reason.
- In `duration` mode, unpinned ops are scaled by one common factor to hit
  `targetDurationMs` (subject to each op category's bounds). If impossible, set
  `stats.feasible = false` and report `feasibleMinMs`/`feasibleMaxMs`.
- Pinned delay values override solved delays, survive retiming, and are excluded from
  the corresponding solve. They are always respected exactly.
- Duration feasibility range is returned for both modes.

Built-in timing profiles (`PROFILE_PRESETS`, in declaration order):

| Id | Label | Target WPM | Notes |
| --- | --- | --- | --- |
| `careful` | Careful | 36 | Slow, few mistakes, short pauses |
| `average` | Average | 62 | Equals `DEFAULT_TIMING` |
| `casual` | Casual | 48 | Relaxed pace, more slips and pauses |
| `fast` | Fast | 140 | Brisk typing with rapid corrections |
| `turbo` | Turbo | 350 | Very fast fluent bursts |
| `warp` | Warp | 1,000 | Fastest built-in preset; bulk entry |
| `distracted` | Distracted | 42 | Slow, error-prone, frequent rewinds |

`custom` is a side-panel-only profile state for edited timing; it is not an engine preset. The side panel lists built-in presets sorted slowest to fastest (Careful, Distracted, Casual, Average, Fast, Turbo, Warp, then Custom) and edits target WPM anywhere in the validated 10–2,000 range.

## Side panel

- Preact + TypeScript, bundled into `dist/sidepanel.js`; branding and styling match the in-page HUD (dark slate surfaces, teal primary actions).
- `src/sidepanel/index.html` references `./sidepanel.css` and `./sidepanel.js`.
- All controls editable; profile select + timing inputs + advanced timing ranges.
- Live speed trim while countdown/active/paused (0.5x–2.0x).
- Timeline: toggle events, pin/reset pause durations.
- Transport actions are labelled **Start**, **Pause**, **Continue**, and **Stop**. The
  pause control is enabled during `countdown`, `active`, and `paused`. When the session
  is paused, that control (and the HUD's pause control) is labelled **Continue** and
  resumes either the frozen countdown (paused before lock) or the frozen typing wait
  (paused after lock).
- Sends `TG_ARM`, `TG_TOGGLE_PAUSE`, `TG_ABORT`, `TG_SET_SPEED`, `TG_PING`, and
  `TG_DISMISS_HUD`.
- Handles `TG_STATE` and `TG_EXTERNAL_ABORT`.

Required `data-testid` attributes (contract minimum; the implementation also exposes
`mode-wpm`, `mode-duration`, `countdown-input`, `live-speed-value`, `reset-timing-button`,
`clear-text-button`, `reroll-seed-button`, `duration-error`, `countdown-remaining`,
`infeasible-warning`, `progress-bar`, `session-status-text`, `advanced-section`,
`timeline-section`, `events-list`, and `pause-list`):

- `text-input`, `seed-input`, `profile-select`
- `mode-wpm`, `mode-duration`, `wpm-input`, `duration-input`
- `countdown-input`, `mistake-rate-input`, `rewrite-rate-input`, `pause-scale-input`
- `plan-summary`, `warning-list`, `error-banner`, `status-pill`
- `start-button`, `stop-button`, `pause-button`, `live-speed-input`
- `advanced-section`, `timeline-section`
- `events-list`, `pause-list`

`status-pill` carries `data-phase` with the current UI phase (`idle`, `countdown`,
`active`, `paused`, `completed`, `aborted`, or `error`).

## Content script

- Injected programmatically by the side panel via `chrome.scripting.executeScript`.
- Idempotent initialization (ping first, or guard global flag).
- Loads a HUD in an open shadow root on host `#typegait-hud-host`.
- HUD buttons: `data-testid="hud-stop"`, `data-testid="hud-pause"`, status
  `data-testid="hud-status"`. The pause button is labelled `Continue` while paused and
  enabled during `countdown`, `active`, and `paused`.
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
- Newlines are rejected on single-line inputs and on contenteditable in v1 (clear error
  before any edit). Textarea supports newlines.
- Capture/preflight rejection (invalid target, hidden target, unsupported newline plan,
  maxLength, non-collapsed selection) ends in phase `error` with zero edits and reasonCode
  `unsupported-target`, `target-readonly`, or `selection-moved`. Runtime violations
  after lock end in phase `aborted`.
- Target loss, focus change, selection/caret drift, value drift, target DOM removal,
  visibility hidden, navigation, unexpected trusted typing, or verification failure =>
  hard abort. Never auto-resume into a new target. No auto-retry after abort.
- Pause/Continue freezes and resumes the schedule. `TG_TOGGLE_PAUSE` is accepted in
  `countdown`, `active`, and `paused`:
  - Paused during `countdown` (before any target lock): the remaining countdown is frozen
    and reported as `SessionState.countdownRemainingMs`; no field is captured or locked.
    A later `TG_TOGGLE_PAUSE` (Continue) restarts the countdown for the frozen remainder.
  - Paused during `active` (after lock): the remaining delay of the current wait is frozen
    while the field stays locked and guards stay active. Continue resumes from the same
    remaining delay; elapsed time is not re-run.
  - Guards, visibility, navigation, and supervisor aborts still apply while paused.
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
