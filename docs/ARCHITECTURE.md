# Typegait Architecture

**Status date:** 2026-12-25
**Implementation status:** v0.3.1 (engine 1.3.0) is implemented and locally verified as recorded in [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md), including fast pacing (10–10,000 WPM), the Lightspeed (6,000 WPM) and **Instant** (copy-paste speed) presets, human-like jitter with a variance-preserving solver, keyboard-lock mode, explicit Continue after safety-guard aborts, per-tab session persistence across tab/window/visibility changes, the compact warm-neutral toolbar popup with live-session collapse (and the same UI as an optional per-tab side panel), and the v0.3.1 version/release/documentation refresh. This document describes the architecture as implemented (core modules, content adapters/scheduler/HUD/controller, side panel UI, background worker, manifest, build and package scripts) and checked against the code. Verification coverage is summarized in section 13 and scoped in [COMPATIBILITY.md](COMPATIBILITY.md).

Related documents: [CONTRACTS.md](CONTRACTS.md), [PLAN.md](PLAN.md), [SAFETY.md](SAFETY.md), [COMPATIBILITY.md](COMPATIBILITY.md), [REQUESTS.md](REQUESTS.md), ADRs under [ADR/](ADR/).

## 1. Overview and design tenets

Typegait is a Manifest V3 Chromium extension with four runtime pieces:

1. A **pure TypeScript core** (`src/core`) that deterministically turns text, timing, seed, disabled events, and pins into a validated `Plan`.
2. A **side-panel UI** (`src/sidepanel`, Preact + TypeScript) that hosts the Timing Studio, persists panel settings and the session draft, generates plans, and acts as the user's control surface. The toolbar action opens the Chrome side panel (`chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`; there is no manifest popup); `sidepanel.html` is the single surface, and per-tab panels target `sidepanel.html?tabId=<id>`.
3. A **background service worker** (`src/background`) that opens the side panel from the toolbar action, sets per-tab side panel targets, drives content-script pace timer deadlines over the `typegait-ticker` port, routes keyboard commands, keeps per-tab session records, and supervises only owning-tab close/navigation.
4. A **programmatically injected content script** (`src/content`) that renders the HUD, captures and locks one field, intercepts keys under keyboard lock, executes ops either on paused timers (timed modes) or in `MessageChannel`-yielded time-sliced batches (Instant mode), guards against hazards, applies edits through DOM adapters, verifies every edit by read-back, and retains a recovery snapshot for explicit Continue after a safety-guard abort.

Design tenets:

- Planning is pure and deterministic; all side effects (DOM, timers, browser APIs) live outside `src/core`.
- Only the content script edits page DOM. The background worker never touches page DOM; the side-panel UI never touches page DOM directly.
- The plan is data. It is generated in the side-panel UI, validated, sent in `TG_ARM`, and executed step by step by the content script.
- The exact-field lock and verification are enforced in the content script at the point of every edit. The background supervisor is a second, asynchronous layer.
- Aborts are hard and never automatically resumed or retried. Only an explicit user Continue on a resumable safety-guard abort may re-verify the same locked field and finish remaining ops; all other recovery requires a fresh Start / `TG_ARM`.
- Sessions are per tab. Switching tabs/windows, window blur, focusing the popup/side panel, or page visibility changes never abort; each tab keeps its own session (and optional side-panel target), and only closing or navigating the owning tab ends its session.
- No network, no remote code, no page content or field values in storage. Panel settings live in `chrome.storage.local`; the pasted draft text lives only in memory-backed `chrome.storage.session` (removed when cleared); persisted session records are ids only.

## 2. Module responsibilities

| Path | Runtime context | Responsibilities |
| --- | --- | --- |
| `src/core/` | UI bundle and tests (pure library) | Input normalization and limits; text stats; timing validation and defaults (`lockKeyboard` boolean included, optional `instant` boolean); profile presets (Careful 36, Distracted 42, Casual 48, Average 62, Fast 140, Turbo 350, Warp 1,000, Lightspeed 6,000, Instant, custom via UI); deterministic event generation (mistakes, rewinds, pauses); human-like lognormal type-delay sampling with hesitations; water-filling timing solver for `wpm` and `duration` modes; Instant solver branch that keeps every emitted op with `delayMs: 0` and returns `feasibleMinMs = feasibleMaxMs = 0`; pin and toggle handling; `replayPlan`; `validatePlan`; public exports frozen in `CONTRACTS.md`. No DOM, clocks, timers, `Math.random`, or Chrome APIs. Engine/algorithm `1.3.0`. |
| `src/shared/` | All contexts | Message unions, `SessionPhase`, `AbortReasonCode`, `SessionState` (including `resumable`, `keyboardLocked`, `stateSeq`), `ResumeMessage`/`TG_RESUME`, `ResumeResult`, `GetStateMessage`/`TG_GET_STATE`, `GetStateResponse`, `BackgroundGetStateResponse`, `SessionMetrics`, `PingResponse`, `SESSION_STORAGE_KEY`, `ActiveSessionRecord`. Frozen in `src/shared/messages.ts`. |
| `src/sidepanel/` | Side-panel extension page | Preact UI and state in a compact warm-neutral panel (`#f4efe7` page, `#fffdf9` surface, `#2b2622` ink, single `#bc4f2b` accent). `src/sidepanel/index.html` builds `sidepanel.html`, the single side-panel surface opened by the toolbar action; there is no popup page. `src/sidepanel/lib/persistence.ts` saves panel settings under `typegait.settings` in `chrome.storage.local` and the draft text under `typegait.draftText` in `chrome.storage.session` (removed when empty), hydrating once on mount before debounced saves and flushing on `pagehide`. Paste → pace → Start up front: Text card (seed in `seed-section` disclosure), Pace card (slow-to-fast presets including **Instant · copy-paste speed** last before Custom, WPM/Duration segmented mode, log speed slider 10–10,000 WPM, visible `lock-keyboard-input` toggle, `instant-hint` when Instant is active, `tuning-section` and `advanced-section` disclosures), plan card rendered inside the transport dock (`.dock__plan`; `plan-instant` chip showing `Instant copy-paste` instead of WPM), Timeline in a disclosure, sticky transport dock. Root `form.app` carries `data-live="true"` during countdown/active/paused, hiding the top bar, workspace, and dock plan readout so only the small progress/transport dock remains; terminal phases restore the full panel. Reading `?tabId=<id>` (`readPanelTabId`) makes a per-tab panel target that tab when it is http(s), otherwise it falls back to the active http(s) tab. On mount and when the panel becomes visible with no session of its own, `hydrateFromTab` queries content `TG_GET_STATE` and, if unreachable, accepts only the background worker's cached terminal state. Ensures the content script is injected and sends `TG_ARM`, `TG_TOGGLE_PAUSE`, `TG_RESUME`, `TG_ABORT`, `TG_SET_SPEED`, `TG_PING`, `TG_GET_STATE`, and `TG_DISMISS_HUD` to the tab that owns the session, handling `TG_STATE` (filtered by session id and sender tab) and `TG_EXTERNAL_ABORT`. Incoming states pass through `sessionGuard` (`stateSeq` ordering + resumable tracking) so HUD-initiated Continue/refusal states can safely follow a terminal abort while stale states cannot resurrect ended sessions. Editing WPM/duration or mode clears `instant` and switches the preset select to `custom`. `useSession` exposes `resume` and `resumeBusy`. Bundled to `dist/sidepanel.js`; both `src/sidepanel/index.html` and `src/sidepanel/popup.html` reference `./sidepanel.css` and `./sidepanel.js`. |
| `src/content/` | Page (isolated world), injected by `chrome.scripting.executeScript` | Idempotent bootstrap (ping/guard flag); compact 252px warm-neutral HUD progress box in an open shadow root on host `#typegait-hud-host` (`hud`, `hud-status`, `hud-progress`, `hud-detail`, `hud-pause`, `hud-resume`, `hud-stop`, `hud-dismiss`; attributes `data-phase`, `data-keyboard-lock`, `data-reason-code`); session controller state machine; countdown and atomic capture; target eligibility and exact-field lock; guard listeners and per-op/guard checks (no visibility or window-blur abort); timed scheduler with pause/Continue (including countdown pause) and live speed trim; Instant loop (`runInstantSession`) yielding via `MessageChannel` (fallback `setTimeout(0)`) in batches bounded by 8 ms or 400 ops, with the same `guardLock()` and `executeOp()` edit+read-back verification for every op; `TG_GET_STATE` returning the retained authoritative state; resumable guard-abort snapshot and `TG_RESUME` re-verification (Instant restarts the loop from `currentOpIndex`); DOM adapters that snapshot existing content and caret (email value-only with `UNKNOWN_CARET = -1`), insert typed text at the locked caret, and verify the whole field (`prefix + typedSegment + suffix`) for input types text/search/email/url/tel, textarea, and plain inline single-line contenteditable; terminal cleanup; monotonic `stateSeq` and `TG_STATE` reporting. |
| `src/background/` | MV3 service worker | Calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on load, install, and startup (failures swallowed) so the toolbar action opens the side panel; there is no manifest popup. For each http(s) tab calls `chrome.sidePanel.setOptions({ tabId, path: "sidepanel.html?tabId=<id>", enabled: true })` on activation/update and install/startup (failures swallowed) so a per-tab panel shows that tab's session. Accepts `typegait-ticker` ports on `chrome.runtime.onConnect` and answers `TICKER_ARM`/`TICKER_CLEAR` with `TICKER_TICK` at the requested absolute deadline (in-memory timers; numeric ids and deadlines only). Tracks live sessions in an in-memory `Map` keyed by tab id plus a memory-only latest-state cache per tab. Consumes `TG_STATE`: persists only an ids-only JSON array of `{ tabId, windowId, sessionId }` records (sorted by tab id) under `typegait.activeSession` in `chrome.storage.session` while phases are `countdown`, `active`, or `paused`; clears a tab's record on terminal phases, including resumable `aborted` (re-registered if Continue later emits `active`). Restores records after worker restart and accepts the legacy single-record shape. Does not abort on tab activation, window focus changes, or visibility changes. Aborts only the owning session on tab removal or `status: "loading"`: clears that tab's record, updates its cached state, sends `TG_ABORT { external: true }` when the tab is reachable, and broadcasts `TG_EXTERNAL_ABORT` to extension pages. Routes keyboard commands to the sole live session's tab when exactly one session exists, otherwise to the active tab (`{ active: true, lastFocusedWindow: true }`). Answers `TG_GET_STATE` asynchronously with `{ ok: true, session, state }` from its memory-only cache. Serializes lifecycle/state handling through a queue. No network, no page DOM, no page content. |
| `scripts/` | Node.js build tooling | `scripts/build.mjs` bundles the three entry points with esbuild and copies static assets to `dist/`; `scripts/package.mjs` builds a zip under `release/` from `dist/`; `scripts/make-icons.mjs` generates the PNG icons referenced by the manifest. |
| `tests/` | Vitest / Playwright | Core unit/property, jsdom adapter/controller/HUD/scheduler, side-panel helpers/unit, mocked-background supervisor, and Chromium extension end-to-end tests. Local results and scope are in [DEVLOG.md](DEVLOG.md), [REQUESTS.md](REQUESTS.md), and section 13. |

## 3. Data flow

```text
+-------------------------- Side panel (extension page) ------------------------------------+
|  Preact UI (compact Text / Pace / Plan / Timeline + live minimal dock)                     |
|       |                                                                                   |
|       +--> src/sidepanel/lib/persistence: settings in storage.local, draft in session      |
|       +--> src/core: generatePlan(request) -> Plan; validatePlan(plan)                    |
|       |    (plan, timing, seed, disabledEventIds, pins kept in memory only)               |
|       v                                                                                   |
|  Transport: TG_ARM{plan, countdownMs, sessionId} | TG_RESUME | TG_TOGGLE_PAUSE | TG_ABORT   |
+---------------|---------------------------------------------------------------------------+
                | chrome.tabs.sendMessage to the target tab (after TG_PING / injection)
                v
+------------------------------- Background service worker --------------------------------+
|  Toolbar action -> sidePanel.setPanelBehavior({openPanelOnActionClick: true})             |
|  Per http(s) tab: sidePanel.setOptions({tabId, path: sidepanel.html?tabId=<id>, enabled})|
|  chrome.commands.onCommand -> TG_TOGGLE_PAUSE / TG_ABORT(reason) to sole session tab,     |
|                               otherwise active tab                                       |
|  Watchers: tabs.onActivated (panel target only), tabs.onRemoved, tabs.onUpdated(loading)  |
|  Consumes TG_STATE from content script:                                                  |
|    countdown/active/paused -> upsert tab record in Map + memory latestStates cache        |
|    terminal -> cache state, clear tab record (sessionId must match)                      |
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
|  HUD progress box (#typegait-hud-host, open shadow root)   Session controller            |
|       ^                                            |                                      |
|       | hud-pause / hud-resume / hud-stop          +--> guards (focus, selection, DOM,   |
|       | hud-dismiss                                |    target visibility, input, nav)    |
|       |                                            +--> keyboard lock (window keydown cap) |
|       |                                            +--> timed scheduler OR Instant loop    |
|       |                                            |    (MessageChannel-yielded batches)   |
|       |                                            +--> resume snapshot -> guardLock()     |
|       |                                            +--> DOM adapter (apply + read back)   |
+-------|--------------------------------------------|--------------------------------------+
        | TG_STATE (runtime message, throttled / immediate on phase change;
        |           carries stateSeq, resumable, keyboardLocked, metrics)
        v
  Popup/side panel (renders state through sessionGuard) and background worker (registers/clears record)
                                                     Page DOM: exactly one locked field
                                                     (input / textarea / plain contenteditable)
```

Notes:

- The side-panel UI generates the plan and keeps the pasted text in memory for the live plan; the text-box draft itself is persisted only in `chrome.storage.session` (`typegait.draftText`, `chrome.storage.local` holds settings without text). The plan travels to the content script in `TG_ARM`. The background service worker never receives the text or plan.
- The content script sends `TG_STATE` updates. Throttled progress updates are sent during `active` (about every 100 ms or every N ops); Instant batches update the HUD and emit state at most about every 100 ms plus on finish. Phase changes are sent immediately; a `TG_RESUME` success or refusal emits fresh state with an incremented `stateSeq`. The popup/side-panel UI renders them through `sessionGuard`, and the background worker consumes them to keep its per-tab Map, ids-only `typegait.activeSession` array, and memory-only latest-state cache in sync while a session is in `countdown`, `active`, or `paused`, and to clear that tab's record on terminal phases.
- `TG_GET_STATE` lets the popup or a panel (including a freshly opened per-tab panel) ask its content script for the authoritative retained state; if the content script does not answer, it may ask the background worker, which returns its memory-only cached state (used only for terminal hydration).
- `TG_EXTERNAL_ABORT` is broadcast to extension pages on supervisor aborts (owning tab removed or navigating) and when the registered tab is removed (where no tab message can be delivered).
- When the in-page HUD's Continue is clicked after a resumable abort, the content script emits `active` (or a non-resumable `aborted` refusal) with a newer `stateSeq`; the popup/side panel accepts that state only for the same session with a strictly newer sequence while its tracked abort was resumable (or for its own in-flight `TG_RESUME`). The background worker re-registers the session from the `active` `TG_STATE`.

## 4. Sequence: arm, countdown, lock, typing, pause, keyboard lock, continue, stop

```text
User            Popup/side panel     Background SW          Content script          Page DOM
 |  paste text,    |                       |                      |                     |
 |  choose pace,   |                       |                      |                     |
 |  Start          |                       |                      |                     |
 |---------------->| generatePlan()        |                      |                     |
 |                 | validatePlan()        |                      |                     |
 |                 |--- TG_PING; inject content script via scripting.executeScript if absent
 |                 |--- TG_ARM{plan, countdownMs, sessionId} ----->|                     |
 |                 |                       |                      | start countdown, HUD|
 |                 |<-- TG_STATE(countdown, stateSeq) --(runtime broadcast; background also receives)
 |                 |                       |<-- TG_STATE(countdown) -> register record  |
 |  click target field in page ------------------------------->   | focus moves freely  |
 |                 |                       |                      | countdown reaches 0 |
 |                 |                       |                      | capture activeElement,
 |                 |                       |                      | snapshot value+caret,
 |                 |                       |                      | validate eligibility,
 |                 |                       |                      | (reject -> TG_STATE(error, reasonCode))
 |                 |                       |                      | lock exact element  |
 |                 |<-- TG_STATE(active) ------(also broadcast to background)----------|
 |                 |                       |                      | for each op:        |
 |                 |                       |                      |  wait delayMs       |
 |                 |                       |                      |  run guards         |
 |                 |                       |                      |  apply edit ------->| edit value/text
 |                 |                       |                      |  read back <--------| value + selection
 |                 |                       |                      |  verify == expected |
 |                 |<-- TG_STATE(active progress, throttled) ------|                     |
 |                 |   (Instant: batches of <=8 ms/<=400 ops,     |                     |
 |                 |    yield via MessageChannel, same guards)    |                     |
 |                 |                       |                      |                     |
 |  Pause/Continue via side panel: TG_TOGGLE_PAUSE --------------->| freeze/resume wait  |
 |  Pause/Continue via HUD: hud-pause click ---------------------->| freeze/resume wait  |
 |  Pause/Continue via Alt+Shift+P: ------>| onCommand -> sole session tab (else active tab) TG_TOGGLE_PAUSE
 |                                         |  countdown: freeze remainder, no lock; active: freeze wait
 |                                         |  paused: Continue resumes countdown or typing from frozen time
 |                                         |                      |                     |
 |  keys pressed while lock on:            |                      | window capture keydown
 |  (physical key in page) -------------------------------------->| preventDefault/stop, modifiers & Alt+Shift+P/X pass
 |  keys pressed while lock off:           |                      | active/paused keydown -> abortWithRecovery(input-detected)
 |                                         |                      |                     |
 |  guard abort (focus change, value/caret drift, verification mismatch, typing when lock off, etc.)
 |                 |<-- TG_STATE(aborted, reasonCode, resumable=true, stateSeq) ------|
 |                 |  full panel restored; resume-button shown only when resumable   |
 |                 |<-- TG_STATE(aborted, ...) ------> background clears record      |
 |  Continue (panel resume-button or HUD hud-resume): TG_RESUME ->| guardLock() re-verifies
 |                 |<-- TG_STATE(active, stateSeq+1) or TG_STATE(aborted, resumable=false, stateSeq+1)
 |                 |  accepted only when strictly newer for the same session        |
 |                 |                       |                      | resume remaining ops from currentOpIndex
 |                                         |                      |                     |
 |  completion: final full verify passes -> nextOpIndex == planOpCount                   |
 |                 |<-- TG_STATE(completed) ---(also broadcast to background)-----------|
 |                 |                       |<-- TG_STATE(completed) -> clear record     |
 |                 |                       |                      |                     |
 |  ---- stop paths ----                   |                      |                     |
 |  HUD Stop / panel Stop -> TG_ABORT --------------------------->| abort, cleanup, not resumable
 |  Alt+Shift+X: ------------------------->| onCommand -> TG_ABORT{reason} ->|            |
 |  tab switch / window blur / panel focus / page hidden ---------->| no abort; typing    |
 |  owning tab close or reload/navigate    |                       | continues           |
 |                 |                       |-- TG_ABORT{external: true, reason} ->|      |
 |                 |<-- TG_EXTERNAL_ABORT{tabId, sessionId?, reason}                     |
 |                 |<-- TG_STATE(aborted | error, reasonCode) (also to background) --|
 |                 |                       |  clear that tab's record                   |
```

## 5. Message protocol summary

Defined in `src/shared/messages.ts`. All messages are typed unions carried over `chrome.runtime` or `chrome.tabs` messaging. Message names use the `TG_` prefix.

| Message | Sender -> receiver | Payload | Purpose |
| --- | --- | --- | --- |
| `TG_ARM` | Side panel -> content script | `{ type: 'TG_ARM', plan: Plan, countdownMs: number, sessionId: string }` | Starts a new session with the validated plan (whose `timing.lockKeyboard` selects keyboard behavior), countdown, and session id. Resets speed factor to 1. |
| `TG_TOGGLE_PAUSE` | Side panel -> owning content script; background -> content script (sole live session tab, else active tab, from the toggle-pause command; HUD click directly) | `{ type: 'TG_TOGGLE_PAUSE' }` | Toggles pause/continue in `countdown`, `active`, or `paused`. During countdown (before lock) it freezes the remaining countdown and reports `countdownRemainingMs`; when paused, Continue restarts the countdown from that remainder. During active timed typing it freezes the remaining delay over the locked field; when paused, Continue resumes from that remaining delay. In Instant mode, Pause stops the loop at the next batch boundary and Continue bumps the generation and restarts `runSession(gen, currentOpIndex)`. |
| `TG_RESUME` | Side panel (continue after abort) -> content script | `{ type: 'TG_RESUME' }` | Explicit Continue after a resumable safety-guard abort. Never sent automatically. Reply is `ResumeResult` `{ ok, phase, error?, reasonCode?, message? }`. The content controller re-verifies the same locked field via `guardLock()`; on success it resumes remaining ops from `currentOpIndex` (fresh `TimingScheduler` at the preserved speed factor in timed mode, or a restarted Instant loop) and emits fresh `active` state; on failure it clears the recovery snapshot, stays `aborted`, emits non-resumable state with the failure reason, and makes no edit. Rejected when running (`A session is already running.`) or with no snapshot (`Nothing to continue.`). The HUD's `hud-resume` invokes the same controller method in-page. |
| `TG_ABORT` | Side panel -> owning content script; background -> content script (sole live session tab for the abort command, otherwise active tab; owning tab for supervisor aborts) | `{ type: 'TG_ABORT', reason?: string, external?: boolean }` | Aborts the current session. HUD Stop and panel Stop end with `user`; the abort shortcut is forwarded by the background worker with reason `Emergency shortcut`, mapped by the content controller to `external`; supervisor aborts (owning tab close/navigation) set `external: true` with a descriptive reason. Non-guard aborts are not resumable. |
| `TG_SET_SPEED` | Side panel -> content script | `{ type: 'TG_SET_SPEED', factor: number }` | Live speed trim (0.5x–2.0x in the UI) for remaining unpinned ops. |
| `TG_DISMISS_HUD` | Side panel -> content script | `{ type: 'TG_DISMISS_HUD' }` | Dismisses the HUD in terminal or idle phase. Listed among the side panel's sends in `CONTRACTS.md`; the content controller handles it. |
| `TG_PING` | Side panel -> content script | `{ type: 'TG_PING' }` | Checks whether the content script is already injected and responsive. Reply is `PingResponse`: `{ ok: true, ready: true, phase: SessionPhase | 'idle' }`. |
| `TG_GET_STATE` | Side panel -> content script or background worker | `{ type: 'TG_GET_STATE', tabId?: number }` | Query the current session state for a tab (for a content script, its own page). The content script answers synchronously with `{ ok: true, state: SessionState | null }`: its authoritative retained state including terminal states, `null` only when `idle`. The background worker answers asynchronously with `{ ok: true, session: ActiveSessionRecord | null, state: SessionState | null }` from memory-only caches for `tabId` (or the sender tab id). |
| `TG_STATE` | Content script -> side panel, background worker, and extension pages | `{ type: 'TG_STATE', state: SessionState }` | Throttled progress during active typing (about every 100 ms; Instant also updates per batch); immediate on phase changes and terminal states, including resume success/refusal. The side panel accepts it only for the current session id from the owning tab and renders it through `sessionGuard`; the background worker registers or clears that tab's session record and updates its memory-only state cache from it. |
| `TG_EXTERNAL_ABORT` | Background -> extension pages | `{ type: 'TG_EXTERNAL_ABORT', tabId: number, sessionId?: string, reason: string }` | Broadcast when the background worker aborts an owning session because its tab was removed or started loading/navigating; the panel ignores it unless it matches its own tab and session. |

Type unions:

- `SidepanelToContentMessage = ArmMessage | TogglePauseMessage | ResumeMessage | AbortMessage | SetSpeedMessage | DismissHudMessage | PingMessage | GetStateMessage`
- `BackgroundToContentMessage = TogglePauseMessage | AbortMessage`
- `ExtensionBroadcastMessage = StateMessage | ExternalAbortBroadcast`

`SessionState` fields: `sessionId`, `phase`, `planOpCount`, `currentOpIndex` (index of the next op; equals `planOpCount` when finished), `countdownRemainingMs?`, `targetLabel?`, `lockLevel?` (`'exact-field'`), `speedFactor`, `elapsedMs`, `message?`, `reasonCode?`, `metrics?` (`mistakesCorrected`, `backspaces`, `typedOps`), `updatedAt`, `resumable?` (true only when `phase === 'aborted'` with a retained recovery snapshot), `keyboardLocked?` (true while running with lock enabled), `stateSeq?` (positive integer, monotonic per controller/emission across the session's lifetime).

`reason` in `TG_ABORT` and `TG_EXTERNAL_ABORT` is a free-form string; `SessionState.reasonCode` is the typed `AbortReasonCode`. The content controller's `mapAbortMessage` maps an empty reason to `user` (or `external` when `external: true`); exact `user` to `user`; legacy tab/window strings to `tab-or-window-changed` (kept for protocol compatibility; the controller and background no longer emit them for tab/window switches); reasons containing `navigat` to `navigation`; legacy `visibility-hidden` or reasons containing `hidden` to `visibility-hidden` (kept for compatibility; page visibility changes no longer abort); `timeout` to `timeout`; `external`, `Emergency shortcut`, `emergency`, or `external: true` to `external`; and anything else to `user`. That mapping is not frozen in `messages.ts` or `CONTRACTS.md` (see [PLAN.md section 14](PLAN.md#14-open-contract-follow-ups)).

`targetLabel` is a generic type label (for example `input[type=text]`, `textarea`, `contenteditable`) and never contains field content. Timeline `HumanEvent.label` values never contain page data.

## 6. State machine phases

`SessionPhase` in `src/shared/messages.ts` is `countdown | active | paused | completed | aborted | error`. `idle` is not a `SessionPhase`; it is only reported by `TG_PING` when no session exists.

| From | Event | To | Notes |
| --- | --- | --- | --- |
| `idle` | `TG_ARM` received | `countdown` | Validates message shape and plan prerequisites; starts countdown timer; shows HUD; clears any recovery snapshot; resets speed to 1. |
| `countdown` | Countdown reaches zero and capture/preflight succeed | `active` | Snapshots existing content and locked caret (email: value only, `UNKNOWN_CARET = -1`); existing content is allowed and preserved. Locks exact target; arms guards; schedules first op. |
| `countdown` | Capture or preflight rejected: no focused editable field, password, unsupported type/element, nested/rich/multiline `contenteditable`, newline-incompatible plan, or `maxLength` overflow (`unsupported-target`); disabled/read-only (`target-readonly`); non-collapsed or unverifiable selection (`selection-moved`) | `error` | Terminal; zero edits; `reasonCode` is the rejection code (`error` with message `Could not lock the selected field.` for an unexpected capture exception); HUD shows `Error: ...`. |
| `countdown` | User, navigation, or supervisor/owning-tab abort before capture | `aborted` | Terminal; cleanup; not resumable. Tab/window switches and hidden pages do not abort. |
| `countdown` | `TG_TOGGLE_PAUSE` (panel, HUD, or command) before any lock | `paused` | Freezes the remaining countdown in `SessionState.countdownRemainingMs`; no field is captured or locked; guards stay active. |
| `paused` (paused before lock: `countdownRemainingMs` present and no `targetLabel`) | `TG_TOGGLE_PAUSE` (Continue) | `countdown` | Restarts the countdown for the frozen remainder; capture then proceeds normally. |
| `active` | `TG_TOGGLE_PAUSE` or pause command | `paused` | Timed mode freezes remaining delay of the current wait; Instant mode stops at the next batch boundary. Locked field and guards stay active. |
| `paused` (paused after lock) | `TG_TOGGLE_PAUSE` (Continue) | `active` | Timed mode continues the remaining delay without resetting it; Instant mode bumps the generation and restarts `runSession(gen, currentOpIndex)`. Re-verifies lock before continuing; a failed guard aborts via `abortWithRecovery`. |
| `active` | Guard or verification failure | `aborted` | Terminal unless resumed explicitly; includes `reasonCode`. Guard-originated aborts retain a recovery snapshot and emit `resumable: true`; no auto-resume or retry. |
| `active` | `TG_ABORT` or supervisor abort | `aborted` | Terminal; `user`, `external`, or mapped supervisor reason; never resumable. |
| `active` | All ops finished and final verification passes | `completed` | Terminal; whole field equals expected `prefix + typedSegment + suffix` and typed segment equals `plan.text`; for an empty field, field content equals `plan.text` exactly. |
| `active` | Final verification fails | `aborted` | `reasonCode: 'verification-failed'` (or `selection-moved` on caret drift); guard-originated failure uses `abortWithRecovery`, so it can be explicitly continued after re-verification. |
| `paused` | Abort, guard, or supervisor event | `aborted` | Guards remain armed while paused. Guard-originated failures are resumable; user/supervisor/navigation aborts are not. Tab/window switches and hidden pages do not abort. |
| `aborted` with `resumable: true` | Explicit `TG_RESUME` (panel Continue, HUD Continue) and `guardLock()` succeeds | `active` | Restores snapshot refs, fresh scheduler at preserved speed factor (timed) or restarts the Instant loop (instant), generation increment, listeners attached, fresh `TG_STATE(active)`; remaining ops run from `currentOpIndex`. |
| `aborted` with `resumable: true` | Explicit `TG_RESUME` and `guardLock()` fails | `aborted` | Final refusal: snapshot and live plan/target refs cleared, failure `reasonCode`/`message`, `resumable: false`, fresh state emitted; no edits. `Continue` disappears in panel/HUD. |
| `completed` / `aborted` / `error` | New `TG_ARM` with a new `sessionId` | `countdown` | Re-arm is explicit and user-initiated only. A `TG_RESUME` on a non-resumable abort or completed/error session is rejected with `Nothing to continue.` (or `A session is already running.` if running). |

Capture/preflight rejection uses phase `error` with zero edits. Runtime aborts after lock (including user, guard, supervisor, verification, and unexpected runtime failures) use phase `aborted`, with `reasonCode: 'error'` for an unexpected exception. Successful completion uses `completed`.

**Resume snapshot invariants.** `captureResumeSnapshot()` runs only inside `terminate` when `resumable && phase === 'aborted'` (set by `abortWithRecovery`, used by guard/verification failures and lock-off typing). It stores the plan, ops, `planOpCount`, `currentOpIndex`, locked target, adapter, expected `FieldState`, target label, metrics, elapsed time, and speed factor. `terminate` drops live plan/target refs regardless; only the snapshot survives. User abort, external/supervisor abort, navigation abort, capture error, completion, and teardown never retain it. `resumeSession()` is synchronous with respect to guards: it restores refs, runs `guardLock()` (connection, visibility, editability, focus, expected value, expected caret/selection), and either clears the snapshot and continues or clears it permanently and refuses.

**Instant execution invariants.** `isInstantPlan()` reads `plan?.timing?.instant === true`. `runSession` delegates to `runInstantSession(gen, startIndex)`. After lock it awaits one non-timed `yieldToMain()` (replacing the timed 50 ms initial settle), then processes ops in batches that break at `INSTANT_BATCH_MS = 8` ms or `INSTANT_BATCH_MAX_OPS = 400` processed ops. Each op runs `guardOrAbort(gen)` (`guardLock()`) and the shared `executeOp(gen, op)` (adapter edit, immediate read-back verification, metrics; pause ops are no-ops). After each batch it updates the HUD and emits state at most about every 100 ms or on finish, then yields via `yieldToMain()` (`MessageChannel` when available, otherwise `setTimeout(0)`). Generation/phase checks after every yield and op discard stale loops on pause, stop, or abort. Final full guard runs before `completed`.

**Keyboard lock invariants.** `isKeyboardLockEnabled()` reads `plan?.timing?.lockKeyboard === true`; `isKeyboardLockActive()` requires a running phase. The capture listener ignores untrusted events and events originating within the HUD, passes `isExtensionCommandCombo` events (`Alt+Shift+P`/`Alt+Shift+X`) and pure modifier keys, and under active lock calls `preventDefault`/`stopPropagation`/`stopImmediatePropagation` without aborting. When lock is off, trusted non-modifier typing keys during a locked phase call `abortWithRecovery('input-detected', 'Keyboard input detected')`. `SessionState.keyboardLocked` is emitted true only while running with lock enabled.

**Side-panel state guard.** `src/sidepanel/lib/sessionGuard.ts` tracks `{ sessionId, stateSeq, resumable }`. Non-terminal phases are always accepted. Once the panel reaches a terminal phase (`completed`/`aborted`/`error`), it accepts an incoming state only when the sequence is finite and newer than tracked (when provided), and only for (a) an in-flight panel-initiated Continue (`resumeBusy` while aborted) or (b) an aborted state tracked as resumable (HUD-initiated Continue or refusal) for the same session. A refusal with `incoming.phase === 'aborted'` must have `resumable !== true`. States without `stateSeq` fall back to same-session structural checks only for HUD continuation. `nextStateTrack` advances sequence and resumable bookkeeping on every accepted state.

`TG_SET_SPEED` does not change phase. It is accepted during `countdown`, `active`, and `paused`, updates `SessionState.speedFactor`, and scales only delays that have not yet elapsed: the remaining portion of the current unpinned wait and all later unpinned waits. Pinned waits are tracked in real time and never scaled. Pausing the countdown before lock and continuing it from the frozen remainder is part of the contract; paused state carries `countdownRemainingMs` and no `targetLabel` until a field is locked. The side panel, HUD, and keyboard command all present the paused action as **Continue**.

## 7. Timing model summary

- **Plan:** `generatePlan({ text, timing, seed, disabledEventIds, pins })` returns `Plan` with `engineVersion` (`1.3.0`), `algorithmVersion` (`1.3.0`), normalized `text`, `seed`, `timing` (including `lockKeyboard` and optional `instant`), ordered `ops`, `events`, `disabledEventIds`, `pins`, `stats`, and `warnings`.
- **Timing bounds and presets:** target WPM validates 10–10,000; duration 500 ms–3,600,000 ms; countdown 0–15 s; mistake rate 0–10 per 100 chars; rewrite rate 0–20 per 100 words; pause scale 0.25–2. Shared delay bounds include active key delay 1–520 ms and backspace interval 1–150 ms so Warp (1,000 WPM), Lightspeed (6,000 WPM), and custom 10,000 WPM plans are feasible on typical text. Built-in presets in declaration order: Careful 36, Average 62 (equals `DEFAULT_TIMING`), Casual 48, Fast 140, Turbo 350, Warp 1,000, Lightspeed 6,000, Instant, Distracted 42; the panel lists them slowest to fastest (ending with Instant), then Custom. `lockKeyboard` is validated as a boolean and is `true` in every preset and default. `instant` is an optional boolean validated when present; the `instant` preset keeps `mode: "wpm"`, `targetWpm: 10,000`, `targetDurationMs: 500`, `countdownSec: 3`, `lockKeyboard: true`, and `instant: true`; its speed, pause, and pin settings are ignored by pacing.
- **Ops:** `type` (one grapheme), `backspace` (one grapheme), `pause` (timed op with `reason`: `comma`, `sentence`, `paragraph`, `distraction`, or `notice`). Each op has semantic `id`, `delayMs` (wait before the op; pause duration for pause ops), and optional `pinned`.
- **Roles:** type ops carry `role: 'target' | 'typo' | 'retype'`; backspace ops carry `role: 'correction' | 'rewind'`; pause ops carry `reason`; type/pause ops may carry `eventId`.
- **Events:** `HumanEvent { id, kind: 'mistake' | 'rewind', label, enabled, opIds }`. Selection of mistakes and rewinds depends only on text, timing rates, and seed, not on disabled events; disabled events do not emit ops. Structure pause ids are anchored semantically so unrelated toggles do not rename them.
- **Pauses:** structural pauses (`comma`, `sentence`, `paragraph`, `distraction`) are anchored to target positions and emitted before the relevant target atom. `notice` pauses belong to a mistake or rewind event and precede its backspaces; they sample `detectionDelayMs`. Unpinned pause durations are sampled from their reason's range (notice: detection delay) and multiplied by `pauseScale`; pins are applied later by the solver.
- **Type-delay sampling:** `sampleTypeDelayMs(seed, opId, atom, role, timing)` draws a deterministic lognormal factor `clamp(exp(sigma * z), 0.25, 4)` with `sigma = 0.14 + 0.46 * rhythmVariation`, scales by `BASE_TYPE_DELAY_MS` (105 ms), character-class weight, punctuation slowdown (when applicable), role factor, and with probability `0.06 + 0.16 * rhythmVariation` multiplies by a hesitation `1.25 + 0.7 * rng.next()`. Raw delays are deterministic per seed/op.
- **Solver:** `solveTiming` branches to `solveInstant(rawOps)` when `timing.instant === true`: every emitted op (mistakes, backspaces, corrections, rewinds, pauses, and pinned ops) is kept with `delayMs: 0`, pins are ignored, `feasible: true`, and `feasibleMinMs = feasibleMaxMs = 0`. Event selection and op ids/kinds are identical with and without `instant`. Otherwise, `wpm` mode solves unpinned active ops to `targetWpm`'s active typing time using `allocate(entries, budget)`: budget above each entry's lower bound is water-filled in proportion to raw sampled delays, with per-entry caps, so relative variance survives at high speed. `duration` mode scales unpinned ops by one common factor toward `targetDurationMs` within per-category bounds. Pinned delays override solved values, are excluded from the solve, and survive retiming exactly. Infeasible targets return the closest feasible plan with `stats.feasible = false`, `infeasibleReason`, and `feasibleMinMs`/`feasibleMaxMs`. Feasibility range is returned in both modes.
- **Stats:** `activeDelayMs` (type/backspace ops), `pauseDelayMs` (pause ops), `totalDelayMs`; `activeWpm = (chars / 5) / (activeDelayMs / 60000)`; `wallWpm = (chars / 5) / (totalDelayMs / 60000)`; in instant mode both `activeWpm` and `wallWpm` are `0`; `mistakes` and `rewinds` count enabled events only.
- **Runtime scheduling (`src/content/scheduler.ts`, timed modes):**
  - Countdown is outside plan delays.
  - Each op waits `delayMs` before executing.
  - Unpinned waits keep their remaining time in plan time and run at `speedFactor`: real time = plan time / factor. Pinned waits keep remaining real time and ignore the factor.
  - Speed changes consume elapsed time at the old factor, then apply the new factor to the un-elapsed remainder of the current unpinned wait and later waits. Pinned waits are unaffected. Factors are clamped to 0.5–2.0 (default 1).
  - Pause freezes the remaining wait and clears the timer; resume re-arms the remaining time. Abort resolves any pending wait as aborted immediately and makes the scheduler inert.
  - All guards run after the wait, before the edit, and again after the edit.
  - Core `replayPlan` and `validatePlan` prove that applying the ops from empty produces `plan.text` with no underflow.
- **Instant execution (`src/content/controller.ts`, `timing.instant === true`):** does not use the timed scheduler or its per-op waits. After lock it awaits one `yieldToMain()`, then runs every op with zero delay in batches bounded by `INSTANT_BATCH_MS = 8` ms or `INSTANT_BATCH_MAX_OPS = 400` ops, calling `guardLock()` and `executeOp()` per op. Between batches it yields via `MessageChannel` (fallback `setTimeout(0)`), which is not subject to background-tab timer clamping. Batches update the HUD and emit `TG_STATE` at most about every 100 ms or on finish. Pause stops at batch boundaries; timed-only `TG_SET_SPEED` has no pacing effect on an Instant plan because all delays are already zero.

Full rules: [CONTRACTS.md](CONTRACTS.md).

## 8. DOM adapter layer

`src/content/adapters.ts` defines the internal `FieldAdapter` interface (`kind`, generic `label`, `checkEditable()`, `capture()`, `preflight(plan)`, `verify(expected)`, `type(atom, expected)`, `backspace(expected)`). It is not frozen in `CONTRACTS.md`. `checkEditable()` and `verify()` return a guard failure with a reason code; a failed edit returns `verification-failed`.

| Adapter | Targets | Captured state | Verification | Newlines |
| --- | --- | --- | --- | --- |
| `InputLikeAdapter` (`input`, except email) | `input` types `text`, `search`, `url`, `tel` | native `value` + collapsed caret (`selectionStart`/`selectionEnd`) | Full `value` equals the expected state (`prefix + typedSegment + suffix`); selection is collapsed and `selectionStart` equals the expected caret; text mismatch reports `verification-failed`, caret drift `selection-moved`. | `preflight` rejects a plan containing line breaks with `unsupported-target`. |
| `InputLikeAdapter` (`input[type=email]`) | `input[type=email]` | native `value` + `UNKNOWN_CARET = -1` (no selection API in Chromium) | Full `value` equals the expected state; caret is not checked; each native edit must be exactly one atom inserted (`isAtomInsertion`) or one grapheme deleted (`isSingleAtomDeletion`), otherwise `verification-failed`. | `preflight` rejects line breaks with `unsupported-target`. |
| `InputLikeAdapter` (`textarea`) | `textarea` | native `value` + collapsed caret | Same as non-email input, with LF newlines included in the expected value. | Supported (LF); newline typing skips the native command and uses the verified fallback. |
| `ContentEditableAdapter` | Plain inline editing-host `contenteditable` | `textContent` + DOM selection offset relative to the root | `textContent` equals the expected single-line state (`prefix + typedSegment + suffix`) and the DOM selection is inside, collapsed, at the expected offset. | `preflight` rejects line breaks with `unsupported-target`. |

Capture behavior in the adapters:

- `createFieldAdapter` rejects password inputs, unsupported input types, non-editable elements, and nested `contenteditable` regions with `unsupported-target`; disabled or read-only fields with `target-readonly`.
- For normal inputs and textareas, `capture()` requires readable `selectionStart`/`selectionEnd` values and a collapsed selection (`selectionStart === selectionEnd`); a non-collapsed selection rejects with `selection-moved`, and unreadable selection endpoints reject with `unsupported-target`.
- Email inputs skip the selection API entirely: `capture()` returns the full value with `caret: UNKNOWN_CARET (-1)`.
- `ContentEditableAdapter.capture()` requires the selection to be inside the root and collapsed with an offset in `[0, text.length]` (`selection-moved` otherwise). It rejects content with unsupported markup (`br`, blocks, non-inline elements, nested editables) or whose measured editable text differs from `textContent` with `unsupported-target`.
- `preflight()` rejects line breaks in single-line inputs and `contenteditable` (`unsupported-target`) and, for normal inputs and textareas, rejects a final length above `maxLength` using the existing value length plus the net characters added by the plan (`type` lengths minus `backspace` counts), also with `unsupported-target`.
- `capture()` snapshots the existing content and locked caret as `FieldState`. Existing content is allowed and preserved; no non-empty-field rejection exists. The expected state starts from that snapshot and evolves as `prefix + typedSegment + suffix`, where `prefix` and `suffix` are the captured content before and after the locked caret.

How one edit is applied (`type` inserts one atom at the expected caret; `backspace` deletes one preceding typed atom):

1. Confirm the live field still matches the expected state before editing: full value and collapsed selection for normal inputs and textareas, `textContent` and selection for `contenteditable`, full value only for email. Otherwise fail with `verification-failed`.
2. Preferred step: native editing command (`document.execCommand('insertText', false, atom)` or `document.execCommand('delete')`). Email inputs use this native step only, with no fallback. Newline typing in `textarea` skips the native command and goes straight to the verified fallback.
3. Fallback only if the native command left the field unchanged: for normal inputs and textareas, `setRangeText` plus selection update and an `InputEvent` (`insertText` or `deleteContentBackward`); for `contenteditable`, a `Range` insertion or deletion with the selection collapsed appropriately and an `InputEvent`. If the native command changed the field to an unexpected state, fail without a fallback.
4. Read back the complete value or text and selection after every attempt. If it equals the expected state, report success; otherwise fail with `verification-failed`. Email inputs also require the structural single-atom insertion/deletion result above.

Adapters never overwrite a mismatch, never clear existing content, and make at most one native-then-fallback attempt inside a normal op (native-only for email). The controller treats any failure as a hard abort (guard-originated failures via `abortWithRecovery`, so they are resumable only after explicit Continue re-verification). Limits and guarantees: [SAFETY.md](SAFETY.md); target matrix: [COMPATIBILITY.md](COMPATIBILITY.md).

## 9. Build output

`scripts/build.mjs` bundles with esbuild as IIFE browser bundles targeting `chrome116`, without source maps (`--minify` or `TYPEGAIT_MINIFY=1` enables minification), and clears `dist/` first.

| Output | Source / notes |
| --- | --- |
| `dist/background.js` | Bundle of `src/background/main.ts` (classic service worker bundle). |
| `dist/content.js` | Bundle of `src/content/main.ts` (programmatically injected content script). |
| `dist/sidepanel.js` | Bundle of `src/sidepanel/main.tsx` (Preact automatic JSX). |
| `dist/sidepanel.html` | Copied from `src/sidepanel/index.html` (optional side panel surface); references `./sidepanel.css` and `./sidepanel.js`. |
| `dist/sidepanel.css` | Copied from `src/sidepanel/styles.css` when present. |
| `dist/manifest.json` | Copied from `public/manifest.json` after preflight validation (MV3, version, background, side panel path, no `action.default_popup`, icons). |
| `dist/icons/icon16.png`, `icon32.png`, `icon48.png`, `icon128.png` | Copied from `public/icons/` (generated by `scripts/make-icons.mjs`). |

- `dist/` is the load-unpacked directory. `node scripts/build.mjs` produces the artifacts in the table; generated outputs are gitignored.
- `scripts/package.mjs` creates a zip under `release/` from `dist/` (`npm run package` runs build first). The zip contains 11 archive entries (no `popup.html`).
- `npm run verify` runs `typecheck`, unit tests, and `build`. `npm run test:e2e` runs `build` and then Playwright.

Build tooling versions are declared in `package.json` (esbuild, TypeScript, Vitest, Playwright, jsdom, Preact); `package.json` declares `engines.node >= 20` and version `0.3.1`. `scripts/package.mjs` names the archive from the built manifest version (`release/typegait-0.3.1.zip` for this release).

## 10. Extension permissions

Manifest V3 entries as declared in `public/manifest.json` (see [ADR-0004](ADR/0004-extension-permissions-and-privacy.md)):

| Entry | Value / purpose |
| --- | --- |
| `manifest_version` | `3` |
| `name` / `short_name` / `version` | `Typegait` / `Typegait` / `0.3.1` |
| `description` | `Private, local-only typing into one locked field: human-like pacing or Instant copy-paste speed, persistent across tabs.` |
| `minimum_chrome_version` | `116` (Chromium `sidePanel.setPanelBehavior`/per-tab side panel APIs and `storage.session` used by the background worker and side panel) |
| `permissions` | `sidePanel`, `storage`, `scripting` |
| `host_permissions` | `http://*/*`, `https://*/*` - on-demand injection into normal web pages |
| `background.service_worker` | `background.js` (classic IIFE bundle; no `"type": "module"`) |
| `side_panel.default_path` | `sidepanel.html` (side-panel surface opened by the toolbar action) |
| `action` | Toolbar icon and title (`Open Typegait`) only; there is no `default_popup`. The worker calls `sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on load, install, and startup (failures swallowed). |
| `icons` / `action.default_icon` | `icons/icon16.png`, `icon32.png`, `icon48.png`, `icon128.png` |
| `commands` (manifest key, not a permission) | `toggle-pause` (suggested default `Alt+Shift+P`), `abort-session` (suggested default `Alt+Shift+X`) |
| `content_security_policy.extension_pages` | `script-src 'self'; object-src 'self'` |

Not requested or declared: `tabs`, `activeTab`, `<all_urls>`, `webRequest`, `cookies`, `downloads`, clipboard permissions, declarative `content_scripts`, `web_accessible_resources`, `externally_connectable`. No remote code and no network hosts beyond user web pages.

## 11. Storage keys

| Key | Area | Shape | Lifetime | Content |
| --- | --- | --- | --- | --- |
| `typegait.activeSession` (`SESSION_STORAGE_KEY`) | `chrome.storage.session` | JSON string encoding an array of `ActiveSessionRecord` objects, one per live tab, sorted by `tabId`: `[{ "tabId": number, "windowId": number, "sessionId": string }, ...]` (removed when empty). Legacy single-record JSON is accepted on restore. | Written by the background worker whenever the per-tab `Map` changes on `TG_STATE` phases `countdown`, `active`, or `paused`; a tab's record is removed on terminal `TG_STATE` phases (`completed`, `aborted`, `error`), owning-tab close/navigation aborts (which also clear its cached state), and browser restart; restored by the worker after restart. A resumable abort clears the record; a successful Continue emits `active`, re-registering the tab. | IDs only. No text, plan, URL, field value, or page content. |
| `typegait.settings` (`SETTINGS_STORAGE_KEY`) | `chrome.storage.local` | `{ "version": 1, "profileId": string, "timingDraft": object, "seedInput": string, "disabledEventIds": string[], "pins": Record<string, number> }` | Written by the side panel with a 150 ms debounce and a `pagehide` flush; loaded once on mount before any save. Hydration sanitizes every field and falls back to defaults on bad or missing data. Persists across browser restarts. | Panel settings only. No pasted text, page content, field values, URLs, or plans. Pause pin drafts are ephemeral and never stored. |
| `typegait.draftText` (`DRAFT_STORAGE_KEY`) | `chrome.storage.session` | Raw string of the text-box contents | Written by the side panel with a 150 ms debounce and a `pagehide` flush; removed when the draft is empty. Memory-only, cleared when the browser session ends. Hydration restores form state only, never a session. | Pasted draft text only. Never written to `chrome.storage.local`, logs, URLs, or the network. |

All panel storage access goes through `src/sidepanel/lib/persistence.ts`; every call catches failures so persistence can never block the UI or typing, and a missing `chrome.storage` API disables persistence. The background worker keeps live sessions in an in-memory `Map` keyed by tab id, a memory-only `latestStates` cache per tab (used to answer `TG_GET_STATE` and for terminal panel hydration), and memory-only ticker deadlines for content scripts. Plans and typed content live only in memory.

## 12. Browser APIs used

| API / feature | Context | Use |
| --- | --- | --- |
| `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` | Background | Called on load, install, and startup (failures swallowed) so the toolbar action opens the side panel. |
| `chrome.sidePanel.setOptions({ tabId, path, enabled })` | Background | Point each http(s) tab's side panel at `sidepanel.html?tabId=<tabId>` on activation, URL/complete updates, and install/startup. |
| `chrome.commands.onCommand` | Background | Receive `toggle-pause` and `abort-session`; send `TG_TOGGLE_PAUSE` or `TG_ABORT` to the sole live session's tab when exactly one exists, otherwise to the active tab (`{ active: true, lastFocusedWindow: true }`). |
| `chrome.runtime.onMessage` / `sendMessage` | All contexts | Typed messaging and broadcasts. Background consumes `TG_STATE`, answers `TG_GET_STATE`, and broadcasts `TG_EXTERNAL_ABORT`; popup/side panel consume `TG_STATE` and `TG_EXTERNAL_ABORT` and send `TG_GET_STATE` to query state. |
| `chrome.scripting.executeScript` | Extension context holding `scripting` (popup/side panel flow) | Inject the content script on demand after a ping finds no receiver. |
| `chrome.tabs.query` / `sendMessage` / `get` / `onActivated` / `onRemoved` / `onUpdated` | Popup/side panel and background | Resolve the target/active tab; route messages to the owning tab; `get` a tab URL for per-tab panel options; on activation only update panel options; on removal/loading abort that tab's session. |
| `chrome.storage.session` (`get`/`set`/`remove`) | Background and side panel | Background persists and restores the ids-only `typegait.activeSession` records across worker restarts; the side panel keeps `typegait.draftText` there for the browser session only. |
| `chrome.storage.local` (`get`/`set`) | Side panel | Saves panel settings under `typegait.settings` across restarts. |
| `chrome.runtime.onConnect` / `chrome.runtime.connect({ name: 'typegait-ticker' })` | Background and content script | Content scripts arm absolute pace deadlines on the worker (`TICKER_ARM`/`TICKER_CLEAR`) and receive `TICKER_TICK` at the deadline, bypassing hidden-tab timer throttling. Messages carry only numeric timer ids and deadlines. |
| DOM: `document.activeElement`, `ShadowRoot`, `Selection`, `InputEvent`, `KeyboardEvent`, `execCommand`, `setRangeText`, `Range`, event listeners, visibility and layout checks | Content script | HUD, capture, guards, keyboard-lock capture listener, adapter edits, verification. |
| Timers (`setTimeout`/`clearTimeout`) and absolute deadlines (`Date.now()`/`performance.now()`) | Content script scheduler and `WorkerTimers` | Countdown, per-op waits, pause/Continue, speed trim, metrics. Scheduler and countdown deadlines are routed through `WorkerTimers` (background-worker-backed with a local `setTimeout` fallback); `TimingScheduler` accepts an injectable timer source and defaults to native timers. Core never uses timers. Instant mode uses `MessageChannel` yields (fallback `setTimeout(0)`) and `performance.now()`/`Date.now()` batch clocks; timers never pace Instant typing. |

**Keyboard-lock boundary.** Keyboard lock uses a window-level capture `keydown` listener in the content script's isolated world. It can cancel trusted keydown events dispatched to the page before the page's own listeners run, unless another page-world capture listener was registered earlier or browser/OS-level handling consumes the key outside the page. Browser shortcuts (including the extension's own command combos, which intentionally pass), browser chrome focus, OS-level shortcuts, and non-keyboard input (paste, drop, IME, automation) are not intercepted; the existing guards remain responsible for those.

## 13. Test layers

| Layer | Tooling | Coverage |
| --- | --- | --- |
| Core unit/property | Vitest | Normalization, limits, determinism, event toggle stability, pins, solver feasibility/water-filling, high-speed jitter variance retention (1,000–10,000 WPM), Instant mode (kept ops with zero delays, identical event selection, feasibility/zero stats, preset), replay/validation, Unicode/grapheme boundaries, presets, `lockKeyboard` and `instant` validation. 121 tests in 4 files. |
| Adapter/controller | Vitest + jsdom + fake timers | Eligibility matrix and capture/preflight `error` phase; append/backspace/caret and whole-field verification in input/textarea/contenteditable; existing-content preservation; email value-only native edits and structural checks; countdown capture; every guard and abort code; pause/Continue including countdown pause; visibility hidden/visible and window blur not aborting (tab activation and window focus changes not aborting are covered by background tests); keyboard lock interception on/off; resumable guard abort snapshot, Continue success and refusals, non-resumable aborts; state sequence emission; speed trim; cleanup; HUD test ids, progress box attributes, Continue/Resume labels; newline and `maxLength` rejection; Instant controller tests (full plan with mistakes/backspaces/rewinds/pauses, `MessageChannel` yield and `setTimeout(0)` fallback, pause/Continue restart, guard abort/Continue, user abort, `TG_GET_STATE`). 198 tests in 8 files. |
| Popup/side panel | Vitest (36 tests in 5 files) + Playwright E2E | Status copy for paused-before-lock and paused-over-locked-field, progress clamping; `sessionGuard` acceptance/rejection of sequenced post-terminal states; defensive `TG_STATE` parsing (`resumable`, `keyboardLocked`, `stateSeq`); timing draft parsing incl. `instant` retention/clearing; plan summary for Instant (ETA countdown, Instant copy-paste, no active WPM); `readPanelTabId`/`resolveStartTab` per-tab helpers; full UI flow exercised through Playwright: slow-to-fast presets including Lightspeed 6,000 and Instant, 10–10,000 WPM slider/input, timing controls, lock toggle, required test ids, disclosures, plan card/summary inside the dock, timeline toggles/pins, live speed trim, collapsed live dock and restored terminal panel, per-tab panel switching while typing, transport flow, Continue, status rendering, and message payloads. |
| Background | Vitest with mocked Chrome APIs (29 tests) | No `setPanelBehavior` call (manifest popup stays in charge); per-tab `sidePanel.setOptions`; multi-session Map and ids-only JSON array under `typegait.activeSession` (including legacy single-record restore); command routing (sole session tab direct, otherwise active tab); tab activation not aborting; tab removal and loading aborting only the owning session and broadcasting `TG_EXTERNAL_ABORT`; memory-only `TG_GET_STATE` cache; serialized lifecycle; no content storage/network. |
| End-to-end | Playwright + built unpacked extension in Chromium (25 tests in 5 spec files) | Smoke paths (including the toolbar popup: manifest `default_popup`, 380×580 idle box, Instant option/hint/plan chip, live height under 320px, exact completion, restored height); exact typing into a text input clean, with mistakes/rewinds, around existing content at a mid-field caret, at Warp 1,000 WPM, custom 2,000 WPM, Lightspeed 6,000 WPM, and 10,000 WPM ceiling; multiline textarea; plain contenteditable; HUD pause/Continue and Stop; side-panel Pause/Continue active typing; countdown pause/Continue before lock; focus-change abort; switching to another tab (the side-panel tab) while active keeps typing in the original tab to exact completion with other fields untouched; Instant profile (profile select `instant`, `plan-instant`, `instant-hint`, plan summary `Instant copy-paste`, 390 ops with mistakes/rewind/pauses completing under 10 s with exact text and untouched other fields); live speed trim via UI/HUD with reset; capture/preflight rejections in phase `error` (password, number input, non-editable element, newline plan on a single-line input) with zero edits and clean re-arm; keyboard lock on/off; Continue after a focus-change abort completing exactly; Continue refusal when focus was not restored; Continue refusal after value tampering; collapsed live dock and full panel restore. Adapter-level cases (email value-only, textarea/contenteditable existing content, `maxLength`, controlled-input behavior) and remaining background supervisor cases (owning-tab close/navigation abort, ids-only storage array, sole-session command routing) are covered by jsdom/unit/mocked-background suites; browser coverage of the remaining compatibility matrix is pending/manual. |
| Parity vectors | Generated from core (future) | Deterministic input/request -> plan/replay/stats fixtures for any future Rust/WASM or native port. |

Local verification on 2026-12-25 for v0.3.1: `npm run verify` passed (strict typecheck, 384 Vitest tests in 18 files, build); `npm run test:e2e` passed 25 Playwright tests in 5 spec files against the built unpacked extension in Chromium (3.6 minutes); `npm run package` produced `release/typegait-0.3.1.zip` (72.4 KB, 12 archive entries including `popup.html`). Real-site compatibility beyond the fixtures remains best-effort and subject to the manual checks in [COMPATIBILITY.md](COMPATIBILITY.md).
