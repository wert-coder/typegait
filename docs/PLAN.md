# Typegait Product and Build Plan

**Version:** v0.3.1 (engine 1.3.0) with unreleased Phase 1–2 changes on `feat/phase-2-ui-redesign` (side-panel-only surface with a redesigned main screen, in-page field picker, themed views, settings v2, persistence, absolute-deadline pacing, and peak-length preflight)
**Status date:** 2026-12-30
**Scope of this document:** product, engineering, and release plan for the Chromium Manifest V3 extension. It reflects the decisions recorded in the ADRs and the interfaces in [CONTRACTS.md](CONTRACTS.md). Tracked change requests and step-by-step progress live in [REQUESTS.md](REQUESTS.md); observed results live in [DEVLOG.md](DEVLOG.md).

The extension has been verified locally; it has not been published to a browser store. See [Milestones and status](#8-milestones-and-status).

## 1. Vision and invariants

Typegait simulates human-paced typing into one explicitly picked field, or types the full plan at copy-paste speed in **Instant** mode. The user pastes text, chooses a pace (Natural 62 WPM, Fast 140 WPM, Instant, or the 10–10,000 WPM slider), clicks **Pick field & type**, and clicks the target field in the in-page picker. After a short countdown the one locked field receives text with pauses, typos, backspaces, corrections, and phrase rewinds; the finished text is identical to the pasted text.

1. **Exact typed segment and whole-field verification.** When a session completes, the typed segment inserted at the locked caret equals the normalized pasted text exactly, and the whole field equals its captured initial content with that text inserted (`prefix + pasted text + suffix`). If exactness cannot be guaranteed and verified, the session aborts.
2. **One exact locked field.** A session targets exactly one DOM element. The picker validates candidates before anything starts; the controller re-validates the picked field and locks it at countdown end before the first edit. There is no any-field mode or unsafe mode.
3. **Hard abort, no automatic recovery.** Any lock, focus-to-another-element, selection, visibility, input, navigation/owning-tab-close, or verification violation terminates the session immediately. Typegait never auto-resumes into another field and never auto-retries. Switching tabs or windows, window blur, focusing browser UI or the side panel, and page visibility changes are not violations: the session keeps typing in its original locked tab. A safety-guard abort may retain a recovery snapshot for one explicit user **Continue**, which re-verifies the same field and either finishes remaining ops or refuses safely. User Stop, external/supervisor aborts, navigation, capture errors, and completion are not resumable. A new session requires pressing **Pick field & type** again.
4. **Determinism.** The same text, timing configuration, seed, event toggles, and pins produce the same plan. The core has no clock, randomness, DOM, or browser API dependencies. Seed, timeline toggles, and pins remain engine capabilities even though Phase 2 removed them from the UI.
5. **Local and private by construction.** No network access, no page-content storage, no remote code, and no analytics. Panel settings persist in `chrome.storage.local`; pasted draft text is kept only in memory-backed `chrome.storage.session` and removed when cleared.
6. **Human-like pacing, not hard real time; Instant is sliced, not timed.** Timed modes sample per-keystroke delays with human-like spread and hesitations and use absolute deadlines (with a background-worker ticker so hidden tabs stay on pace). Instant runs the same deterministic plan (mistakes, backspaces, corrections, rewinds, pauses) with zero delays in time-sliced `MessageChannel` batches with the same guards and read-back verification.
7. **Honest scope.** The Chromium extension is the only current deliverable. Native desktop and Firefox support are deferred.

## 2. Users and UX flow

**Intended users.** People who need realistic typed input in fields they control or are authorized to automate: developers and QA engineers exercising forms or editors, and users demonstrating typing flows on their own pages. Use is limited to systems where automated input is permitted. Password fields are never eligible.

**End-to-end flow.**

1. The user opens the Typegait side panel from the toolbar action. The header shows the Typegait mark, a status pill (`Ready`), a `Local` chip, and a settings button.
2. On the main screen the user pastes text (up to 50,000 characters), sees word count, estimated time, and character count, and chooses:
   - a pace mode: **Natural** (62 WPM), **Fast** (140 WPM), or **Instant** (copy-paste speed; the slider is hidden); in Natural/Fast a logarithmic slider covers 10–10,000 WPM with a live readout;
   - **Typos**: **Off**, **Few**, or **Lots** (custom detailed rates show `Custom rates in Settings`);
   - settings: theme (System/Light/Dark), countdown seconds, **Block keys while running**, mistake/rewrite rates, pause scale, rhythm variation, punctuation slowdown, distraction and immediate-correction rates, advanced delay ranges, and reset.
3. The user clicks **Pick field & type**. The panel enters **Picking** (`Pick a field on the page`) and sends `TG_PICK` with the validated plan, countdown, session id, and resolved theme. No field is focused, locked, or edited yet.
4. On the page, hovering a candidate highlights it green (valid) or red with a plain reason (invalid). Clicking a valid field re-checks connection, focus, caret capture, and plan preflight, then closes the picker and starts the countdown. Clicking an invalid field is prevented and explains why; the picker stays active with zero edits. **Esc** or the panel's **Cancel** returns to idle. The user may switch tabs or windows: the owning tab keeps its session, and each per-tab panel targets its own tab.
5. The countdown starts only after a valid pick. Pausing during the countdown freezes its remaining time before any field is locked; **Continue** restarts it. At zero the controller confirms the picked field is still connected and focused, captures it, and validates eligibility.
6. If eligible, the field is locked and typing starts at the captured caret. While `countdown`, `active`, or `paused`, the panel shows only the running view: status, time left, progress bar/text, **Pause**/**Continue**, and **Stop**. The in-page HUD shows progress, one detail line, and controls; in terminal phases Pause and Stop are hidden, leaving **Dismiss** (plus **Continue** only for a resumable abort).
7. Controls are available from the panel, the HUD, and keyboard shortcuts **Alt+Shift+P** (pause/continue) and **Alt+Shift+X** (stop). With **Block keys while running** on, physical key presses inside the page are cancelled during running phases; with it off, a physical keystroke during a locked phase aborts with `input-detected`.
8. On success, the panel shows the completed view with typed characters/elapsed time and **Done**; **Done**/Dismiss returns to the main screen. A capture/preflight rejection ends in `error` with zero edits and a plain-language reason. A resumable guard abort ends in `aborted` with **Continue** in the panel and HUD; **Continue** re-checks the same field and either finishes or refuses safely. Everything else is terminal.

## 3. Scope

### 3.1 In scope for Chromium v0.3.1 plus unreleased Phase 1–2

- Chromium Manifest V3 extension for Chrome and Chromium-based Edge.
- Side-panel-only UI built with Preact and TypeScript, bundled to `dist/sidepanel.js` and `sidepanel.html`; the toolbar action opens the side panel through `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`. There is no popup page and no `action.default_popup`.
- Pure deterministic TypeScript planning engine in `src/core` (engine/algorithm `1.3.0`), including the Instant solver branch, seeded determinism, event toggles, and pins.
- Programmatically injected content script with idempotent initialization, an in-page shadow-DOM field picker, an open-shadow-root HUD, countdown capture, exact-field lock, guards, DOM adapters, keyboard lock, resumable guard-abort snapshot, and read-back verification.
- Target adapters: `<input>` types `text`, `search`, `email`, `url`, `tel`; `<textarea>`; plain single-line `contenteditable`.
- Background service worker supervising per-tab sessions (owning-tab close/navigation only), including `picking`, setting per-tab side panel options, driving pace-timer deadlines, handling `TG_PICK_CANCELLED`, routing keyboard commands, persisting ids-only session records, and answering state queries.
- Main-screen modes Natural/Fast/Instant, logarithmic 10–10,000 WPM slider, Typos presets (Off/Few/Lots), Settings with theme/countdown/keyboard lock/detailed rates/advanced ranges/reset, and the **Pick field & type** flow.
- Picking, running, aborted/error, and completed views; light/dark themes applied to the panel, picker, and HUD; body text at least 13px with visible keyboard focus.
- Pause and **Continue** during countdown and active typing across the panel, HUD, and keyboard command; explicit **Continue** after resumable safety-guard aborts; Instant execution; per-tab session persistence.
- Settings v2 persistence (`theme`, `mode`, `timingDraft`) in `chrome.storage.local`, draft text in `chrome.storage.session`, draft hydration once on mount, 150 ms debounce plus `pagehide` flush, sanitizing v1 settings and dropping legacy `seedInput`/`disabledEventIds`/`pins`.
- Build, unit test, E2E test, verification, and packaging scripts declared in `package.json`.
- Documentation: plan, safety, architecture, compatibility, contracts, ADRs, engineering log, requests/progress, and sanitized screenshots.

### 3.2 Deferred or out of scope

| Item | Status | Notes |
| --- | --- | --- |
| Native desktop app (Tauri/Rust) | Deferred | Not part of v0.3.1. No native app exists. |
| Rust/WASM core | Deferred | The core is pure TypeScript. A future port must pass shared parity vectors. See [ADR-0002](ADR/0002-browser-first-typescript-core.md). |
| Firefox extension | Deferred | Not implemented or tested. |
| Canvas-based editors and custom-rendered editors | Out of scope | No DOM field value or selection to verify. |
| Iframe targets (same-origin or cross-origin) | Out of scope | Phase 2 injects into the top frame only. |
| Target fields inside shadow roots | Out of scope | Only Typegait's own picker and HUD use open shadow roots. |
| Multi-field allowlists or queued targets | Deferred | One session locks exactly one field. |
| Rich multiline `contenteditable` | Deferred (Phase 4) | Current adapters reject newlines on `contenteditable`; strict multiline support, newline/caret verification, and named-site checks (starting with Gmail and Slack) are Phase 4 work. |
| Any-field or unsafe mode | Rejected | Contradicts the safety default. See [ADR-0003](ADR/0003-exact-field-lock-safety-default.md). |
| Automatic resume, automatic retarget, automatic retry | Rejected | Resume is only an explicit **Continue** after a resumable safety-guard abort; a new session requires a new explicit pick. |
| Accounts, sync, cloud planning, analytics | Out of scope | Product is fully local and offline. |
| Mobile browsers | Out of scope | Chromium desktop extension only. |
| Browser/OS-level keyboard interception | Out of scope | Keyboard lock works in page content scripts only. |

## 4. Feature specification

### 4.1 Core planning engine (`src/core`)

- Public API in [CONTRACTS.md](CONTRACTS.md): `ENGINE_VERSION`, `ALGORITHM_VERSION`, `MAX_INPUT_CHARS` (50,000), `WPM_MIN` (10), `WPM_MAX` (10,000), `DEFAULT_TIMING`, `PROFILE_PRESETS`, `normalizeInput`, `countTextStats`, `getTimingIssues`, `generatePlan`, `replayPlan`, `validatePlan`.
- Input normalization: CRLF and CR become LF; NUL is rejected; every other character is preserved.
- Grapheme-aware typing and backspacing. Backspace only occurs inside safe ASCII printable runs and never crosses a line break, tab, non-ASCII grapheme, or non-ASCII character.
- Deterministic seeded plan generation for mistakes, rewinds, pauses, and jitter. No `Date`, `Math.random`, timers, DOM, or Chrome APIs.
- Pause kinds `comma`, `sentence`, `paragraph`, `distraction`, and `notice`; stable event ids and semantic anchors.
- Human-like type timing (lognormal spread plus occasional hesitations) and variance-preserving water-filling solver with feasibility reporting.
- Instant solver branch (`timing.instant === true`): `solveInstant` keeps every emitted op (mistakes, backspaces, corrections, rewinds, pauses, pins) with `delayMs: 0`, ignores pins for pacing, and returns `feasible: true` with zero feasibility range and zero reported WPM. Event selection and op ids/kinds match non-instant plans for the same seed and toggles.

### 4.2 UI (side panel)

- **Main screen (`view-main`).**
  - Header (`Header`): Typegait mark/name, `status-pill` (`data-phase="idle"`, label `Ready`), `Local` chip, and `settings-button` (gear).
  - Text box `text-input` with `clear-text-button`; `plan-summary` meta row shows `word-count`, `estimated-time` (`~m:ss`), and character count when text is present.
  - `error-banner` and `warning-list` appear when applicable (for example invalid timing, unsupported text, or a picker closed externally).
  - Pace group: `pace-readout` and `speed-value`, segmented mode radios `mode-natural` (**Natural**, 62 WPM), `mode-fast` (**Fast**, 140 WPM), `mode-instant` (**Instant**); a logarithmic `wpm-slider` spans 10–10,000 WPM (position 0 = 10, position 1000 = 10,000) in Natural/Fast, hidden in Instant where `instant-hint` explains copy-paste speed.
  - Typos group: `typos-off` (**Off**), `typos-few` (**Few**), `typos-lots` (**Lots**), mapping to mistake/rewrite rates (0/0, 2.2/1.2, 4.5/3); if detailed settings match no preset, `typos-custom` shows `Custom rates in Settings`.
  - Primary `pick-button` (**Pick field & type**) and `pick-hint`. Editing mode or WPM keeps `instant` cleared; Instant sets `instant: true` and target WPM 10,000.
- **Settings (`view-settings`).** `settings-back-button`; `reset-settings-button` (**Reset typing defaults**); Appearance theme radios `theme-system`, `theme-light`, `theme-dark`; Typing `countdown-input` (0–15 s) and `lock-keyboard-input` (**Block keys while running**); detailed rates `mistake-rate-input`, `rewrite-rate-input`, `pause-scale-input`, `rhythm-variation-input`, `punctuation-slowdown-input`, `distraction-rate-input`, `immediate-correction-input`; `advanced-section` disclosure with delay range pairs (`key-min/max`, `backspace-min/max`, `detection-min/max`, `comma-min/max`, `sentence-min/max`, `paragraph-min/max`, `distraction-min/max`). Invalid timing blocks picking, lists errors in `error-banner`, and shows inline field errors.
- **Picking (`view-picking`).** `status-pill` (`data-phase="picking"`, `Pick a field`), instruction copy, `Esc` hint, and `cancel-pick-button` (**Cancel** / `Cancelling…`). Picking starts locally before the content script responds; the countdown starts only after a valid pick.
- **Running (`view-running`, phases `countdown`, `active`, `paused`).** Only `status-pill` (`Get ready` / `Typing` / `Paused`), `time-left`, `progress-bar` (`role="progressbar"`), `progress-text`, `pause-button` (**Pause**, labelled **Continue** while paused), and `stop-button` (**Stop**). No inputs or links.
- **Stopped (`view-aborted` / `view-error`).** `status-pill` (`Stopped` / `Error`), plain-language reason in `session-status-text`, `resume-button` (**Continue**) only when `phase === 'aborted'` and `sessionState.resumable === true`, and `back-button` (**Back**) to dismiss.
- **Completed (`view-completed`).** `status-pill` (`Done`), typed-character/elapsed summary in `session-status-text`, and `done-button` (**Done**) to dismiss.
- **Theme and accessibility.** Warm-neutral light and dark palettes use CSS custom properties; the selected `theme` (`system`/`light`/`dark`) resolves to `light` or `dark` and sets `data-theme` on `<html>` and `div.app` (`data-testid="app"`, also carrying `data-phase` and `data-view`). In-page picker and HUD receive the same resolved theme. Body text is at least 13px; interactive controls have visible `:focus-visible` outlines; all controls are keyboard-operable and grouped with labels/fieldsets. No external fonts or images.
- **Persistence and hydration (`src/sidepanel/lib/persistence.ts`).** `typegait.settings` in `chrome.storage.local` is version 2: `{ version: 2, theme, mode, timingDraft }`; v1 payloads migrate (`profileId` fast-family → `fast`, `timingDraft.instant` → `instant`, otherwise `natural`) and legacy `seedInput`, `disabledEventIds`, and `pins` are dropped. `typegait.draftText` in `chrome.storage.session` holds the draft only and is removed when empty. Hydration runs once on mount before saves; saves debounce at 150 ms with a `pagehide` flush; storage failures are swallowed. Hydration restores form state only, never a session.
- **Per-tab targeting and hydration.** A panel opened with `?tabId=<id>` targets that http(s) tab (falling back to the active http(s) tab when absent or invalid). On mount and when visible without its own session, the panel queries content `TG_GET_STATE`; if unreachable, it accepts only the background worker's cached terminal state. Commands target the owning tab; `TG_STATE` is accepted only for the current session id from that tab. After a terminal phase, only strictly newer sequenced states for the same session are accepted for explicit Continue (`resumeBusy` or HUD-initiated continuation of a resumable abort).
- Required test ids are listed in [CONTRACTS.md](CONTRACTS.md). Legacy components (`TransportDock`, `RhythmCard`, `ScriptCard`, `TimelineCard`, and unused helpers) remain on disk unreachable from `App.tsx`; Phase 5 removes dead code.

### 4.3 Safety and execution (`src/content`)

- Programmatic injection with idempotent initialization.
- **In-page field picker (`src/content/picker.ts`).** `TG_PICK` enters phase `picking` and mounts the picker in an open shadow root on `#typegait-picker-host` with `data-testid="field-picker"`, `data-state="ready|valid|invalid"`, and optional `data-theme`. Hovering checks candidates and shows a green highlight/banner (`Click to type here.`) or red highlight/banner and `picker-reason` explaining why an editable candidate is invalid. Non-editable targets show no highlight and explain `That is not a text field. Click a text input, textarea, or editable area.` on click. Clicks on invalid candidates are prevented and leave the picker active. A valid click calls `onPicked`, which re-checks connection/eligibility, focuses the field, runs adapter `capture()` and plan `preflight()`, then stops the picker and begins the countdown. Esc cancels; panel Cancel sends `TG_CANCEL_PICK`; both return to idle and broadcast `TG_PICK_CANCELLED { sessionId }`.
- **Countdown and capture.** After a valid pick, the countdown runs with no field locked and no edits. Pausing during countdown freezes the remaining time in `SessionState.countdownRemainingMs`; Continue restarts it. At zero, `finishCountdown` confirms the pending picked target is still connected and focused, captures it, and runs the full eligibility check. A focus change ends in `error` (`focus-change`) with zero edits; a removed target uses `target-gone`. The legacy `TG_ARM` path captures `document.activeElement` at zero and has no picker.
- **HUD (`src/content/hud.ts`).** Open shadow root on `#typegait-hud-host`; 268px warm-neutral light/dark box (`data-theme`) with `data-phase`, `data-keyboard-lock="on|off"`, and `data-reason-code`. Shows status (`hud-status`), progress (`hud-progress`), one detail line (`hud-detail`), Pause/Continue (`hud-pause`), Continue after resumable abort (`hud-resume`), Stop (`hud-stop`), and Dismiss (`hud-dismiss`). In `completed`/`aborted`/`error`, Pause and Stop are hidden; resumable aborts show Continue + Dismiss, other terminal states show only Dismiss. HUD mousedown handlers prevent focus from leaving the locked field.
- **Instant execution.** `timing.instant === true` runs `runInstantSession`: one non-timed `yieldToMain()` after lock, then batches bounded by `INSTANT_BATCH_MS = 8` ms or `INSTANT_BATCH_MAX_OPS = 400` ops. Every op still runs `guardLock()` and the shared `executeOp()` (edit + immediate read-back + metrics; pause ops make no edit). HUD/state updates occur per batch at most about every 100 ms or on finish. Yields use `MessageChannel` (fallback `setTimeout(0)`), so background-tab timer throttling does not pace typing. Pause stops at the next batch boundary; Continue bumps the generation and restarts `runSession(gen, currentOpIndex)`.
- **State query.** `TG_GET_STATE` responds synchronously with `{ ok: true, state: SessionState | null }`; `state` includes terminal states and is `null` only when idle.
- **Tab/window/visibility persistence.** Tab activation, window focus changes, window blur while `activeElement` stays on the locked target, and page visibility changes never abort. Only closing or navigating the owning tab ends that tab's session (or cancels its picker); other tabs are unaffected.
- **Exact-field lock, guards, aborts, verification.** As specified in [SAFETY.md](SAFETY.md): every edit is read back synchronously and verified against `prefix + typedSegment + suffix` (email: whole value only); runtime violations abort with the matching reason code.
- **Keyboard lock.** While `countdown`/`active`/`paused` with `timing.lockKeyboard === true`, a window capture `keydown` listener passes untrusted events, HUD-originated events, pure modifiers, and the extension combos (`Alt+Shift+P`, `Alt+Shift+X`), and cancels every other trusted keydown without aborting. With lock off, a trusted non-modifier typing key during a locked phase aborts with `input-detected`.
- **Explicit Continue after a resumable guard abort.** Guard-originated aborts (`focus-change`, `selection-moved`, `input-detected`, `verification-failed`, `target-readonly`, `lock-lost`) retain a recovery snapshot and emit `resumable: true`. `TG_RESUME` restores refs, runs `guardLock()` (connected, visible, editable, focused, exact value, exact caret/selection), and on success resumes remaining ops from `currentOpIndex` with a fresh scheduler (timed) or restarted Instant loop; on failure it stays `aborted`, clears the snapshot, emits non-resumable state, and makes no edit. User Stop, external/supervisor/navigation aborts, capture errors, completion, and teardown are never resumable.
- State sequencing: every emitted `SessionState` carries a monotonic per-controller `stateSeq`; the side panel accepts post-terminal states only as described in 4.2.
- `TG_SET_SPEED` remains in the hook/engine for speed-factor rescaling; Phase 2 removed its UI control, so speed trim is not exposed.

### 4.4 Extension shell (`src/background`, manifest)

- The toolbar action opens the Chrome side panel: the worker calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on module load, install, and startup (failures swallowed); there is no manifest popup. Each http(s) tab's panel is pointed at `sidepanel.html?tabId=<id>` via `chrome.sidePanel.setOptions({ tabId, path, enabled: true })` on activation/update and install/startup. A panel without a tab id targets the active `http`/`https` tab.
- Tracks live sessions per tab in memory (Map keyed by tab id) plus a memory-only latest-state cache, persisting only an ids-only JSON array of `{ tabId, windowId, sessionId }` records under `typegait.activeSession` in `chrome.storage.session` (legacy single-record restore accepted). Active phases include `picking`, `countdown`, `active`, and `paused`.
- Answers pace-timer deadlines from content scripts over the `typegait-ticker` port (in-memory only; numeric ids and deadlines only) so hidden tabs stay on speed.
- Does not abort on tab activation, window focus changes, or visibility changes. Aborts only the owning session when its tab is removed or starts loading/navigating, clearing that tab's record, messaging the tab when reachable (cancelling a picker during `picking`), and broadcasting `TG_EXTERNAL_ABORT`.
- Handles `TG_PICK_CANCELLED` from the content script: clears the tab's live record and latest state only when the stored `sessionId` matches, and rewrites/removes the ids-only storage array.
- Routes `toggle-pause` (Alt+Shift+P) and `abort-session` (Alt+Shift+X) commands to the sole live session's tab when exactly one session exists, otherwise to the active tab; answers `TG_GET_STATE` from its memory-only cache.
- Minimal permissions (`sidePanel`, `storage`, `scripting`, `http`/`https` host permissions); no network; no page-content storage. See [ADR-0004](ADR/0004-extension-permissions-and-privacy.md).

## 5. Architecture

Detailed architecture is in [ARCHITECTURE.md](ARCHITECTURE.md). Summary:

```text
Side panel (Preact + core engine)
    | generates Plan, validates preview, hydrates via TG_GET_STATE
    | sends TG_PICK{plan, countdownMs, sessionId, theme} / TG_CANCEL_PICK
    | during a session: TG_TOGGLE_PAUSE / TG_RESUME / TG_ABORT / TG_DISMISS_HUD
    v
Background service worker (per-tab sessions, panel options, commands, ticker)
    | ids-only per-tab records in chrome.storage.session + memory-only latest state cache
    | routes pause/abort to the sole session tab (else active tab); answers TG_GET_STATE
    v
Content script in the page (isolated world)
    | in-page picker, HUD in open shadow root, session controller, keyboard lock,
    | guards, adapters, resume snapshot; timed scheduler or Instant batches
    v
One locked DOM field (input / textarea / plain contenteditable)
    ^
    | TG_STATE (throttled progress, immediate phase changes, stateSeq/resumable/keyboardLocked)
    | TG_PICK_CANCELLED (Esc/abort while picking)
    +--> side panel and extension pages
```

- Planning runs in the side-panel UI via the pure core; the resulting `Plan` travels in `TG_PICK` (or legacy `TG_ARM`).
- The content script is the only context that edits page DOM. It owns the picker, state machine, timers, guards, keyboard-lock listener, adapters, recovery snapshot, HUD, and verification.
- The background worker never touches page DOM. It tracks per-tab sessions, sets per-tab side panel targets, aborts only owning-tab close/navigation, cancels picker records, and routes commands.
- Communication uses typed `chrome.runtime` / `chrome.tabs` messages in `src/shared/messages.ts`.

## 6. Core algorithm and timing solver rules

These rules restate the engine contract in [CONTRACTS.md](CONTRACTS.md).

**Plan model.**

- Ops are `type` (append one grapheme cluster), `backspace` (pop one grapheme cluster), and `pause` (timed op with reason `comma`, `sentence`, `paragraph`, `distraction`, or `notice`).
- Every op has a deterministic semantic `id` and `delayMs` (wait before the op; pause duration for pause ops). `pinned: true` marks a pinned delay; pin and toggle support stays in the core even though the Phase 2 UI no longer exposes them.
- Mistake and rewrite events are selected deterministically from text, timing rates, and seed. Selection is identical regardless of disabled events; disabled events emit no ops. Event ids are stable and structure pauses use semantic anchors.
- `HumanEvent.label` is a short generic description and never contains page data.

**Safe-edit rules.**

- Typing appends one grapheme cluster; backspace deletes one grapheme.
- Typos and rewinds only edit inside safe ASCII printable runs and never cross a line break, tab, non-ASCII grapheme, or non-ASCII character.
- `replayPlan` applies `type` and `backspace` from empty; `validatePlan` rejects empty plans and backspace underflow and proves exact replay against `plan.text`.

**Normalization and limits.**

- CRLF and CR normalize to LF. NUL is rejected. Every other character is preserved.
- `MAX_INPUT_CHARS` is 50,000. `generatePlan` throws a clear `Error` for invalid input or timing.

**Timing and stats.**

- `activeDelayMs` covers typing and backspace ops; `pauseDelayMs` covers pause ops; `totalDelayMs` is their sum.
- `activeWpm = (chars / 5) / (activeDelayMs / 60000)`; `wallWpm = (chars / 5) / (totalDelayMs / 60000)`; in Instant mode both are `0`.
- `stats.mistakes` and `stats.rewinds` count enabled events only.
- `feasibleMinMs`/`feasibleMaxMs` are returned in both modes.

**Sampling and solver rules.**

- Target WPM validates 10–10,000. Built-in presets include `careful`, `distracted`, `casual`, `average` (= `DEFAULT_TIMING`), `fast`, `turbo`, `warp`, `lightspeed`, and `instant`; the Phase 2 main screen exposes Natural (62), Fast (140), and Instant via `applyMode`.
- `sampleTypeDelayMs` samples a deterministic lognormal factor with character-class weight, punctuation slowdown, role factor, and occasional hesitations.
- `wpm` mode solves unpinned active ops by water-filling so active typing time matches the target budget above lower bounds while preserving relative sampled variance. Infeasible targets return the closest feasible plan with `feasible = false`, `infeasibleReason`, and the feasible range.
- `duration` mode scales unpinned ops by one common factor to hit `targetDurationMs` within per-category bounds, reporting the closest feasible plan when impossible.
- Pins override solved delays and are respected exactly by the core/scheduler.
- Instant mode keeps every emitted op with `delayMs: 0` and ignores pins for pacing.
- Runtime scheduling in timed modes uses absolute deadlines; pause/resume and speed-factor changes re-anchor. `TG_SET_SPEED` (hook/engine only, no Phase 2 UI) scales the un-elapsed remainder of the current unpinned wait and later unpinned waits; pinned waits are never scaled.
- Instant execution: `runInstantSession` does one `yieldToMain()` after lock, then batches bounded by 8 ms/400 ops calling `guardLock()` and `executeOp()` per op; HUD/state updates throttle to about 100 ms or finish; yields use `MessageChannel` (fallback `setTimeout(0)`).

## 7. Safety model

Full detail is in [SAFETY.md](SAFETY.md). Summary:

- Exact DOM field lock is mandatory; there is no unsafe or any-field mode.
- A session starts in `picking` with no lock or edits. The picker validates hovered/clicked candidates and explains invalid ones; only a valid pick that passes focus/capture/preflight after re-check starts the countdown. At countdown end the controller confirms the picked field is still connected and focused, captures it, and validates eligibility (supported, editable, visible, non-password, verifiable collapsed caret; existing content allowed). Preflight rejects line breaks outside textarea, `maxLength` overflow, and unverifiable contenteditable markup.
- Capture/preflight rejections end in `error` with zero edits (`unsupported-target`, `target-readonly`, `selection-moved`, `focus-change`, `target-gone`, or `error`). Runtime violations after lock end in `aborted`.
- Before every op the controller re-checks connection, editability, visibility, focus, and exact expected value/caret/selection. Switching tabs/windows, window blur, focusing the side panel, or page visibility changes do not fail these checks while the target stays focused in its document.
- Every edit is applied through an adapter and read back synchronously; mismatch aborts with `verification-failed`. Edits never force or retry.
- Physical or unexpected typing, paste, or drop triggers an abort when keyboard lock is off; focus moving to another element, target removal/hiding, navigation, owning-tab close/navigation, and verification mismatches abort via listeners and/or the background supervisor. Keyboard lock (default on) cancels trusted page keydowns during running phases and remains page-level only.
- Pausing during countdown freezes the remaining countdown; pausing while active freezes the remaining wait (timed) or stops Instant at the next batch boundary. Guards and supervisor aborts stay active while paused.
- Only guard-originated aborts retain a recovery snapshot for explicit **Continue**; all other aborts, errors, and completion are terminal. A new session requires a new explicit pick.
- Abort reason codes live in `src/shared/messages.ts`.

## 8. Milestones and status

Status as of 2026-12-30 for unreleased Phase 1–2 changes. `[x]` means implemented and locally verified as recorded in [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md), within the scope notes below.

- [x] **Planning and design** — product plan, ADRs, frozen engine contracts, and Phase 1–2 design.
- [x] **Phase 1 — side-panel default, persistence, timing, preflight** — toolbar opens the side panel; settings/draft storage; absolute-deadline scheduler; background-worker ticker; peak-length `maxLength` preflight. Merged on `main`.
- [x] **Core engine** — implemented (engine 1.3.0), including fast-target feasibility through 10,000 WPM, Instant zero-delay solving, jitter, variance retention, and presets.
- [x] **Phase 2 — UI redesign, picker, settings v2, themes** — header, main screen (text, counts, Natural/Fast/Instant, slider hidden for Instant, Typos, Pick field & type), picking/running/stopped/completed views, settings v2, light/dark themes, themed in-page picker and HUD, terminal HUD controls, picker protocol and controller/background wiring, and updated docs/media. On branch `feat/phase-2-ui-redesign` pending review.
- [ ] **Phase 3 — modularize session state** — split `content/controller.ts` and `sidepanel/hooks/useSession.ts` into small modules with one owner of session state; no behavior changes.
- [ ] **Phase 4 — multiline contenteditable** — strict line-break and caret verification, named-site testing starting with Gmail and Slack, never send a message on newline, clear rejection for unverifiable sites.
- [ ] **Phase 5 — cleanup and release** — remove dead code and unused presets, shorten README, cut duplicated docs, bump version.
- [x] **Packaging scripts** — `npm run package` builds and zips `dist/` with `sidepanel.html` and the three bundles; version remains `0.3.1` until Phase 5.

| Workstream | Status | Observed exit condition |
| --- | --- | --- |
| Planning and contracts | Complete | Plan, safety, architecture, ADRs, `CONTRACTS.md`, and `REQUESTS.md` cover Phase 1–2. |
| Core engine | Complete | Engine 1.3.0 with core unit tests passing. |
| Content script and safety | Complete for Phase 2 | Picker, HUD, guards, adapters, scheduler, Instant loop, resume/Continue, and picker tests passing. |
| Side-panel UI | Complete for Phase 2 | New views, themes, settings v2, and picker flow tested in Vitest and Playwright E2E. |
| Background | Complete for Phase 2 | Picking phase, `TG_PICK_CANCELLED`, panel behavior, and supervisor tests passing. |
| Docs and media | Complete for Phase 2 | README, docs, and 10 light/dark screenshots current for the redesigned UI; Phase 5 dedupes and bumps version. |
| E2E verification | Complete for Phase 2 fixture scope | Playwright Chromium suite passes against the built unpacked extension. |

## 9. Acceptance criteria

Checked for Phase 2 in the local verification runs; see [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md) for observed results and scope.

**Engine**

- Same input, timing, seed, toggles, and pins produce an identical plan; replay equals `plan.text`; `validatePlan` accepts generated plans and rejects empty/underflow plans.
- Normalization, grapheme handling, safe ASCII-only mistakes/rewinds, human jitter, high-speed variance retention, and water-filling feasibility remain covered by core tests.
- Presets and validation retain 10–10,000 WPM, `lockKeyboard` default on, and optional `instant`; Instant plans keep every emitted op with zero delays and zero reported WPM.

**Side panel**

- The toolbar action opens the side panel; there is no popup page and no `default_popup`. No new permissions.
- Main screen renders the header, settings button, text box, word/character counts, estimate, Natural/Fast/Instant modes, speed readout/slider (hidden for Instant with hint), Typos Off/Few/Lots (with custom hint when matched rates are custom), and the primary **Pick field & type** button.
- Settings contains System/Light/Dark theme, countdown (0–15 s), **Block keys while running**, mistake/rewrite rates, pause scale, rhythm variation, punctuation slowdown, distraction and immediate-correction rates, advanced delay ranges, and reset; invalid timing blocks picking and lists errors.
- **Pick field & type** enters `picking` and sends `TG_PICK` with `{ plan, countdownMs, sessionId, theme }`; **Cancel** sends `TG_CANCEL_PICK` and returns to idle; `TG_PICK_CANCELLED` returns to idle; external abort while picking resets to idle and shows `Picker closed — <reason>.`.
- During countdown/active/paused the running view renders only status, time left, progress, **Pause**/**Continue**, and **Stop**. Aborted/error renders a plain-language reason, **Back**, and **Continue** only for resumable aborts. Completed renders the summary and **Done**.
- All required `data-testid` attributes from [CONTRACTS.md](CONTRACTS.md) are present; `status-pill` carries `data-phase`; `div.app` carries `data-phase`, `data-view`, and `data-theme`.
- Body text is at least 13px on panel and HUD, focus outlines are visible, and all controls are keyboard-accessible; no external fonts or images.
- Settings v2 (`{ version: 2, theme, mode, timingDraft }`) persist in `chrome.storage.local`; v1 migrates and drops legacy fields; draft text persists only in `chrome.storage.session` and is removed when empty; hydration never restores a session.
- Per-tab panel targeting and hydration follow 4.2; post-terminal states are accepted only for explicit Continue with a strictly newer sequence for the same session.

**Content script and safety**

- `TG_PICK` enters `picking` without focus/lock/edit; the picker uses `#typegait-picker-host` with `field-picker` `data-state`, `picker-banner`, `picker-reason`, `picker-highlight`; hover shows green valid or red invalid with reason; invalid clicks are prevented; valid clicks re-check, focus, capture/preflight, then start the countdown.
- Esc, `TG_CANCEL_PICK`, and `TG_ABORT` during picking stop the picker, return to idle, and broadcast `TG_PICK_CANCELLED`; `TG_ARM`/`TG_PICK` report busy while picking or running.
- `finishCountdown` verifies the picked target is connected and focused before locking; focus moved during countdown ends in `error` with zero edits. The legacy `TG_ARM` path still works for tests.
- HUD matches the theme, is at least 13px with visible focus, exposes `hud-status`, `hud-progress`, `hud-detail`, `hud-pause`, `hud-resume`, `hud-stop`, `hud-dismiss`, and hides Pause/Stop in terminal phases, leaving Dismiss (plus Continue when resumable).
- Capture rejection vs runtime abort, exact-field lock, read-back verification, keyboard lock on/off, countdown/active Pause/Continue, Instant execution, `TG_GET_STATE`, resumable guard-abort Continue/refusal, and state sequencing continue to meet the contracts in [CONTRACTS.md](CONTRACTS.md) and [SAFETY.md](SAFETY.md).
- No `data-live` panel collapse, timeline, pins, seed input, or live-speed-trim control is exposed in the Phase 2 UI; legacy components are unreachable until Phase 5 removes them.

**Background and extension shell**

- `setPanelBehavior({ openPanelOnActionClick: true })` is called on load, install, and startup; per-tab panel options point http(s) tabs at `sidepanel.html?tabId=<id>`.
- Active phases include `picking`; `TG_PICK_CANCELLED` clears the matching tab record/latest state; owning-tab removal/loading aborts only that tab and broadcasts `TG_EXTERNAL_ABORT`; command routing and `TG_GET_STATE` continue to work.
- `chrome.storage.session` holds the ids-only `typegait.activeSession` array and draft text; `chrome.storage.local` holds only settings v2; no network or content storage.

**Build and release**

- `npm run verify` passes (typecheck, unit tests, build); `npm run test:e2e` passes against `dist/`; `npm run package` produces `release/typegait-0.3.1.zip` (version bump deferred to Phase 5).
- Build preflight requires `side_panel.default_path: "sidepanel.html"` and rejects `action.default_popup`; no `popup.html` is copied; package expects no popup.

## 10. Performance targets

These are engineering targets, not production benchmarks. Observed runs are in [DEVLOG.md](DEVLOG.md).

| Area | Target | Notes |
| --- | --- | --- |
| Plan preview | 2,000-character text regenerates within 50 ms typical | Debounce allowed for larger inputs. |
| Plan generation | 10,000 characters within 250 ms; 50,000 characters within 1.5 s | Measured by core tests/benchmarks. |
| Replay validation | 50,000-character plan validates within 150 ms | Linear in operation count. |
| Per-operation overhead | Guard + edit + read-back within 2 ms typical for normal fields | Under 10 ms at the 50,000-character limit. |
| Timer accuracy | Wake close to scheduled op time | Absolute deadlines routed through the background-worker ticker while hidden; no hard real-time guarantee. Instant uses 8 ms/400-op batches with `MessageChannel` yields. |
| UI responsiveness | Controls acknowledge input within 100 ms for typical texts | Heavy work deferred/debounced. |
| Session cleanup | HUD, picker, listeners, and session record released immediately on terminal phase | Covered by cleanup tests. |
| Package size | Small single zip; Preact only UI dependency; no source maps | Check `npm run package` output at release; Phase 2 does not claim a new measured zip size. |

## 11. Testing strategy

1. **Core unit/property tests (Vitest).** Normalization, stats, deterministic generation, seed variation, event toggle stability, pins, solver clamping/water-filling and feasibility in both modes, fast targets (350/1,000/2,000/6,000/10,000 WPM), human jitter variance retention, presets including Instant, Instant solving, exact replay, `validatePlan` rejection, grapheme handling, and boundary inputs. Implemented: 121 tests in 4 files.
2. **Adapter/controller tests (Vitest + jsdom, fake timers).** Eligibility, capture/preflight `error`, adapters, existing content, email value-only, countdown and pause/Continue, guards and abort codes, visibility/window-blur non-abort, keyboard lock, resumable abort/Continue, state sequencing, speed trim, cleanup, HUD attributes and terminal controls, newline/`maxLength` rejection, Instant loop/tests, `TG_GET_STATE`, and picker tests (`tests/content/controller.picker.test.ts`).
3. **Side-panel tests.** Vitest unit tests cover status copy, incoming state sequencing, defensive `TG_STATE` parsing, timing draft parsing incl. `instant`, plan summary, persistence v2 migration/sanitization, pace/tempo helpers (`tests/sidepanel/pace.test.ts`), and per-tab helpers. Full UI flows are exercised through Playwright E2E.
4. **Background tests.** Mocked `chrome` APIs cover `setPanelBehavior`, per-tab `sidePanel.setOptions`, multi-session Map and ids-only storage array, `picking` active phase, `TG_PICK_CANCELLED`, command routing, owning-tab removal/loading aborts with `TG_EXTERNAL_ABORT`, memory-only `TG_GET_STATE` cache, serialized lifecycle, and absence of network/content storage.
5. **End-to-end tests (Playwright).** Build `dist/`, launch Chromium with the unpacked extension, and drive a fixture page. Coverage includes the picker (valid hover/click, invalid targets with reasons, Esc/Cancel), side-panel smoke and picker-driven Instant flow, exact typing (clean, mistakes/rewinds, existing content, 1,000/2,000/6,000/10,000 WPM), multiline textarea, plain contenteditable, HUD and panel Pause/Continue, countdown pause, HUD Stop, focus-change abort, keyboard lock on/off, resumable Continue success/refusals, tab switching while active, settings/draft persistence across close/reopen, and theme/screenshots. See [DEVLOG.md](DEVLOG.md) for observed results and [COMPATIBILITY.md](COMPATIBILITY.md) for scope.
6. **Manual hardening.** Try real pages where automation is permitted, verify password rejection, confirm browser chrome and browser/OS shortcuts are out of scope, check native browser side-panel chrome and branded Chrome/Edge, and record known site failures in [COMPATIBILITY.md](COMPATIBILITY.md).
7. **Parity vectors (future-port groundwork).** Deterministic test vectors `{ text, timing, seed, disabledEventIds, pins }` mapped to expected ops, replay, stats, warnings, and errors, stamped with engine/algorithm versions.

## 12. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Page scripts reject, reformat, or mutate edits | Wrong or partial field content | Strict synchronous read-back; abort with `verification-failed`; never force or retry. |
| Framework-controlled fields diverge from DOM | Field and framework state disagree | Dispatch realistic input events; verify DOM after each edit; abort on divergence. |
| `contenteditable` markup varies | Text/caret extraction differs | Phase 2 accepts plain single-line contenteditable only and rejects newlines; Phase 4 adds strict multiline support for named sites. |
| Timer throttling or backgrounding | Paused or bursty typing | Background-worker pace ticker and absolute deadlines for timed modes; `MessageChannel` batches for Instant; tab/window/visibility changes do not abort. |
| Extreme speed targets collapse timing or become infeasible | Robotic pacing or unusable plan | Water-filling solver preserves variance; feasibility range and reason computed in core; plan summary keeps to counts/estimate. |
| Physical keys corrupt a run or abort accidentally | Partial text or interruption | Keyboard lock cancels page keydowns during running phases; explicit stop/emergency shortcuts remain; lock-off aborts; browser/OS limits documented. |
| Continue resumes against a changed field | Wrong caret/value | Snapshot only for guard aborts; explicit action; full `guardLock()` re-verification; mismatch clears snapshot and refuses; `stateSeq` blocks stale states. |
| Picker misidentifies a target or clicks through | Edits or focus in wrong place | Hover/click validation uses the same eligibility/preflight rules; invalid clicks are prevented; valid clicks re-check and capture before countdown; no edits before lock. |
| Countdown boundary ambiguity | Typing into wrong field | Picked target is re-verified connected/focused at countdown end; any change ends in `error` with zero edits. |
| Iframes, shadow DOM fields, canvas editors | User expects support | Explicitly out of scope; documented; rejected targets cause no edits. |
| Large inputs slow planning/verification | UI stalls | Limits, feasibility checks, and performance targets; debounce where needed. |
| MV3 service worker suspension | Missed supervisor events | Content script owns active sessions; top-level listeners; ids-only session records in session storage; panels query content state first. |
| Broad host permissions concern | Install friction | On-demand injection via `scripting`; no network; no page-content storage; documented in ADR-0004. |
| Pasted text leaks | Privacy breach | Text never in `storage.local`; draft only in `storage.session` (removed when cleared); no logging; tests assert storage layout. |
| Hidden-tab timer throttling | Stalled or slow typing | Timed deadlines routed through background-worker ticker; Instant yields with `MessageChannel`; per-tab sessions. |
| Browser-native side panel untested in E2E | Integration gap | Manual checks listed in COMPATIBILITY; E2E drives `sidepanel.html` directly. |
| User attempts password/secure fields | Policy/safety violation | Rejected by adapters and picker; no unsafe mode; disclaimer. |

## 13. Future roadmap

- **Phase 3 (next).** Split `content/controller.ts` and `sidepanel/hooks/useSession.ts` into small modules (state machine, guards, run loop, messaging) with one owner of session state and no behavior changes.
- **Phase 4.** Add multiline `contenteditable` with strict line-break and caret verification; test named sites one at a time starting with Gmail and Slack; never send a message on a newline; reject unverifiable sites with a clear message; keep Google Docs, canvas editors, and iframes out of scope.
- **Phase 5.** Remove dead code/components and unused presets, shorten README, cut duplicated docs, bump version.
- **Later.** Expand browser E2E for remaining compatibility fixtures and real sites, freeze parity vectors, consider Firefox/WebExtension and native options only with separate safety models.

## 14. Open contract follow-ups

The contracts and docs cover existing-content handling, email value-only tracking, capture/preflight rejection in phase `error`, countdown pause/Continue, `TG_DISMISS_HUD`/`TG_GET_STATE`, ids-only session array, sole-session command routing, per-tab `sidePanel.setOptions`, keyboard lock, Instant solving/execution, tab/window/visibility non-abort, `TG_RESUME`, `SessionState.resumable`/`keyboardLocked`/`stateSeq`, and post-terminal Continue sequencing. Phase 2 adds:

- `SessionPhase` includes `'picking'`; `TG_PICK` carries `{ plan, countdownMs, sessionId, theme? }`; `TG_CANCEL_PICK` and `TG_PICK_CANCELLED` are part of the protocol; `picking` is an active supervised phase.
- Picker DOM/state contract (`field-picker` `data-state`, `picker-banner`, `picker-reason`, `picker-highlight`) and hover/click/Esc semantics.
- Settings v2 shape (`theme`, `mode`, `timingDraft`) and v1 migration; removal of seed/pins/timeline/live-speed controls from the UI while the engine keeps seed, pins, and speed factor.
- Side-panel views/test ids and `data-theme`/`data-phase`/`data-view` in [CONTRACTS.md](CONTRACTS.md).

One detail remains descriptive rather than frozen: `AbortMessage.reason`/`TG_EXTERNAL_ABORT.reason` are free-form strings mapped to typed `AbortReasonCode` by `mapAbortMessage`; legacy tab/window/hidden mappings remain for protocol compatibility even though those events no longer abort.
