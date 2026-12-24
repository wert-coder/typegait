# Internal contracts

This document freezes the interfaces the implementation is built against.

## Core (`src/core`)

Public API exported from `src/core/index.ts`:

```ts
export const ENGINE_VERSION: string;
export const ALGORITHM_VERSION: string;
export const MAX_INPUT_CHARS = 50_000;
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
  (subject to clamp bounds). If impossible, return the closest feasible plan and set
  `stats.feasible = false` with a reason.
- In `duration` mode, unpinned ops are scaled by one common factor to hit
  `targetDurationMs` (subject to each op category's bounds). If impossible, set
  `stats.feasible = false` and report `feasibleMinMs`/`feasibleMaxMs`.
- Pinned delay values override solved delays, survive retiming, and are excluded from
  the corresponding solve. They are always respected exactly.
- Duration feasibility range is returned for both modes.

## Side panel

- Preact + TypeScript, bundled into `dist/sidepanel.js`.
- `src/sidepanel/index.html` references `./sidepanel.css` and `./sidepanel.js`.
- All controls editable; profile select + timing inputs + advanced timing ranges.
- Live speed trim while countdown/active/paused.
- Timeline: toggle events, pin/reset pause durations.
- Sends `TG_ARM`, `TG_TOGGLE_PAUSE`, `TG_ABORT`, `TG_SET_SPEED`, `TG_PING`, and
  `TG_DISMISS_HUD`.
- Handles `TG_STATE` and `TG_EXTERNAL_ABORT`.

Required `data-testid` attributes:

- `text-input`, `seed-input`, `profile-select`
- `mode-wpm`, `mode-duration`, `wpm-input`, `duration-input`
- `countdown-input`, `mistake-rate-input`, `rewrite-rate-input`, `pause-scale-input`
- `plan-summary`, `warning-list`, `error-banner`, `status-pill`
- `start-button`, `stop-button`, `pause-button`, `live-speed-input`
- `advanced-section`, `timeline-section`
- `events-list`, `pause-list`

## Content script

- Injected programmatically by the side panel via `chrome.scripting.executeScript`.
- Idempotent initialization (ping first, or guard global flag).
- Loads a HUD in an open shadow root on host `#typegait-hud-host`.
- HUD buttons: `data-testid="hud-stop"`, `data-testid="hud-pause"`, status
  `data-testid="hud-status"`.
- Countdown, then captures `document.activeElement` as the exact locked target.
- Supported adapters: text-like `<input>` (text/search/email/url/tel), `<textarea>`,
  and plain `contenteditable`. Password fields, non-editable targets, unsupported input
  types, nested/rich/multiline contenteditable, and non-collapsed selections are
  rejected. Existing plain text is allowed when the caret is collapsed: the plan is
  inserted at the locked caret and the whole field is verified as initial prefix +
  typed ops + initial suffix. For an empty field the final value equals the plan text.
- Email inputs have no selection API in Chromium; they use value-only capture and
  verification with native editing commands and caret sentinel `-1`.
- Newlines are rejected on single-line inputs and on contenteditable in v1 (clear error
  before any edit). Textarea supports newlines.
- Capture/preflight rejection (invalid target, unsupported newline plan, maxLength,
  non-collapsed selection) ends in phase `error` with zero edits and reasonCode
  `unsupported-target`, `target-readonly`, or `selection-moved`. Runtime violations
  after lock end in phase `aborted`.
- Target loss, focus change, selection/caret drift, value drift, target DOM removal,
  visibility hidden, navigation, unexpected trusted typing, or verification failure =>
  hard abort. Never auto-resume into a new target. No auto-retry after abort.
- Pause/resume freezes/continues the remaining delay. Speed factor (clamped 0.5–2.0)
  rescales the un-elapsed remainder of the current unpinned wait and all future
  unpinned ops; pinned waits stay in real time. Factor resets to 1 on each `TG_ARM`.
- Sends `TG_STATE` updates (throttled progress, immediate on phase changes). Active
  phases (`countdown`/`active`/`paused`) are registered by the background worker in
  `chrome.storage.session` under `SESSION_STORAGE_KEY`; terminal phases clear the
  matching session.

## Background service worker

- Opens the side panel when the extension action is clicked.
- Routes `toggle-pause` and `abort-session` commands to the active tab.
- Watches tab activation, tab removal, tab load and window focus loss while a session is
  registered in `chrome.storage.session`; aborts by messaging the locked tab and
  broadcasts `TG_EXTERNAL_ABORT` to extension pages.
- Has no network access and stores no page content.

## Build

- `scripts/build.mjs` bundles the three entry points and copies static assets to `dist/`.
- Load unpacked from `dist/`.
- `scripts/package.mjs` creates a zip under `release/` from `dist/`.
