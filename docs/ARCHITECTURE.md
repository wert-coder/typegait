# Typegait Architecture

**Status date:** 2026-12-30
**Implementation status:** v0.3.1 (engine 1.3.0) plus unreleased Phase 1–2 changes is implemented and locally verified as recorded in [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md). This document describes the architecture as implemented: core modules, content picker/HUD/controller/adapters/scheduler, side-panel UI, background worker, manifest, build, and package scripts. Verification coverage is summarized in section 13 and scoped in [COMPATIBILITY.md](COMPATIBILITY.md).

Related documents: [CONTRACTS.md](CONTRACTS.md), [PLAN.md](PLAN.md), [SAFETY.md](SAFETY.md), [COMPATIBILITY.md](COMPATIBILITY.md), [REQUESTS.md](REQUESTS.md), ADRs under [ADR/](ADR/).

## 1. Overview and design tenets

Typegait is a Manifest V3 Chromium extension with four runtime pieces:

1. A **pure TypeScript core** (`src/core`) that deterministically turns text, timing, seed, disabled events, and pins into a validated `Plan`.
2. A **side-panel UI** (`src/sidepanel`, Preact + TypeScript) with a redesigned main screen, settings, picking/running/stopped/completed views, light/dark themes, and persistence. The toolbar action opens the side panel through `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`; `sidepanel.html` is the only surface, and per-tab panels target `sidepanel.html?tabId=<id>`. There is no popup page.
3. A **background service worker** (`src/background`) that opens the side panel from the toolbar action, sets per-tab side panel targets, drives content-script pace-timer deadlines over the `typegait-ticker` port, routes keyboard commands, keeps ids-only per-tab session records, handles picker cancellation, and supervises only owning-tab close/navigation.
4. A **programmatically injected content script** (`src/content`) that renders the in-page field picker and HUD, validates and locks one picked field, intercepts keys under keyboard lock, executes ops on absolute-deadline timers (timed modes) or `MessageChannel`-yielded time-sliced batches (Instant mode), guards against hazards, applies edits through DOM adapters, verifies every edit by read-back, and retains a recovery snapshot for explicit Continue after a safety-guard abort.

Design tenets:

- Planning is pure and deterministic; all side effects (DOM, timers, browser APIs) live outside `src/core`.
- Only the content script edits page DOM. The background worker never touches page DOM; the side-panel UI never touches page DOM directly.
- The plan is data. It is generated and validated in the side-panel UI, sent in `TG_PICK`, and executed step by step by the content script only after a valid pick and countdown.
- The exact-field lock and verification are enforced in the content script at the point of every edit. The background supervisor is a second, asynchronous layer.
- The picker never edits: it validates candidates and explains invalid ones before any countdown, focus lock, or edit.
- Aborts are hard and never automatically resumed or retried. Only an explicit user Continue on a resumable safety-guard abort may re-verify the same locked field and finish remaining ops; all other recovery requires a fresh pick.
- Sessions are per tab, including `picking`. Switching tabs/windows, window blur, focusing the side panel, or page visibility changes never abort; only closing or navigating the owning tab ends its session or cancels its picker.
- No network, no remote code, no page content or field values in storage. Panel settings live in `chrome.storage.local`; the pasted draft text lives only in memory-backed `chrome.storage.session` (removed when cleared); persisted session records are ids only.

## 2. Module responsibilities

| Path | Runtime context | Responsibilities |
| --- | --- | --- |
| `src/core/` | UI bundle and tests (pure library) | Input normalization and limits; text stats; timing validation and defaults (`lockKeyboard` boolean, optional `instant` boolean); profile presets (Careful 36, Distracted 42, Casual 48, Average 62, Fast 140, Turbo 350, Warp 1,000, Lightspeed 6,000, Instant); deterministic event generation (mistakes, rewinds, pauses); lognormal type-delay sampling; water-filling timing solver for `wpm`/`duration`; Instant solver branch; pin/toggle handling; `replayPlan`; `validatePlan`. No DOM, clocks, timers, `Math.random`, or Chrome APIs. Engine/algorithm `1.3.0`. |
| `src/shared/` | All contexts | Message unions, `SessionPhase` (including `picking`), `AbortReasonCode`, `SessionState` (including `resumable`, `keyboardLocked`, `stateSeq`), `PickMessage`/`TG_PICK`, `CancelPickMessage`/`TG_CANCEL_PICK`, `PickCancelledMessage`/`TG_PICK_CANCELLED`, `ResumeMessage`/`TG_RESUME`, `GetStateMessage`/`TG_GET_STATE`, `SessionMetrics`, `PingResponse`, `SESSION_STORAGE_KEY`, `ActiveSessionRecord`, and the ticker port protocol. Frozen in `src/shared/messages.ts` and `src/shared/ticker.ts`. |
| `src/sidepanel/` | Side-panel extension page | Preact UI and state. `App.tsx` selects one view from phase/settings: `MainView`, `SettingsView`, `PickingView`, `RunningView`, `StoppedView`, `CompletedView`, plus `Header`, `PlanCard`, and `Icons`. Main screen: header with settings button, text box, word/character counts and estimate, Natural/Fast/Instant pace modes with readout and log 10–10,000 WPM slider (hidden for Instant with hint), Typos Off/Few/Lots (with custom hint), and **Pick field & type**. Settings: theme (System/Light/Dark), countdown, keyboard lock, detailed rates, advanced delay ranges, and reset. Picking: instruction and Cancel. Running: only status, time left, progress, Pause/Continue, Stop. Stopped/error: plain-language reason, Continue only when resumable, Back. Completed: typed-character/elapsed summary and Done. Light/dark palettes via CSS custom properties with `data-theme` on `<html>` and `div.app`; body text ≥13px with visible focus outlines. `src/sidepanel/lib/persistence.ts`: settings v2 under `typegait.settings` in `storage.local`, draft under `typegait.draftText` in `storage.session`. `pace.ts`: mode/Typos presets and log slider mapping. `timingDraft.ts`: timing draft parse/sanitize. `sessionText.ts`: view/session copy. `chrome.ts`: extension messaging/injection/per-tab helpers. `hooks/useSession.ts`: session state, hydration, guards, picker and command messaging. Legacy components (`TransportDock`, `RhythmCard`, `ScriptCard`, `TimelineCard`, unused helpers) remain on disk unreachable from `App.tsx` until Phase 5 cleanup. |
| `src/content/` | Page (isolated world), injected by `chrome.scripting.executeScript` | Idempotent bootstrap (ping/guard flag); `picker.ts`: open-shadow-root field picker on `#typegait-picker-host` with hover/click validation, valid/invalid highlighting, plain reasons, Esc cancel, and theme support; `hud.ts`: 268px warm-neutral themed HUD progress box on `#typegait-hud-host` (`hud`, `hud-status`, `hud-progress`, `hud-detail`, `hud-pause`, `hud-resume`, `hud-stop`, `hud-dismiss`; attributes `data-phase`, `data-theme`, `data-keyboard-lock`, `data-reason-code`; Pause/Stop hidden in terminal phases); `controller.ts`: session state machine, picker lifecycle, countdown and picked-target capture/re-verification, target eligibility and exact-field lock, guard listeners and per-op checks, timed scheduler with pause/Continue (including countdown pause) and speed factor, Instant loop (`runInstantSession`) yielding via `MessageChannel` (fallback `setTimeout(0)`) in 8 ms/400-op batches, `TG_GET_STATE`, resumable guard-abort snapshot and `TG_RESUME`, DOM adapters with whole-field verification, terminal cleanup, monotonic `stateSeq`, and `TG_STATE` reporting. `worker-timer.ts`: background-worker ticker client with local fallback. |
| `src/background/` | MV3 service worker | Calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on module load, install, and startup (failures swallowed) so the toolbar action opens the side panel; there is no manifest popup. For each http(s) tab calls `chrome.sidePanel.setOptions({ tabId, path: "sidepanel.html?tabId=<id>", enabled: true })` on activation/update and install/startup (failures swallowed). Accepts `typegait-ticker` ports and answers `TICKER_ARM`/`TICKER_CLEAR` with `TICKER_TICK` at the requested absolute deadline (in-memory; numeric ids/deadlines only). Tracks live sessions in an in-memory `Map` keyed by tab id plus a memory-only latest-state cache per tab. Consumes `TG_STATE`: persists only an ids-only JSON array of `{ tabId, windowId, sessionId }` records (sorted by tab id) under `typegait.activeSession` in `chrome.storage.session` while phases are `picking`, `countdown`, `active`, or `paused`; clears a tab's record on terminal phases (including resumable `aborted`, re-registered if Continue later emits `active`). Handles `TG_PICK_CANCELLED`: clears the tab's record and cached state only when the stored `sessionId` matches, rewriting/removing storage. Restores records after worker restart and accepts the legacy single-record shape. Does not abort on tab activation, window focus changes, or visibility changes. Aborts only the owning session on tab removal or `status: "loading"`: clears that tab's record, updates its cached state, sends `TG_ABORT { external: true }` when reachable (cancelling a picker during `picking`), and broadcasts `TG_EXTERNAL_ABORT` to extension pages. Routes keyboard commands to the sole live session's tab when exactly one exists, otherwise to the active tab. Answers `TG_GET_STATE` asynchronously with `{ ok: true, session, state }` from its memory-only cache. Serializes lifecycle/state handling through a queue. No network, no page DOM, no page content. |
| `scripts/` | Node.js build tooling | `scripts/build.mjs` bundles the three entry points (`sidepanel`, `content`, `background`) with esbuild, preflights `manifest.json` (`side_panel.default_path: "sidepanel.html"`, rejects `action.default_popup`), and copies static assets to `dist/`; `scripts/package.mjs` builds a zip under `release/` from `dist/` (no `popup.html`); `scripts/make-icons.mjs` generates the PNG icons using Node built-ins and no metadata. |
| `tests/` | Vitest / Playwright | Core unit/property, jsdom adapter/controller/picker/HUD/scheduler, side-panel unit, mocked-background supervisor, and Chromium extension end-to-end tests. Local results and scope are in [DEVLOG.md](DEVLOG.md), [REQUESTS.md](REQUESTS.md), and section 13. |

## 3. Data flow

```text
+-------------------------- Side panel (extension page) ------------------------------------+
|  Preact UI: main / settings / picking / running / stopped / completed                     |
|       |                                                                                   |
|       +--> src/sidepanel/lib/persistence: settings v2 in storage.local, draft in session   |
|       +--> src/core: generatePlan(request) -> Plan; validatePlan(plan)                    |
|       |    (plan, timing, seed, disabledEventIds, pins kept in memory only)               |
|       v                                                                                   |
|  Commands: TG_PICK{plan, countdownMs, sessionId, theme} | TG_CANCEL_PICK                 |
|            TG_TOGGLE_PAUSE | TG_RESUME | TG_ABORT | TG_DISMISS_HUD                         |
+---------------|---------------------------------------------------------------------------+
                | chrome.tabs.sendMessage to the target tab (after TG_PING / injection)
                v
+------------------------------- Background service worker --------------------------------+
|  Toolbar action -> sidePanel.setPanelBehavior({openPanelOnActionClick: true})             |
|  Per http(s) tab: sidePanel.setOptions({tabId, path: sidepanel.html?tabId=<id>, enabled})|
|  chrome.commands.onCommand -> TG_TOGGLE_PAUSE / TG_ABORT to sole session tab, else active  |
|  Watchers: tabs.onActivated (panel target only), tabs.onRemoved, tabs.onUpdated(loading)  |
|  Consumes TG_STATE: picking/countdown/active/paused -> upsert Map + latestStates cache;    |
|                     terminal -> cache state, clear tab record (sessionId must match)       |
|  Consumes TG_PICK_CANCELLED: clears matching tab record + cached state                     |
|  Session records: chrome.storage.session["typegait.activeSession"]                       |
|                   = JSON array of { tabId, windowId, sessionId } (ids only)              |
|  Pace ticker: typegait-ticker port -> TICKER_ARM{id,dueAt} -> TICKER_TICK{id} at deadline |
|  TG_GET_STATE from panel -> { ok, session, state } from memory-only cache                |
|  On owning tab close/navigation loading: TG_ABORT{external: true} -> tab (if reachable);  |
|                        TG_EXTERNAL_ABORT -> extension pages; other tabs unaffected        |
+---------------|---------------------------------------------------------------------------+
                | chrome.tabs.sendMessage(tabId, TG_ABORT | TG_TOGGLE_PAUSE | TG_GET_STATE)
                v
+------------------------------- Content script (page, isolated world) ---------------------+
|  Picker (#typegait-picker-host)   HUD progress box (#typegait-hud-host)   Controller      |
|       |                                  ^                           |                    |
|       | hover/click/Esc                  | hud-pause/resume/stop     +--> guards          |
|       v                                  | hud-dismiss               +--> keyboard lock   |
|  validation -> countdown -> lock         |                           +--> scheduler/Instant|
|                                          |                           +--> resume snapshot |
|                                          |                           +--> DOM adapter     |
+------------------------------------------|-----------------------------------------------+
        | TG_STATE (runtime message, throttled / immediate on phase change;
        |           carries stateSeq, resumable, keyboardLocked, metrics)
        | TG_PICK_CANCELLED (Esc, cancel, or abort while picking)
        v
  Side panel (renders state through sessionGuard) and background worker (registers/clears record)
                                                     Page DOM: exactly one locked field
                                                     (input / textarea / plain contenteditable)
```

Notes:

- The side-panel UI generates the plan and keeps pasted text in memory for the live plan; the text-box draft is persisted only in `chrome.storage.session` (`typegait.draftText`; `chrome.storage.local` holds settings v2 without text). The plan travels to the content script in `TG_PICK`. The background worker never receives the text or plan.
- The content script sends `TG_STATE` updates. Throttled progress updates are sent during `active` (about every 100 ms or every N ops); Instant batches update the HUD and emit state at most about every 100 ms plus on finish. Phase changes are sent immediately; a `TG_RESUME` success/refusal emits fresh state with an incremented `stateSeq`. The side panel renders them through `sessionGuard`; the background worker consumes them to keep its per-tab Map, ids-only `typegait.activeSession` array, and memory-only latest-state cache in sync while a session is in `picking`, `countdown`, `active`, or `paused`, and to clear that tab's record on terminal phases.
- `TG_PICK_CANCELLED` is broadcast by the content script when Esc, panel Cancel, or an abort cancels the picker; the background clears the tab's record/latest state only if its `sessionId` matches.
- `TG_GET_STATE` lets a panel (including a freshly opened per-tab panel) ask its content script for the authoritative retained state; if the content script does not answer, it may ask the background worker, which returns its memory-only cached state (used only for terminal hydration).
- `TG_EXTERNAL_ABORT` is broadcast to extension pages on supervisor aborts (owning tab removed or navigating) and when the registered tab is removed.
- When the HUD's Continue is clicked after a resumable abort, the content script emits `active` (or a non-resumable `aborted` refusal) with a newer `stateSeq`; the side panel accepts that state only for the same session with a strictly newer sequence while its tracked abort was resumable (or for its own in-flight `TG_RESUME`). The background worker re-registers the session from the `active` `TG_STATE`.

## 4. Sequence: pick, countdown, lock, typing, pause, keyboard lock, continue, stop

```text
User            Side panel            Background SW          Content script          Page DOM
 | paste text,    |                       |                      |                     |
 | choose pace,   |                       |                      |                     |
 | Pick field     |                       |                      |                     |
 |--------------->| generatePlan()        |                      |                     |
 |                | validatePlan()        |                      |                     |
 |                | set local picking     |                      |                     |
 |                |--- TG_PING; inject content script via scripting.executeScript if absent
 |                |--- TG_PICK{plan,countdownMs,sessionId,theme} ->|                    |
 |                |                       |                      | mount picker, no lock/edit
 |  hover/click page field -------------------------------------->| validate candidate  |
 |  (valid: green; invalid: red + reason, click prevented)        |                     |
 |  click valid field ------------------------------------------->| onPicked: re-check, |
 |                |                       |                      | focus, capture+preflight
 |                |                       |                      | stop picker, begin  |
 |                |                       |                      | countdown, HUD      |
 |                |<-- TG_STATE(countdown) -------------------------|                     |
 |                |                       |<-- TG_STATE(countdown) -> register record  |
 |  countdown reaches 0                   |                      | re-check picked     |
 |                |                       |                      | target connected +  |
 |                |                       |                      | focused; capture,   |
 |                |                       |                      | snapshot value+caret,
 |                |                       |                      | validate eligibility,
 |                |                       |                      | (reject -> TG_STATE(error))
 |                |                       |                      | lock exact element  |
 |                |<-- TG_STATE(active) ------(also broadcast to background)----------|
 |                |                       |                      | for each op:        |
 |                |                       |                      |  wait delayMs       |
 |                |                       |                      |  run guards         |
 |                |                       |                      |  apply edit ------->| edit value/text
 |                |                       |                      |  read back <--------| value + selection
 |                |                       |                      |  verify == expected |
 |                |<-- TG_STATE(active progress, throttled) ------|                     |
 |                |   (Instant: batches of <=8 ms/<=400 ops,     |                     |
 |                |    yield via MessageChannel, same guards)    |                     |
 |  Esc / Cancel while picking: TG_CANCEL_PICK or Esc ----------->| cancelPick(): idle,  |
 |                |<-- TG_PICK_CANCELLED{sessionId} --------------| broadcast            |
 |                |                       |<-- TG_PICK_CANCELLED -> clear tab record if match
 |  Pause/Continue via side panel: TG_TOGGLE_PAUSE --------------->| freeze/resume wait  |
 |  Pause/Continue via HUD: hud-pause click ---------------------->| freeze/resume wait  |
 |  Pause/Continue via Alt+Shift+P: ------>| onCommand -> sole session tab (else active tab) TG_TOGGLE_PAUSE
 |                                         |  countdown: freeze remainder, no lock; active: freeze wait
 |                                         |  paused: Continue resumes countdown or typing from frozen time
 |  keys pressed while lock on:            |                      | window capture keydown
 |  (physical key in page) -------------------------------------->| preventDefault/stop, modifiers & Alt+Shift+P/X pass
 |  keys pressed while lock off:           |                      | active/paused keydown -> abortWithRecovery(input-detected)
 |  guard abort (focus change, value/caret drift, verification mismatch, typing when lock off, etc.)
 |                |<-- TG_STATE(aborted, reasonCode, resumable=true, stateSeq) ------|
 |                |  stopped view; resume-button only when resumable                |
 |                |<-- TG_STATE(aborted, ...) ------> background clears record      |
 |  Continue (panel resume-button or HUD hud-resume): TG_RESUME ->| guardLock() re-verifies
 |                |<-- TG_STATE(active, stateSeq+1) or TG_STATE(aborted, resumable=false, stateSeq+1)
 |                |  accepted only when strictly newer for the same session        |
 |                |                       |                      | resume remaining ops from currentOpIndex
 |  completion: final full verify passes -> nextOpIndex == planOpCount                   |
 |                |<-- TG_STATE(completed) ---(also broadcast to background)-----------|
 |                |                       |<-- TG_STATE(completed) -> clear record     |
 |  ---- stop paths ----                   |                      |                     |
 |  HUD Stop / panel Stop -> TG_ABORT --------------------------->| abort, cleanup, not resumable
 |  Alt+Shift+X: ------------------------->| onCommand -> TG_ABORT{reason} ->|            |
 |  tab switch / window blur / panel focus / page hidden ---------->| no abort; typing    |
 |  owning tab close or reload/navigate    |                       | continues           |
 |                |                       |-- TG_ABORT{external: true, reason} ->|      |
 |                |<-- TG_EXTERNAL_ABORT{tabId, sessionId?, reason}                     |
 |                |<-- TG_STATE(aborted | error, reasonCode) (also to background) --|
 |                |                       |  clear that tab's record                   |
```

## 5. Message protocol summary

Defined in `src/shared/messages.ts`. All messages are typed unions carried over `chrome.runtime` or `chrome.tabs` messaging, prefixed with `TG_`.

| Message | Sender -> receiver | Payload | Purpose |
| --- | --- | --- | --- |
| `TG_PICK` | Side panel -> content script | `{ type: 'TG_PICK', plan: Plan, countdownMs: number, sessionId: string, theme?: 'light' \| 'dark' }` | Starts picking with the validated plan, countdown, session id, and optional resolved theme. Content enters `picking` and mounts the picker without focusing, locking, or editing. Countdown begins only after a valid pick passes re-check/focus/capture/preflight. Rejected as busy while picking/running. |
| `TG_CANCEL_PICK` | Side panel -> content script | `{ type: 'TG_CANCEL_PICK' }` | Cancels picking: only valid in `picking`; tears down picker/plan, sets `idle`, clears `sessionId`, broadcasts `TG_PICK_CANCELLED`. Returns `{ ok: false, phase }` when not picking. |
| `TG_ARM` | Side panel/legacy -> content script | `{ type: 'TG_ARM', plan: Plan, countdownMs: number, sessionId: string }` | Legacy flow retained for tests/back-compat: starts countdown immediately and captures `document.activeElement` at zero (no picker). Rejected as busy while picking/running. |
| `TG_TOGGLE_PAUSE` | Side panel -> owning content script; background -> content script (sole live session tab, else active tab, from the toggle-pause command; HUD click directly) | `{ type: 'TG_TOGGLE_PAUSE' }` | Toggles pause/continue in `countdown`, `active`, or `paused`, including countdown freeze (`countdownRemainingMs`, no lock), active timed wait freeze, and Instant batch-boundary pause/restart. |
| `TG_RESUME` | Side panel (continue after abort) -> content script | `{ type: 'TG_RESUME' }` | Explicit Continue after a resumable safety-guard abort; never automatic. Reply `{ ok, phase, error?, reasonCode?, message? }`. Re-verifies via `guardLock()` and resumes from `currentOpIndex` or refuses safely with no edit. HUD `hud-resume` invokes the same controller method in-page. |
| `TG_ABORT` | Side panel -> owning content script; background -> content script (sole live session tab for the abort command, else active tab; owning tab for supervisor aborts) | `{ type: 'TG_ABORT', reason?: string, external?: boolean }` | Aborts the current session. During picking it cancels the picker with the same cleanup/cancellation broadcast. HUD/panel Stop end with `user`; abort shortcut maps to `external`; supervisor aborts set `external: true`. Non-guard aborts are not resumable. |
| `TG_SET_SPEED` | Side panel hook/engine capability -> content script | `{ type: 'TG_SET_SPEED', factor: number }` | Live speed trim (0.5x–2.0x) for remaining unpinned ops. Kept in hook/engine; Phase 2 exposes no UI control. |
| `TG_DISMISS_HUD` | Side panel -> content script | `{ type: 'TG_DISMISS_HUD' }` | Dismisses the HUD in terminal or idle phase. Sent only by panel `dismiss()` in terminal phases. |
| `TG_PING` | Side panel -> content script | `{ type: 'TG_PING' }` | Checks whether the content script is injected/responsive. Reply `{ ok: true, ready: true, phase }`. |
| `TG_GET_STATE` | Side panel -> content script or background worker | `{ type: 'TG_GET_STATE', tabId?: number }` | Content replies synchronously `{ ok: true, state: SessionState \| null }` (authoritative retained state incl. terminal; `null` only when idle). Background answers asynchronously `{ ok: true, session, state }` from memory-only caches. |
| `TG_STATE` | Content script -> side panel, background worker, extension pages | `{ type: 'TG_STATE', state: SessionState }` | Throttled progress (~100 ms; Instant per batch), immediate on phase changes/terminal states/resume. Side panel accepts only for current session id from owning tab through `sessionGuard`; background registers/clears tab records and caches state. |
| `TG_PICK_CANCELLED` | Content script -> side panel, background worker, extension pages | `{ type: 'TG_PICK_CANCELLED', sessionId: string }` | Broadcast when picking is cancelled by Esc, panel Cancel, or abort. Side panel resets to idle when `sessionId` matches current picking session; background clears matching record/latest state. |
| `TG_EXTERNAL_ABORT` | Background -> extension pages | `{ type: 'TG_EXTERNAL_ABORT', tabId: number, sessionId?: string, reason: string }` | Broadcast when the background aborts an owning session/tab close or navigation; panel ignores unless it matches its own tab/session. During picking, the panel resets to idle and shows `Picker closed — <reason>.` |

Type unions:

- `SidepanelToContentMessage = PickMessage | CancelPickMessage | ArmMessage | TogglePauseMessage | ResumeMessage | AbortMessage | SetSpeedMessage | DismissHudMessage | PingMessage | GetStateMessage`
- `BackgroundToContentMessage = TogglePauseMessage | AbortMessage`
- `ExtensionBroadcastMessage = StateMessage | ExternalAbortBroadcast | PickCancelledMessage`

`SessionState` fields: `sessionId`, `phase`, `planOpCount`, `currentOpIndex`, `countdownRemainingMs?`, `targetLabel?`, `lockLevel?` (`'exact-field'`), `speedFactor`, `elapsedMs`, `message?`, `reasonCode?`, `metrics?` (`mistakesCorrected`, `backspaces`, `typedOps`), `updatedAt`, `resumable?`, `keyboardLocked?`, `stateSeq?`.

`reason` in `TG_ABORT`/`TG_EXTERNAL_ABORT` is a free-form string; `SessionState.reasonCode` is the typed `AbortReasonCode`. `mapAbortMessage` maps empty → `user` (or `external` when `external: true`), `user` → `user`, legacy tab/window strings → `tab-or-window-changed`, reasons containing `navigat` → `navigation`, legacy hidden strings → `visibility-hidden`, `timeout` → `timeout`, `external`/`Emergency shortcut`/`emergency`/`external: true` → `external`, otherwise `user`.

`targetLabel` is a generic type label (`input[type=text]`, `textarea`, `contenteditable`) and never contains field content.

## 6. State machine phases

`SessionPhase` in `src/shared/messages.ts` is `picking | countdown | active | paused | completed | aborted | error`. `idle` is not a `SessionPhase`; it is reported by `TG_PING` (and as a local panel state) when no session exists.

| From | Event | To | Notes |
| --- | --- | --- | --- |
| `idle` | `TG_PICK` received | `picking` | Validates message shape/plan prerequisites; adopts plan/session id/theme; mounts picker; no focus/lock/edit; resets speed factor to 1 and clears any snapshot. |
| `picking` | Hover/click candidate | `picking` | Picker validates and highlights valid/invalid with reason; invalid clicks prevented; valid click runs `onPicked` (connected, eligible, focused, capture + preflight). |
| `picking` | Valid pick passes re-check/focus/preflight | `countdown` | Picker stops; countdown timer and HUD start for the picked target; no target locked yet. |
| `picking` | Esc, `TG_CANCEL_PICK`, or `TG_ABORT` | `idle` (or external abort outcome) | Picker torn down; `TG_PICK_CANCELLED` broadcast; no edits. |
| `idle` | Legacy `TG_ARM` received | `countdown` | Validates message shape; starts countdown timer; shows HUD; no picker. |
| `countdown` | Countdown reaches zero and picked target (or legacy `activeElement`) capture/preflight succeeds | `active` | Confirms picked target connected + focused (legacy reads `activeElement`); snapshots content/caret; locks exact target; arms guards; schedules first op. |
| `countdown` | Capture/preflight rejected: focus moved (`focus-change`), target gone (`target-gone`), no focused editable field/password/unsupported type or element/rich or multiline contenteditable/newline-incompatible plan/`maxLength` overflow (`unsupported-target`), disabled/read-only (`target-readonly`), non-collapsed or unverifiable selection (`selection-moved`) | `error` | Terminal; zero edits; HUD shows `Error: ...`. |
| `picking`/`countdown` | User, navigation, or supervisor/owning-tab abort before capture | `idle` (picker) or `aborted` (countdown) | Terminal cleanup; not resumable. Tab/window switches and hidden pages do not abort. |
| `countdown` | `TG_TOGGLE_PAUSE` before lock | `paused` | Freezes remaining countdown in `countdownRemainingMs`; no field captured/locked. |
| `paused` (before lock) | `TG_TOGGLE_PAUSE` (Continue) | `countdown` | Restarts countdown for the frozen remainder. |
| `active` | `TG_TOGGLE_PAUSE` | `paused` | Timed mode freezes remaining delay; Instant stops at next batch boundary. Locked field/guards stay active. |
| `paused` (after lock) | `TG_TOGGLE_PAUSE` (Continue) | `active` | Timed mode continues remaining delay; Instant bumps generation and restarts `runSession(gen, currentOpIndex)`. Re-verifies lock. |
| `active` | Guard or verification failure | `aborted` | Guard-originated aborts retain snapshot and emit `resumable: true`; no auto-resume/retry. |
| `active` | `TG_ABORT` or supervisor abort | `aborted` | Terminal; never resumable. |
| `active` | All ops finished and final verification passes | `completed` | Whole field equals `prefix + typedSegment + suffix`; typed segment equals `plan.text`. |
| `active` | Final verification fails | `aborted` | Guard-originated failure uses `abortWithRecovery`; can be explicitly continued after re-verification. |
| `paused` | Abort, guard, or supervisor event | `aborted` | Guards stay armed while paused. |
| `aborted` with `resumable: true` | Explicit `TG_RESUME` and `guardLock()` succeeds | `active` | Restores refs, fresh scheduler (timed) or Instant loop, generation bump, fresh state; remaining ops from `currentOpIndex`. |
| `aborted` with `resumable: true` | Explicit `TG_RESUME` and `guardLock()` fails | `aborted` | Refusal: snapshot/refs cleared, failure reason, `resumable: false`, fresh state; no edits. |
| `completed` / `aborted` / `error` | New `TG_PICK` (or legacy `TG_ARM`) with new `sessionId` | `picking` / `countdown` | Explicit/user-initiated only. `TG_RESUME` on non-resumable/completed/error is rejected (`Nothing to continue.`). |

**Resume snapshot invariants.** `captureResumeSnapshot()` runs only inside `terminate` when `resumable && phase === 'aborted'` (set by `abortWithRecovery`). It stores plan, ops, op count, `currentOpIndex`, locked target, adapter, expected `FieldState`, target label, metrics, elapsed time, and speed factor. User abort, external/supervisor/navigation abort, capture error, completion, and teardown never retain it. `resumeSession()` restores refs, runs `guardLock()`, and either clears the snapshot and continues or clears it permanently and refuses.

**Instant execution invariants.** `isInstantPlan()` reads `plan?.timing?.instant === true`. `runInstantSession(gen, startIndex)` awaits one non-timed `yieldToMain()`, then processes ops in batches that break at 8 ms or 400 ops. Each op runs `guardLock()` and `executeOp()`; pause ops make no edit. After each batch it updates HUD/state at most about every 100 ms or on finish and yields via `MessageChannel` (fallback `setTimeout(0)`). Generation/phase checks after every yield and op discard stale loops. Final full guard runs before `completed`.

**Keyboard lock invariants.** `isKeyboardLockEnabled()` reads `plan?.timing.lockKeyboard === true`; active in running phases. Capture listener ignores untrusted events and HUD-originating events, passes extension combos (Alt+Shift+P/X) and pure modifiers, and cancels other trusted keydowns without aborting. With lock off, trusted non-modifier typing keys during a locked phase call `abortWithRecovery('input-detected', 'Keyboard input detected')`.

**Side-panel state guard.** `src/sidepanel/lib/sessionGuard.ts` tracks `{ sessionId, stateSeq, resumable }`. Non-terminal phases are always accepted. After terminal (`completed`/`aborted`/`error`), incoming states are accepted only when sequence is finite and newer (when provided) and only for an in-flight panel Continue or an abort tracked as resumable (HUD-initiated Continue/refusal) for the same session. A refusal (`aborted`) must have `resumable !== true`. States without `stateSeq` fall back only for HUD continuation.

`TG_SET_SPEED` does not change phase; it scales the un-elapsed remainder of the current unpinned wait and later unpinned waits, never pinned waits. Phase 2 exposes no live-speed UI control.

## 7. Timing model summary

- **Plan:** `generatePlan({ text, timing, seed, disabledEventIds, pins })` returns `Plan` with `engineVersion`/`algorithmVersion` (`1.3.0`), normalized `text`, `seed`, `timing` (including `lockKeyboard` and optional `instant`), ordered `ops`, `events`, `disabledEventIds`, `pins`, `stats`, and `warnings`.
- **Timing bounds and presets:** target WPM 10–10,000; duration 500–3,600,000 ms; countdown 0–15 s; mistake rate 0–10/100 chars; rewrite rate 0–20/100 words; pause scale 0.25–2. Active key delay 1–520 ms; backspace interval 1–150 ms. Built-in presets: Careful 36, Distracted 42, Casual 48, Average 62 (= `DEFAULT_TIMING`), Fast 140, Turbo 350, Warp 1,000, Lightspeed 6,000, Instant (mode wpm, targetWpm 10,000, targetDurationMs 500, countdownSec 3, lockKeyboard true, instant true). `lockKeyboard` is a boolean default true; `instant` is optional boolean.
- **Ops:** `type` (one grapheme), `backspace` (one grapheme), `pause` (`comma`/`sentence`/`paragraph`/`distraction`/`notice`), each with semantic `id`, `delayMs`, optional `pinned`.
- **Roles/events:** type ops carry `role: 'target' | 'typo' | 'retype'`; backspace ops carry `'correction' | 'rewind'`; `HumanEvent { id, kind, label, enabled, opIds }`; selection is deterministic from text/rates/seed independent of disabled events.
- **Pauses:** structural pauses anchored to target positions; `notice` belongs to mistake/rewind events and samples `detectionDelayMs`; durations multiplied by `pauseScale`; pins applied later by the solver.
- **Type-delay sampling:** deterministic lognormal factor `clamp(exp(sigma*z), 0.25, 4)`, `sigma = 0.14 + 0.46 * rhythmVariation`, scaled by base delay, character class, punctuation slowdown, role, and occasional hesitation `1.25 + 0.7 * rng.next()` with probability `0.06 + 0.16 * rhythmVariation`.
- **Solver:** Instant uses `solveInstant(rawOps)` (zero delays, pins ignored, feasible range 0, identical events). Otherwise `wpm` water-fills budget above lower bounds proportional to raw delays within caps; `duration` scales unpinned ops by one factor within bounds. Pinned delays override solved values. Infeasible targets return closest feasible plan with `feasible: false`, `infeasibleReason`, feasible range.
- **Stats:** `activeDelayMs`, `pauseDelayMs`, `totalDelayMs`; `activeWpm`/`wallWpm` from chars/5 per minute, both `0` in Instant; mistakes/rewinds count enabled events only.
- **Runtime scheduling (`src/content/scheduler.ts`, timed):** countdown outside plan delays; each op waits `delayMs`; unpinned waits run at `speedFactor` (real = plan/factor), pinned waits keep real time; pause freezes remaining wait, resume re-arms; absolute deadlines catch up and are driven through the background-worker ticker while hidden; guards run after waits and around edits.
- **Instant execution (`src/content/controller.ts`):** no timed scheduler; one initial `yieldToMain()`, then zero-delay batches (8 ms/400 ops) with per-op `guardLock()`/`executeOp()`, `MessageChannel` yields, throttled HUD/state updates, pause at batch boundaries.

## 8. DOM adapter layer

`src/content/adapters.ts` defines `FieldAdapter` (`kind`, generic `label`, `checkEditable()`, `capture()`, `preflight(plan)`, `verify(expected)`, `type(atom, expected)`, `backspace(expected)`). It is not frozen in `CONTRACTS.md`.

| Adapter | Targets | Captured state | Verification | Newlines |
| --- | --- | --- | --- | --- |
| `InputLikeAdapter` (`input`, except email) | `input` types `text`, `search`, `url`, `tel` | native `value` + collapsed caret | Full `value` equals expected (`prefix + typedSegment + suffix`); caret collapsed at expected offset; text mismatch `verification-failed`, caret drift `selection-moved`. | `preflight` rejects line breaks with `unsupported-target`. |
| `InputLikeAdapter` (`input[type=email]`) | `input[type=email]` | native `value` + `UNKNOWN_CARET = -1` | Full `value` equals expected; caret unchecked; each native edit must be exactly one atom inserted/deleted. | `preflight` rejects line breaks. |
| `InputLikeAdapter` (`textarea`) | `textarea` | native `value` + collapsed caret | Same as non-email input, with LF newlines included. | Supported (LF); newline typing skips native command and uses verified fallback. |
| `ContentEditableAdapter` | Plain inline editing-host `contenteditable` | `textContent` + DOM selection offset | `textContent` equals expected single-line state and DOM selection is inside, collapsed, at expected offset. | `preflight` rejects line breaks with `unsupported-target`. |

Capture behavior:

- `createFieldAdapter` rejects password inputs, unsupported input types, non-editable elements, and nested `contenteditable` regions with `unsupported-target`; disabled/read-only with `target-readonly`.
- Normal inputs/textareas require readable, collapsed `selectionStart`/`selectionEnd`; non-collapsed rejects `selection-moved`, unreadable endpoints `unsupported-target`.
- Email inputs skip selection API (`caret = -1`).
- `ContentEditableAdapter.capture()` requires selection inside the root and collapsed with offset in `[0, text.length]` (`selection-moved` otherwise); rejects unsupported markup (`br`, blocks, non-inline elements, nested editables) or measured editable text differing from `textContent` with `unsupported-target`.
- `preflight()` rejects line breaks in single-line inputs/contenteditable, and rejects a final or peak length above `maxLength` (existing length plus net/peak plan additions) with `unsupported-target`.
- `capture()` snapshots existing content and locked caret as `FieldState`; existing content is preserved as `prefix + typedSegment + suffix`.

How one edit is applied:

1. Confirm live field still matches expected state; otherwise fail with `verification-failed` (or `selection-moved` for caret drift).
2. Preferred step: native `document.execCommand('insertText', false, atom)` or `execCommand('delete')`. Email uses native only; textarea newline typing skips native.
3. Fallback only if native left field unchanged: `setRangeText` + selection update + `InputEvent` for inputs/textareas; `Range` insertion/deletion + selection + `InputEvent` for `contenteditable`. If native changed the field unexpectedly, fail without fallback.
4. Read back complete value/text and selection after every attempt; success only on exact match; email also requires structural single-atom insertion/deletion.

Adapters never overwrite a mismatch, clear existing content, or retry outside one native-then-fallback attempt.

## 9. Build output

`scripts/build.mjs` bundles with esbuild as IIFE browser bundles targeting `chrome116`, without source maps (`--minify` or `TYPEGAIT_MINIFY=1` enables minification), and clears `dist/` first.

| Output | Source / notes |
| --- | --- |
| `dist/background.js` | Bundle of `src/background/main.ts` (classic service worker). |
| `dist/content.js` | Bundle of `src/content/main.ts` (programmatically injected content script). |
| `dist/sidepanel.js` | Bundle of `src/sidepanel/main.tsx` (Preact automatic JSX). |
| `dist/sidepanel.html` | Copied from `src/sidepanel/index.html` (only surface); references `./sidepanel.css` and `./sidepanel.js`. |
| `dist/sidepanel.css` | Copied from `src/sidepanel/styles.css`. |
| `dist/manifest.json` | Copied from `public/manifest.json` after preflight (MV3, version, background, `side_panel.default_path`, rejects `action.default_popup`, icons). No `popup.html`. |
| `dist/icons/icon16.png`, `icon32.png`, `icon48.png`, `icon128.png` | Copied from `public/icons/` (generated by `scripts/make-icons.mjs`). |

- `dist/` is the load-unpacked directory; generated outputs are gitignored.
- `scripts/package.mjs` creates a zip under `release/` from `dist/` (`npm run package` runs build first) and expects no `popup.html`.
- `npm run verify` runs `typecheck`, unit tests, and `build`. `npm run test:e2e` runs `build` then Playwright.
- Build tooling versions are declared in `package.json`; `engines.node >= 20`; version remains `0.3.1` until Phase 5.

## 10. Extension permissions

Manifest V3 entries in `public/manifest.json` (see [ADR-0004](ADR/0004-extension-permissions-and-privacy.md)):

| Entry | Value / purpose |
| --- | --- |
| `manifest_version` | `3` |
| `name` / `short_name` / `version` | `Typegait` / `Typegait` / `0.3.1` |
| `description` | `Private, local-only typing into one locked field: human-like pacing or Instant copy-paste speed, persistent across tabs.` |
| `minimum_chrome_version` | `116` |
| `permissions` | `sidePanel`, `storage`, `scripting` |
| `host_permissions` | `http://*/*`, `https://*/*` — on-demand injection into normal web pages |
| `background.service_worker` | `background.js` (classic IIFE bundle) |
| `side_panel.default_path` | `sidepanel.html` (opened by the toolbar action) |
| `action` | Toolbar icon and title (`Open Typegait`) only; no `default_popup`. Worker calls `sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on load, install, and startup. |
| `icons` / `action.default_icon` | `icons/icon16.png`, `icon32.png`, `icon48.png`, `icon128.png` |
| `commands` (manifest key) | `toggle-pause` (Alt+Shift+P), `abort-session` (Alt+Shift+X) |
| `content_security_policy.extension_pages` | `script-src 'self'; object-src 'self'` |

Not requested/declared: `tabs`, `activeTab`, `<all_urls>`, `webRequest`, `cookies`, `downloads`, clipboard permissions, declarative `content_scripts`, `web_accessible_resources`, `externally_connectable`.

## 11. Storage keys

| Key | Area | Shape | Lifetime | Content |
| --- | --- | --- | --- | --- |
| `typegait.activeSession` (`SESSION_STORAGE_KEY`) | `chrome.storage.session` | JSON string encoding an array of `ActiveSessionRecord`: `[{ "tabId": number, "windowId": number, "sessionId": string }, ...]` sorted by `tabId` (removed when empty); legacy single-record JSON accepted on restore. | Written whenever the per-tab Map changes on `TG_STATE` phases `picking`, `countdown`, `active`, or `paused`; record removed on terminal phases, matching `TG_PICK_CANCELLED`, owning-tab close/navigation aborts (also clearing cached state), and browser restart; restored after worker restart. | IDs only. No text, plan, URL, field value, or page content. |
| `typegait.settings` (`SETTINGS_STORAGE_KEY`) | `chrome.storage.local` | `{ "version": 2, "theme": "system"\|"light"\|"dark", "mode": "natural"\|"fast"\|"instant", "timingDraft": object }` | Written by the side panel with 150 ms debounce and `pagehide` flush; loaded once on mount before any save. Sanitizes/migrates v1 (`profileId` fast family → `fast`, `instant` → `instant`, else `natural`) and drops `seedInput`/`disabledEventIds`/`pins`; normalizes Instant to `instant: true`, target WPM 10,000. Persists across restarts. | Panel settings only. No pasted text, page content, field values, URLs, or plans. |
| `typegait.draftText` (`DRAFT_STORAGE_KEY`) | `chrome.storage.session` | Raw string of text-box contents | Written by the side panel with 150 ms debounce and `pagehide` flush; removed when draft is empty; memory-only and cleared when browser session ends. Hydration restores form state only, never a session. | Pasted draft text only. Never in `chrome.storage.local`, logs, URLs, or network. |

All panel storage access goes through `src/sidepanel/lib/persistence.ts`; failures are swallowed and a missing `chrome.storage` disables persistence. Background keeps live sessions in an in-memory `Map` keyed by tab id, a memory-only `latestStates` cache per tab, and memory-only ticker deadlines. Plans and typed content live only in memory.

## 12. Browser APIs used

| API / feature | Context | Use |
| --- | --- | --- |
| `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` | Background | Called on load, install, and startup (failures swallowed) so the toolbar action opens the side panel. |
| `chrome.sidePanel.setOptions({ tabId, path, enabled })` | Background | Point each http(s) tab's panel at `sidepanel.html?tabId=<tabId>` on activation, URL/complete updates, and install/startup. |
| `chrome.commands.onCommand` | Background | Receive `toggle-pause`/`abort-session`; send `TG_TOGGLE_PAUSE`/`TG_ABORT` to sole live session tab, else active tab. |
| `chrome.runtime.onMessage` / `sendMessage` | All contexts | Typed messaging/broadcasts: background consumes `TG_STATE`/`TG_PICK_CANCELLED`, answers `TG_GET_STATE`, broadcasts `TG_EXTERNAL_ABORT`; side panel consumes `TG_STATE`/`TG_EXTERNAL_ABORT`/`TG_PICK_CANCELLED`, sends `TG_GET_STATE` and session commands. |
| `chrome.scripting.executeScript` | Side panel | Inject content script on demand after ping finds no receiver. |
| `chrome.tabs.query` / `sendMessage` / `get` / `onActivated` / `onRemoved` / `onUpdated` | Side panel and background | Resolve target/active tab; route messages to owning tab; get tab URL for options; activation only updates options; removal/loading aborts that tab's session. |
| `chrome.storage.session` | Background and side panel | Background persists/restores ids-only `typegait.activeSession`; side panel keeps `typegait.draftText`. |
| `chrome.storage.local` | Side panel | Saves settings v2 under `typegait.settings`. |
| `chrome.runtime.onConnect` / `connect({ name: 'typegait-ticker' })` | Background and content | Content arms absolute deadlines (`TICKER_ARM`/`TICKER_CLEAR`) and receives `TICKER_TICK`; numeric ids/deadlines only. |
| DOM: `document.activeElement`, `ShadowRoot`, `Selection`, `InputEvent`, `KeyboardEvent`, `execCommand`, `setRangeText`, `Range`, listeners, layout checks | Content | Picker, HUD, capture, guards, keyboard lock, adapters, verification. |
| Timers and clocks (`setTimeout`/`clearTimeout`, `Date.now()`/`performance.now()`, `MessageChannel`) | Content | Countdown, per-op waits, pause/Continue, speed factor, metrics; scheduler/deadlines via `WorkerTimers` (worker-backed with local fallback); Instant yields via `MessageChannel` (fallback `setTimeout(0)`). Core never uses timers. |

**Keyboard-lock boundary.** Window-level capture `keydown` listener in the isolated world cancels trusted page keydowns unless another page-world capture listener ran earlier or browser/OS handling consumes the key outside the page. Browser shortcuts, browser chrome focus, OS shortcuts, and non-keyboard input (paste, drop, IME, automation) are not intercepted; guards remain responsible for those.

## 13. Test layers

| Layer | Tooling | Coverage |
| --- | --- | --- |
| Core unit/property | Vitest (121 tests in 4 files) | Normalization, limits, determinism, event toggles, pins, solver feasibility/water-filling, high-speed jitter variance retention, Instant mode, replay/validation, Unicode/grapheme boundaries, presets, `lockKeyboard`/`instant` validation. |
| Adapter/controller | Vitest + jsdom + fake timers (233 tests in 10 files) | Eligibility and capture/preflight `error`; adapters and whole-field verification; existing content; email value-only; countdown capture; guards/abort codes; pause/Continue incl. countdown; visibility/window-blur non-abort; keyboard lock; resumable abort/Continue/refusals; state sequencing; speed trim; cleanup; HUD attributes and terminal controls; newline/`maxLength` rejection; Instant loop; `TG_GET_STATE`; picker lifecycle/hover/click/Esc/cancel/abort (22 picker tests); worker timer. |
| Side panel | Vitest (62 tests in 7 files) + Playwright E2E | Status copy, state sequencing guard, defensive `TG_STATE` parsing, timing draft parsing incl. `instant`, plan summary, `readPanelTabId`/`resolveStartTab` per-tab helpers, pace/tempo presets and slider mapping, settings v2 persistence/migration; UI flow exercised through Playwright. |
| Background | Vitest with mocked Chrome APIs (35 tests in 1 file) | `setPanelBehavior`, per-tab `sidePanel.setOptions`, multi-session Map and ids-only JSON array incl. legacy restore, `picking` active phase, `TG_PICK_CANCELLED`, command routing, tab activation non-abort, owning-tab removal/loading aborts + `TG_EXTERNAL_ABORT`, `TG_GET_STATE` cache, serialized lifecycle, no content storage/network. |
| End-to-end | Playwright + built unpacked extension in Chromium (26 tests in 6 spec files) | Picker valid/invalid flows and Esc/Cancel, panel smoke and picker-driven Instant flow, exact typing (clean, mistakes/rewinds, existing content, 1,000/2,000/6,000/10,000 WPM), multiline textarea, plain contenteditable, HUD/panel Pause/Continue, countdown pause, HUD Stop, focus-change abort, keyboard lock on/off, Continue success/refusals, tab switch while active, settings v2/draft persistence, themes/screenshots. |
| Parity vectors | Generated from core (future) | Deterministic request → plan/replay/stats fixtures for future Rust/WASM/native ports. |

Observed locally on 2026-12-30 for the unreleased Phase 2 changes: `npm run verify` passed (strict typecheck, **451 Vitest tests in 22 files**, build); `npm run test:e2e` passed **26 Playwright tests in 6 spec files** against the built unpacked extension in Chromium (see [DEVLOG.md](DEVLOG.md) for timing and [COMPATIBILITY.md](COMPATIBILITY.md) for scope). Real-site compatibility beyond fixtures remains best-effort and subject to manual checks in [COMPATIBILITY.md](COMPATIBILITY.md).
