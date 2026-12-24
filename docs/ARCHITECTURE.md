# Typegait Architecture

**Status date:** 2026-12-24
**Implementation status:** v0.1.0 is in progress. This document describes the architecture the parallel implementation is being built against, checked against the code that has landed so far (core modules, content adapters/scheduler/HUD, background worker, manifest, build script). The side panel UI, content controller entry, and end-to-end verification are still being completed. Only `docs/CONTRACTS.md`, `src/core/types.ts`, and `src/shared/messages.ts` are frozen; internal interfaces not named there are design intent and may still be adjusted.

Related documents: [CONTRACTS.md](CONTRACTS.md), [PLAN.md](PLAN.md), [SAFETY.md](SAFETY.md), [COMPATIBILITY.md](COMPATIBILITY.md), ADRs under [ADR/](ADR/).

## 1. Overview and design tenets

Typegait is a Manifest V3 Chromium extension with four runtime pieces:

1. A **pure TypeScript core** (`src/core`) that deterministically turns text, timing, seed, disabled events, and pins into a validated `Plan`.
2. A **side panel** (`src/sidepanel`, Preact + TypeScript) that hosts the Timing Studio, generates plans, and acts as the user's control surface.
3. A **background service worker** (`src/background`) that opens the side panel, routes keyboard commands, and supervises registered sessions for tab and window changes.
4. A **programmatically injected content script** (`src/content`) that renders the HUD, captures and locks one field, schedules ops, guards against hazards, applies edits through DOM adapters, and verifies every edit by read-back.

Design tenets:

- Planning is pure and deterministic; all side effects (DOM, timers, browser APIs) live outside `src/core`.
- Only the content script edits page DOM. The background worker never touches page DOM; the side panel never touches page DOM directly.
- The plan is data. It is generated in the side panel, validated, sent in `TG_ARM`, and executed step by step by the content script.
- The exact-field lock and verification are enforced in the content script at the point of every edit. The background supervisor is a second, asynchronous layer.
- No network, no remote code, no persistence of pasted text or page content.

## 2. Module responsibilities

| Path | Runtime context | Responsibilities |
| --- | --- | --- |
| `src/core/` | Side panel bundle and tests (pure library) | Input normalization and limits; text stats; timing validation and defaults; profile presets; deterministic event generation (mistakes, rewinds, pauses); timing solver for `wpm` and `duration` modes; pin and toggle handling; `replayPlan`; `validatePlan`; public exports frozen in `CONTRACTS.md`. No DOM, clocks, timers, `Math.random`, or Chrome APIs. |
| `src/shared/` | All contexts | Message unions, `SessionPhase`, `AbortReasonCode`, `SessionState`, `SessionMetrics`, `PingResponse`, `SESSION_STORAGE_KEY`, `ActiveSessionRecord`. Frozen in `src/shared/messages.ts`. |
| `src/sidepanel/` | Extension page (side panel) | Preact UI and state. Text input, seed, profile presets, mode switch (`wpm`/`duration`), all timing and advanced controls, live preview via the core, warnings and error banner, timeline event toggles and pause pins/reset, summary stats, transport buttons, live speed trim, status display. Resolves the active tab, ensures the content script is injected, sends `TG_ARM`, `TG_TOGGLE_PAUSE`, `TG_ABORT`, `TG_SET_SPEED`, `TG_PING`, and handles `TG_STATE` and `TG_EXTERNAL_ABORT`. Bundled to `dist/sidepanel.js`; `src/sidepanel/index.html` references `./sidepanel.css` and `./sidepanel.js`. |
| `src/content/` | Page (isolated world), injected by `chrome.scripting.executeScript` | Idempotent bootstrap (ping/guard flag); HUD in an open shadow root on host `#typegait-hud-host`; session controller state machine; countdown and atomic capture; target eligibility and exact-field lock; guard listeners and pre/post-wait checks; DOM adapters for input types text/search/email/url/tel, textarea, plain contenteditable; scheduler with pause/resume and live speed trim; post-edit read-back verification; terminal cleanup; `TG_STATE` reporting. |
| `src/background/` | MV3 service worker | Configures `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` so clicking the action opens the side panel. Routes keyboard commands to the active tab: `toggle-pause` to `TG_TOGGLE_PAUSE`, `abort-session` to `TG_ABORT` with a reason string. Consumes `TG_STATE`: keeps an authoritative in-memory `ActiveSessionRecord` and a JSON-encoded copy under `typegait.activeSession` in `chrome.storage.session` while the phase is `countdown`, `active`, or `paused`; clears it on terminal phases. Restores the stored record after a worker restart. On active tab change, session tab removal, session tab load, or window focus change/loss, hard-aborts the session: `TG_ABORT` with `external: true` and a reason string to the locked tab when it still exists, and broadcasts `TG_EXTERNAL_ABORT` to extension pages. Serializes lifecycle events through a queue. No network, no page DOM, no page content. |
| `scripts/` | Node.js build tooling | `scripts/build.mjs` bundles the three entry points with esbuild and copies static assets to `dist/`; `scripts/package.mjs` builds a zip under `release/` from `dist/`; `scripts/make-icons.mjs` generates the PNG icons referenced by the manifest. |
| `tests/` | Vitest / Playwright | Unit, property, jsdom adapter/controller, side panel, background, and Chromium extension end-to-end tests. In progress; see section 13. |

## 3. Data flow

```text
+------------------------------- Side panel (extension page) -------------------------------+
|  Preact UI (Timing Studio, transport, status)                                             |
|       |                                                                                   |
|       +--> src/core: generatePlan(request) -> Plan; validatePlan(plan)                    |
|       |    (text, timing, seed, disabledEventIds, pins kept in memory only)               |
|       v                                                                                   |
|  Transport: TG_ARM{plan, countdownMs, sessionId}                                          |
+---------------|---------------------------------------------------------------------------+
                | chrome.tabs.sendMessage to the target tab (after TG_PING / injection)
                v
+------------------------------- Background service worker --------------------------------+
|  Action click -> open side panel (setPanelBehavior openPanelOnActionClick)                |
|  chrome.commands.onCommand -> TG_TOGGLE_PAUSE / TG_ABORT(reason string) to active tab    |
|  Watchers: tabs.onActivated, tabs.onRemoved, tabs.onUpdated(loading), windows.onFocusChanged
|  Consumes TG_STATE from content script:                                                  |
|    countdown/active/paused -> store record; completed/aborted/error -> clear record      |
|  Session record: chrome.storage.session["typegait.activeSession"]                         |
|                   = JSON string of { tabId, windowId, sessionId }                        |
|  On tab/window change: TG_ABORT{external: true, reason} -> locked tab (if reachable);    |
|                        TG_EXTERNAL_ABORT -> extension pages                              |
+---------------|---------------------------------------------------------------------------+
                | chrome.tabs.sendMessage(tabId, TG_ABORT | TG_TOGGLE_PAUSE)
                v
+------------------------------- Content script (page, isolated world) ---------------------+
|  HUD (#typegait-hud-host, open shadow root)   Session controller (state machine)          |
|       ^                                            |                                      |
|       | hud-stop / hud-pause                       +--> guards (focus, selection, DOM,   |
|       |                                            |    visibility, input, navigation)    |
|       |                                            +--> scheduler (delayMs, pause, speed)  |
|       |                                            +--> DOM adapter (apply + read back)   |
+-------|--------------------------------------------|--------------------------------------+
        | TG_STATE (runtime message, throttled / immediate on phase change)
        v
  Side panel (renders state) and background worker (registers/clears session record)
                                                     Page DOM: exactly one locked field
                                                     (input / textarea / plain contenteditable)
```

Notes:

- The side panel generates the plan and keeps the pasted text in memory. The plan travels to the content script in `TG_ARM`. The background service worker never receives the text or plan.
- The content script sends `TG_STATE` updates. Throttled progress updates are sent during `active`; phase changes are sent immediately. The side panel renders them, and the background worker consumes them to register the `typegait.activeSession` record while a session is in `countdown`, `active`, or `paused` and to clear it on terminal phases.
- `TG_EXTERNAL_ABORT` is broadcast to extension pages on supervisor aborts and when the registered tab is removed (where no tab message can be delivered).

## 4. Sequence: arm, countdown, lock, typing, stop

```text
User            Side panel           Background SW          Content script          Page DOM
 |  paste text,    |                       |                      |                     |
 |  tune timing    |                       |                      |                     |
 |---------------->| generatePlan()        |                      |                     |
 |                 | validatePlan()        |                      |                     |
 |  Arm & Start    |                       |                      |                     |
 |---------------->| TG_PING; inject content script via scripting.executeScript if absent
 |                 |--- TG_ARM{plan, countdownMs, sessionId} ----->|                     |
 |                 |                       |                      | start countdown, HUD|
 |                 |<-- TG_STATE(countdown) --(runtime broadcast; background also receives)
 |                 |                       |<-- TG_STATE(countdown) -> register record  |
 |  click target field in page ------------------------------->   | focus moves freely  |
 |                 |                       |                      | countdown reaches 0 |
 |                 |                       |                      | capture activeElement,
 |                 |                       |                      | validate eligibility,
 |                 |                       |                      | lock exact element  |
 |                 |<-- TG_STATE(active) ------(also broadcast to background)----------|
 |                 |                       |                      | for each op:        |
 |                 |                       |                      |  wait delayMs       |
 |                 |                       |                      |  run guards         |
 |                 |                       |                      |  apply edit ------->| edit value/text
 |                 |                       |                      |  read back <--------| value + selection
 |                 |                       |                      |  verify == expected |
 |                 |<-- TG_STATE(active progress, throttled) ------|                     |
 |                 |                       |                      |                     |
 |  pause/resume via side panel: TG_TOGGLE_PAUSE ----------------->| freeze/resume wait  |
 |  pause/resume via Alt+Shift+P: -------->| onCommand -> TG_TOGGLE_PAUSE ---------------|
 |                 |                       |                      |                     |
 |  completion: final full verify passes -> nextOpIndex == planOpCount                   |
 |                 |<-- TG_STATE(completed) ---(also broadcast to background)-----------|
 |                 |                       |<-- TG_STATE(completed) -> clear record     |
 |                 |                       |                      |                     |
 |  ---- stop paths ----                   |                      |                     |
 |  HUD Stop / Stop & Release -> TG_ABORT ---------------------->| abort, cleanup, HUD removed
 |  Alt+Shift+X: ------------------------->| onCommand -> TG_ABORT{reason} ->|            |
 |  tab switch / close / reload / window blur                      |                     |
 |                 |                       |-- TG_ABORT{external: true, reason} ->|      |
 |                 |<-- TG_EXTERNAL_ABORT{tabId, sessionId?, reason}                     |
 |                 |<-- TG_STATE(aborted | error, reasonCode) (also to background) --|
 |                 |                       |  clear activeSession record                |
```

## 5. Message protocol summary

Defined in `src/shared/messages.ts`. All messages are typed unions carried over `chrome.runtime` or `chrome.tabs` messaging. Message names use the `TG_` prefix.

| Message | Sender -> receiver | Payload | Purpose |
| --- | --- | --- | --- |
| `TG_ARM` | Side panel -> content script | `{ type: 'TG_ARM', plan: Plan, countdownMs: number, sessionId: string }` | Starts a new session with the validated plan, countdown, and session id. |
| `TG_TOGGLE_PAUSE` | Side panel -> content script; background -> content script (active tab, from the toggle-pause command) | `{ type: 'TG_TOGGLE_PAUSE' }` | Pauses active typing or resumes paused typing with remaining delay preserved. |
| `TG_ABORT` | Side panel -> content script; background -> content script (active tab for commands, locked tab for supervisor aborts) | `{ type: 'TG_ABORT', reason?: string, external?: boolean }` | Aborts the current session. HUD Stop and Stop & Release use `user`; the abort shortcut is forwarded by the background worker with a reason string; supervisor aborts set `external: true` with a descriptive reason. |
| `TG_SET_SPEED` | Side panel -> content script | `{ type: 'TG_SET_SPEED', factor: number }` | Live speed trim (0.5x-2.0x in the UI) for remaining unpinned ops. |
| `TG_DISMISS_HUD` | Side panel -> content script | `{ type: 'TG_DISMISS_HUD' }` | Dismisses the HUD. Defined in `messages.ts`; not listed in the side panel contract's send list. |
| `TG_PING` | Side panel -> content script | `{ type: 'TG_PING' }` | Checks whether the content script is already injected and responsive. Reply is `PingResponse`: `{ ok: true, ready: true, phase: SessionPhase | 'idle' }`. |
| `TG_STATE` | Content script -> side panel, background worker, and extension pages | `{ type: 'TG_STATE', state: SessionState }` | Throttled progress during active typing; immediate on phase changes and terminal states. The side panel renders it; the background worker registers or clears the active session record from it. |
| `TG_EXTERNAL_ABORT` | Background -> extension pages | `{ type: 'TG_EXTERNAL_ABORT', tabId: number, sessionId?: string, reason: string }` | Broadcast when the background worker aborts a registered session on tab or window changes, and when the session tab is removed (where no tab message can be delivered). |

Type unions:

- `SidepanelToContentMessage = ArmMessage | TogglePauseMessage | AbortMessage | SetSpeedMessage | DismissHudMessage | PingMessage`
- `BackgroundToContentMessage = TogglePauseMessage | AbortMessage`
- `ExtensionBroadcastMessage = StateMessage | ExternalAbortBroadcast`

`SessionState` fields: `sessionId`, `phase`, `planOpCount`, `currentOpIndex` (index of the next op; equals `planOpCount` when finished), `countdownRemainingMs?`, `targetLabel?`, `lockLevel?` (`'exact-field'`), `speedFactor`, `elapsedMs`, `message?`, `reasonCode?`, `metrics?` (`mistakesCorrected`, `backspaces`, `typedOps`), `updatedAt`.

`reason` in `TG_ABORT` and `TG_EXTERNAL_ABORT` is a free-form string; `SessionState.reasonCode` is the typed `AbortReasonCode`. The content controller maps user, command, and supervisor aborts to reason codes. That mapping is not frozen in `messages.ts` (see [PLAN.md section 14](PLAN.md#14-open-contract-follow-ups)).

`targetLabel` is a generic type label (for example `input[type=text]`, `textarea`, `contenteditable`) and never contains field content. Timeline `HumanEvent.label` values never contain page data.

## 6. State machine phases

`SessionPhase` in `src/shared/messages.ts` is `countdown | active | paused | completed | aborted | error`. `idle` is not a `SessionPhase`; it is only reported by `TG_PING` when no session exists.

| From | Event | To | Notes |
| --- | --- | --- | --- |
| `idle` | `TG_ARM` received | `countdown` | Validates message shape and plan prerequisites; starts countdown timer; shows HUD. |
| `countdown` | Countdown reaches zero and capture succeeds | `active` | Locks exact target; arms guards; schedules first op. |
| `countdown` | Capture rejected: password, unsupported type/element, nested or unverifiable `contenteditable`, newline-incompatible plan (`unsupported-target`); disabled/read-only (`target-readonly`); non-collapsed or unverifiable selection (`selection-moved`) | `aborted` | No edits. A non-empty target must be rejected by the capture gate as well; see [PLAN.md section 14](PLAN.md#14-open-contract-follow-ups). |
| `countdown` | Abort (user, guard, supervisor, internal) | `aborted` or `error` | Terminal; cleanup. |
| `active` | `TG_TOGGLE_PAUSE` or pause command | `paused` | Freezes remaining delay of the current wait; guards stay active. |
| `paused` | `TG_TOGGLE_PAUSE` or pause command | `active` | Continues remaining delay; does not reset it. |
| `active` | Guard or verification failure | `aborted` or `error` | Terminal; includes `reasonCode`; no auto-resume or retry. |
| `active` | `TG_ABORT` or supervisor abort | `aborted` | Terminal; `user`, `external`, or mapped supervisor reason. |
| `active` | All ops finished and final verification passes | `completed` | Terminal; field content equals `plan.text` exactly. |
| `active` | Final verification fails | `aborted` | `reasonCode: 'verification-failed'`. |
| `paused` | Abort, guard, or supervisor event | `aborted` or `error` | Terminal; guards remain armed while paused. |
| `completed` / `aborted` / `error` | New `TG_ARM` with a new `sessionId` | `countdown` | Re-arm is explicit and user-initiated only. |

`TG_SET_SPEED` does not change phase. It is accepted during `countdown`, `active`, and `paused` (per contract), updates `SessionState.speedFactor`, and scales only delays that have not yet elapsed: the remaining portion of the current unpinned wait and all later unpinned waits. Pinned waits are tracked in real time and never scaled. Pausing the countdown itself is not specified in `CONTRACTS.md`.

## 7. Timing model summary

- **Plan:** `generatePlan({ text, timing, seed, disabledEventIds, pins })` returns `Plan` with `engineVersion`, `algorithmVersion`, normalized `text`, `seed`, `timing`, ordered `ops`, `events`, `disabledEventIds`, `pins`, `stats`, and `warnings`.
- **Ops:** `type` (one grapheme), `backspace` (one grapheme), `pause` (timed op with `reason`: `comma`, `sentence`, `paragraph`, `distraction`, or `notice`). Each op has semantic `id`, `delayMs` (wait before the op; pause duration for pause ops), and optional `pinned`.
- **Roles:** type ops carry `role: 'target' | 'typo' | 'retype'`; backspace ops carry `role: 'correction' | 'rewind'`; pause ops carry `reason`; type/pause ops may carry `eventId`.
- **Events:** `HumanEvent { id, kind: 'mistake' | 'rewind', label, enabled, opIds }`. Selection of mistakes and rewinds depends only on text, timing rates, and seed, not on disabled events; disabled events do not emit ops. Structure pause ids are anchored semantically so unrelated toggles do not rename them.
- **Pauses:** structural pauses (`comma`, `sentence`, `paragraph`, `distraction`) are anchored to target positions and emitted before the relevant target atom. `notice` pauses belong to a mistake or rewind event and precede its backspaces; they sample `detectionDelayMs`. Unpinned pause durations are sampled from their reason's range (notice: detection delay) and multiplied by `pauseScale`; pins are applied later by the solver.
- **Solver:** `wpm` mode scales unpinned active ops toward `targetWpm` within clamp bounds; `duration` mode scales unpinned ops by one common factor toward `targetDurationMs` within per-category bounds. Pinned delays override solved values, are excluded from the solve, and survive retiming exactly. Infeasible targets return the closest feasible plan with `stats.feasible = false`, `infeasibleReason`, and `feasibleMinMs`/`feasibleMaxMs`. Feasibility range is returned in both modes.
- **Stats:** `activeDelayMs` (type/backspace ops), `pauseDelayMs` (pause ops), `totalDelayMs`; `activeWpm = (chars / 5) / (activeDelayMs / 60000)`; `wallWpm = (chars / 5) / (totalDelayMs / 60000)`; `mistakes` and `rewinds` count enabled events only.
- **Runtime scheduling (`src/content/scheduler.ts`):**
  - Countdown is outside plan delays.
  - Each op waits `delayMs` before executing.
  - Unpinned waits keep their remaining time in plan time and run at `speedFactor`: real time = plan time / factor. Pinned waits keep remaining real time and ignore the factor.
  - Speed changes consume elapsed time at the old factor, then apply the new factor to the un-elapsed remainder of the current unpinned wait and later waits. Pinned waits are unaffected. Factors are clamped to 0.5-2.0 (default 1).
  - Pause freezes the remaining wait and clears the timer; resume re-arms the remaining time. Abort resolves any pending wait as aborted immediately and makes the scheduler inert.
  - All guards run after the wait, before the edit, and again after the edit.
  - Core `replayPlan` and `validatePlan` prove that applying the ops from empty produces `plan.text` with no underflow.

Full rules: [CONTRACTS.md](CONTRACTS.md).

## 8. DOM adapter layer

`src/content/adapters.ts` defines the internal `FieldAdapter` interface (`kind`, generic `label`, `checkEditable()`, `capture()`, `preflight(plan)`, `verify(expected)`, `type(atom, expected)`, `backspace(expected)`). It is not frozen in `CONTRACTS.md`. `checkEditable()` and `verify()` return a guard failure with a reason code; a failed edit returns `verification-failed`.

| Adapter | Targets | Captured state | Verification | Newlines |
| --- | --- | --- | --- | --- |
| `InputLikeAdapter` (`input`) | `input` types `text`, `search`, `email`, `url`, `tel` | native `value` + caret (`selectionStart`/`selectionEnd`) | Full `value` equals expected string; selection is collapsed and `selectionStart` equals expected caret; text mismatch reports `verification-failed`, caret drift `selection-moved`. | `preflight` rejects a plan containing line breaks with `unsupported-target`. |
| `InputLikeAdapter` (`textarea`) | `textarea` | same | same | Supported (LF). |
| `ContentEditableAdapter` | Plain editing-host `contenteditable` | `textContent` + DOM selection offset | `textContent` equals expected single-line string and the DOM selection is inside, collapsed, at the expected offset. | `preflight` rejects line breaks with `unsupported-target`. |

Capture behavior in the adapters:

- `createFieldAdapter` maps password inputs, unsupported input types, non-editable elements, and nested `contenteditable` regions to `TargetRejection('unsupported-target', ...)`; disabled or read-only fields to `target-readonly`; non-collapsed or unreadable selections to `selection-moved`.
- `ContentEditableAdapter.capture()` also rejects content whose measured editable text differs from `textContent` (unverifiable structure) with `unsupported-target`.
- `preflight()` rejects a final length that exceeds the element's `maxLength` (`unsupported-target`) and rejects line breaks in single-line adapters.
- `capture()` reads an existing value or text into `FieldState` and does not itself reject a non-empty field. The session controller/capture gate must reject non-empty targets before locking for the exact-replay invariant to hold (open item, [PLAN.md section 14](PLAN.md#14-open-contract-follow-ups)).

How one edit is applied (`type` appends one atom, `backspace` deletes one atom):

1. Confirm the field and selection still match the expected state; otherwise fail with `verification-failed`.
2. Preferred step: native editing command (`document.execCommand('insertText', false, atom)` or `document.execCommand('delete')`), which lets the browser apply the edit and emit its normal input events.
3. If the native command left the field unchanged, fallback: for input/textarea, `setRangeText` plus selection update, then dispatch an `InputEvent` (`insertText` or `deleteContentBackward`); for contenteditable, a `Range` insertion or deletion with the selection collapsed after it, then dispatch an `InputEvent`.
4. Read back the complete value or text and selection after every attempt. If it equals the expected state, report success. If the page modified or rejected the edit, or the fallback still does not match, fail with `verification-failed`.

Adapters never overwrite a mismatch, never clear existing content, and make at most the native-then-fallback attempt inside one op. The controller treats any failure as a hard abort. Limits and guarantees: [SAFETY.md](SAFETY.md); target matrix: [COMPATIBILITY.md](COMPATIBILITY.md).

## 9. Build output

`scripts/build.mjs` bundles with esbuild as IIFE browser bundles targeting `chrome116`, without source maps (`--minify` or `TYPEGAIT_MINIFY=1` enables minification), and clears `dist/` first.

| Output | Source / notes |
| --- | --- |
| `dist/background.js` | Bundle of `src/background/main.ts` (classic service worker bundle). |
| `dist/content.js` | Bundle of `src/content/main.ts` (programmatically injected content script). |
| `dist/sidepanel.js` | Bundle of `src/sidepanel/main.tsx` (Preact automatic JSX). |
| `dist/sidepanel.html` | Copied from `src/sidepanel/index.html`; references `./sidepanel.css` and `./sidepanel.js`. |
| `dist/sidepanel.css` | Copied from `src/sidepanel/styles.css` when present. |
| `dist/manifest.json` | Copied from `public/manifest.json` after preflight validation (MV3, version, background, side panel path, icons). |
| `dist/icons/icon16.png`, `icon32.png`, `icon48.png`, `icon128.png` | Copied from `public/icons/` (generated by `scripts/make-icons.mjs`). |

- `dist/` is the load-unpacked directory. Build entries are still landing as of this writing; the table reflects the current build script.
- `scripts/package.mjs` creates a zip under `release/` from `dist/` (`npm run package` runs build first).
- `npm run verify` runs `typecheck`, unit tests, and `build`. `npm run test:e2e` runs `build` and then Playwright.

Build tooling versions are declared in `package.json` (esbuild, TypeScript, Vitest, Playwright, jsdom, Preact).

## 10. Extension permissions

Manifest V3 entries as declared in `public/manifest.json` (see [ADR-0004](ADR/0004-extension-permissions-and-privacy.md)):

| Entry | Value / purpose |
| --- | --- |
| `manifest_version` | `3` |
| `name` / `short_name` / `version` | `Typegait` / `Typegait` / `0.1.0` |
| `minimum_chrome_version` | `116` (Chromium side panel behavior used by the background worker) |
| `permissions` | `sidePanel`, `storage`, `scripting` |
| `host_permissions` | `http://*/*`, `https://*/*` - on-demand injection into normal web pages |
| `background.service_worker` | `background.js` (classic IIFE bundle; no `"type": "module"`) |
| `side_panel.default_path` | `sidepanel.html` |
| `action` | Toolbar icon and title (`Open Typegait`); the background worker calls `sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` so clicking it opens the side panel |
| `icons` / `action.default_icon` | `icons/icon16.png`, `icon32.png`, `icon48.png`, `icon128.png` |
| `commands` (manifest key, not a permission) | `toggle-pause` (suggested default `Alt+Shift+P`), `abort-session` (suggested default `Alt+Shift+X`) |
| `content_security_policy.extension_pages` | `script-src 'self'; object-src 'self'` |

Not requested or declared: `tabs`, `activeTab`, `<all_urls>`, `webRequest`, `cookies`, `downloads`, clipboard permissions, declarative `content_scripts`, `web_accessible_resources`, `externally_connectable`. No remote code and no network hosts beyond user web pages.

## 11. Storage keys

| Key | Area | Shape | Lifetime | Content |
| --- | --- | --- | --- | --- |
| `typegait.activeSession` (`SESSION_STORAGE_KEY`) | `chrome.storage.session` | JSON string encoding `ActiveSessionRecord`: `{ "tabId": number, "windowId": number, "sessionId": string }` | Written by the background worker when `TG_STATE` reports phase `countdown`, `active`, or `paused`; removed on terminal `TG_STATE` phases (`completed`, `aborted`, `error`), supervisor aborts, session tab removal, and browser restart; restored by the worker from storage after a worker restart. | IDs only. No text, plan, URL, or page content. |

The background worker keeps the parsed record in memory as the authoritative session registration, using storage for restoration across MV3 worker suspension. No other storage keys are defined in the frozen contracts. If UI preferences are persisted later, they must be documented here and must never contain pasted text or page data. As of v0.1 design, pasted text and plans live only in memory.

## 12. Browser APIs used

| API / feature | Context | Use |
| --- | --- | --- |
| `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` | Background | Make an action click open the side panel. Called on worker load, `onInstalled`, and `onStartup`. |
| `chrome.commands.onCommand` | Background | Receive `toggle-pause` and `abort-session`; send `TG_TOGGLE_PAUSE` or `TG_ABORT` to the active tab. |
| `chrome.runtime.onMessage` / `sendMessage` | All contexts | Typed messaging and broadcasts. Background consumes `TG_STATE`; side panel consumes `TG_STATE` and `TG_EXTERNAL_ABORT`; background broadcasts `TG_EXTERNAL_ABORT` via `runtime.sendMessage`. |
| `chrome.scripting.executeScript` | Extension context holding `scripting` (side panel flow) | Inject the content script on demand after a ping finds no receiver. |
| `chrome.tabs.query` / `sendMessage` / `onActivated` / `onRemoved` / `onUpdated` | Side panel and background | Resolve the active tab; route messages; supervise tab activation, removal, and loading. |
| `chrome.windows.onFocusChanged` / `WINDOW_ID_NONE` | Background | Supervise window focus change/loss against the registered `windowId`. |
| `chrome.storage.session` (`get`/`set`/`remove`) | Background | Persist and restore the `typegait.activeSession` record across worker restarts. |
| DOM: `document.activeElement`, `ShadowRoot`, `Selection`, `InputEvent`, `execCommand`, `setRangeText`, `Range`, event listeners, visibility and layout checks | Content script | HUD, capture, guards, adapter edits, verification. |
| Timers (`setTimeout`/`clearTimeout`) and `Date.now()` elapsed tracking | Content script scheduler | Countdown, per-op waits, pause/resume, speed trim, metrics. Core never uses timers. |

## 13. Test layers

| Layer | Tooling | Coverage |
| --- | --- | --- |
| Core unit/property | Vitest | Normalization, limits, determinism, event toggle stability, pins, solver feasibility, replay/validation, Unicode/grapheme boundaries. |
| Adapter/controller | Vitest + jsdom + fake timers | Eligibility, append/backspace/caret, countdown capture, every guard and abort code, pause/resume, speed trim, cleanup, HUD test ids, newline rejection. |
| Side panel | Vitest + jsdom (or equivalent) | Editable controls, required test ids, previews, warnings, errors, timeline toggles/pins, live speed trim, message payloads, state rendering. |
| Background | Vitest with mocked Chrome APIs | Action click, command routing, session record tracking, tab/window watchers, external abort broadcast, no content storage/network. |
| End-to-end | Playwright + built unpacked extension in Chromium | Happy path exactness in input/textarea/contenteditable, password/unsupported rejection, kill switches, pause/resume, speed trim, HUD, storage/network checks. Pending. |
| Parity vectors | Generated from core (future) | Deterministic input/request -> plan/replay/stats fixtures for any future Rust/WASM or native port. |

Real-browser E2E verification is pending at the time of writing. Test files and fixtures are being added under `tests/`, but no test or build results are claimed in this document.
