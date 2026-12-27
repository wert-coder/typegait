# Typegait Product and Build Plan

**Version:** v0.3.1 (implemented and locally verified; includes fast pacing up to 10,000 WPM, human-jitter timing, keyboard-lock mode, explicit Continue after safety-guard aborts, the **Instant** copy-paste-speed mode, per-tab session persistence across tab/window/visibility changes, the compact warm-neutral toolbar popup with live-session collapse and the optional per-tab side panel, and the v0.3.1 version/release/README/documentation refresh)
**Status date:** 2026-12-25
**Scope of this document:** revised product, engineering, and release plan for the Chromium Manifest V3 extension. It reflects the decisions recorded in the ADRs and the frozen interfaces in [CONTRACTS.md](CONTRACTS.md). The tracked change requests and step-by-step progress for every revision live in [REQUESTS.md](REQUESTS.md).

Verification results and their scope are recorded in [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md). The extension has been verified locally; it has not been published to a browser store. See [Milestones and status](#8-milestones-and-status).

## 1. Vision and invariants

Typegait simulates human-paced typing into one explicitly chosen field, or types the full plan at copy-paste speed in **Instant** mode. The user pastes text, picks a pace (from 10 to 10,000 WPM or by total duration, or Instant), arms the session, clicks the target field during an editable countdown, and watches a single locked field receive typed text with pauses, typos, backspaces, corrections, and phrase rewinds. The finished text is identical to the pasted text.

The product is built around seven invariants:

1. **Exact typed segment and whole-field verification.** When a session completes, the typed segment inserted at the locked caret equals the normalized pasted text exactly, character for character, and the whole field equals its captured initial content with that text inserted (`prefix + pasted text + suffix`). For an initially empty field, the field equals the pasted text exactly. If exactness cannot be guaranteed and verified, the session aborts.
2. **One exact locked field.** A session targets exactly one DOM element, captured at the end of the countdown and locked before the first edit. There is no any-field mode and no unsafe mode.
3. **Hard abort, no automatic recovery.** Any lock, focus-to-another-element, selection, target-visibility, input, navigation/owning-tab-close, or verification violation terminates the session immediately. Typegait never auto-resumes into another field and never auto-retries. Switching tabs or windows, window blur, focusing browser UI or the side panel, and page visibility changes are not violations: the session keeps typing in its original locked tab while each tab keeps its own session and side-panel target. A safety-guard abort may retain a recovery snapshot for one explicit user **Continue**; Continue is never automatic, first re-verifies the same locked field (connected, visible, editable, focused, exact expected value, expected caret/selection), and either resumes the remaining operations from `currentOpIndex` or refuses safely and clears the snapshot. User Stop, external/owning-tab-close/navigation aborts, capture errors, and completion are not resumable. A new session requires an explicit re-arm.
4. **Determinism.** The same text, timing configuration, seed, event toggles, and pins produce the same plan. The core has no clock, randomness, DOM, or browser API dependencies.
5. **Local and private by construction.** No network access, no persistent pasted-text storage, no page-content storage, no remote code, and no analytics. Panel settings may persist in `chrome.storage.local`; pasted draft text is kept only in memory-backed `chrome.storage.session` and removed when cleared.
6. **Human-like pacing, not hard real time; Instant is sliced, not timed.** In timed modes, per-keystroke delays are sampled with human-like random spread and occasional hesitations, even at high speeds, and executed by a browser-timer scheduler plus synchronous per-edit checks. The target is plausible uneven human pacing with bounded overhead, not real-time scheduling guarantees. In Instant mode the same deterministic plan (mistakes, backspaces, corrections, rewinds, pauses) runs with every delay treated as zero in short time-sliced batches that yield via `MessageChannel` (fallback `setTimeout(0)`), with the same guard and read-back verification on every op.
7. **Honest scope.** The Chromium extension is the only current deliverable. Native desktop and Firefox support are deferred, and no doc claims otherwise.

## 2. Users and UX flow

**Intended users.** People who need realistic typed input in fields they control or are authorized to automate: developers and QA engineers exercising form or editor behavior, and users demonstrating typing flows on their own pages. Use is limited to systems where automated input is permitted. Password and secure credential fields are never eligible.

**End-to-end flow.**

1. The user pins Typegait and clicks its toolbar icon. The compact warm-neutral toolbar popup opens with a 380px-wide **paste → pace → Start** layout (the same UI is available as an optional per-tab side panel).
2. The user pastes text into the Text card and picks a pace in the Pace card: a preset (`careful`, `distracted`, `casual`, `average`, `fast`, `turbo`, `warp`, `lightspeed`, or `instant` — listed slowest to fastest), a target speed anywhere from 10 to 10,000 WPM with a logarithmic slider or numeric field, or a total duration. **Block keys while running** is on by default. Seed, randomness/pause knobs, advanced timing, and the timeline live in compact disclosures.
3. The plan readout sits in the transport dock and shows ETA including countdown, active WPM (or **Instant copy-paste** for Instant plans), mistakes/rewinds, character/word/step counts, feasibility warnings, and warnings. Instant plans carry an `instant-hint` explaining that speed, pauses, and pins are ignored while every step still runs and verifies. Infeasible targets are surfaced before starting, with the feasible range.
4. The user clicks **Start**. The content script is injected into the target tab if it is not already present, and the session enters the countdown phase. While a session is live (countdown, active typing, or paused), the UI collapses to only its small progress/transport dock (top bar, workspace, and plan readout hidden); the toolbar popup shrinks to that dock (under 320px), the optional side panel hides its editor and keeps the same dock at the top, and the in-page HUD shows a small warm-neutral progress box in the corner. The user may switch tabs, windows, or pages: the original tab keeps typing, and each tab's optional side panel targets and rehydrates its own tab; reopening the popup hydrates from `TG_GET_STATE`.
5. During the countdown, the user clicks the target field. The countdown is the window in which focus may still move freely. Pausing during the countdown freezes its remaining time before any field is locked; **Continue** restarts the countdown from the frozen remainder.
6. When the countdown reaches zero, the focused element is captured and validated. If it is eligible (existing content is allowed when the caret is collapsed), it is locked and typing starts at the captured caret. If not, the session ends in phase `error` with the rejection's reason code and no edits.
7. While typing, the user can pause/continue, adjust live speed trim (0.5x–2.0x; timed modes only), or stop using the popup/side-panel progress box, the in-page HUD, or the keyboard commands Alt+Shift+P (pause/continue) and Alt+Shift+X (abort). Paused controls read **Continue** on the panel, HUD, and command description. With **Block keys while running** enabled, physical key presses inside the page are cancelled before reaching the page or locked field during running phases (countdown, active, paused), keeping stray keys from aborting or corrupting the run; extension shortcuts and HUD buttons still work. With it unchecked, the older behavior returns: a physical keystroke while active/paused aborts with `input-detected`.
8. On success, the typed segment equals the pasted text and the whole field equals its captured initial content with that text inserted at the locked caret (an empty field contains the pasted text exactly); the full editor returns. On a safety-guard abort after lock (focus moved, caret drifted, value changed, typing detected when lock is off, verification mismatch, and similar), the full panel returns and both it and the HUD offer **Continue**; partial text already applied stays in the field. **Continue** re-checks the same locked field and finishes the remaining operations, or refuses safely with the reason and no edits. User Stop, emergency shortcut, owning-tab close/navigation, and capture errors are terminal; fix or clear the field and start a new session. Switching tabs, windows, or pages is not an abort.

## 3. Scope

### 3.1 In scope for Chromium v0.3.1

- Chromium Manifest V3 extension for Chrome and Chromium-based Edge.
- Toolbar popup and optional side-panel UI built with Preact and TypeScript, bundled to `dist/sidepanel.js` (`popup.html` is the manifest `action.default_popup`; `sidepanel.html` is the optional per-tab surface).
- Pure deterministic TypeScript planning engine in `src/core` (engine/algorithm `1.3.0`), including the Instant solver branch.
- Programmatically injected content script with idempotent initialization, an in-page HUD in an open shadow root, countdown capture, exact-field lock, guards, DOM adapters, keyboard-lock input interception, resumable guard-abort snapshot, and read-back verification.
- Target adapters: `<input>` types `text`, `search`, `email`, `url`, `tel`; `<textarea>`; plain single-line `contenteditable`.
- Background service worker supervising per-tab sessions (owning-tab close/navigation only), leaving the action click to the manifest-declared popup (never calling `setPanelBehavior`), setting per-tab optional side panel options, persisting ids-only session records, routing keyboard commands, and answering state queries.
- Timing Studio, profiles (Careful 36, Distracted 42, Casual 48, Average 62, Fast 140, Turbo 350, Warp 1,000, Lightspeed 6,000 WPM, and Instant copy-paste speed; custom targets up to the 10,000 WPM ceiling), human-like random jitter with occasional hesitations, variance-preserving water-filling solver, Instant solver mode, deterministic seed, timeline event toggles, per-pause pins with reset, and live speed trim.
- Pause and **Continue** during both the countdown (before lock) and active typing (over the locked field), consistent across the popup/side panel, HUD, and keyboard command.
- Explicit **Continue** after safety-guard aborts, with `TG_RESUME`, re-verification of the exact locked field, safe refusal, and state sequencing (`stateSeq`, `resumable`).
- **Instant** execution: every op (mistakes, backspaces, corrections, rewinds, pauses) runs with zero delay in time-sliced batches bounded by 8 ms/400 ops, yielding via `MessageChannel` (fallback `setTimeout(0)`), with per-op guards and read-back verification.
- Keyboard-lock mode (`lockKeyboard` timing option, default on, visible toggle) plus lock-off abort-on-typing behavior.
- Compact warm-neutral toolbar popup (380px wide, 580px idle, shrinking to the live dock in live phases) and optional side panel, matching HUD, disclosure-based secondary controls, plan readout inside the transport dock, and live-session collapse (small progress/transport box only).
- Per-tab session persistence across tab switches, window switches, and page visibility changes, with per-tab side panel targets and hydration from the content script/background cache.
- Build, unit test, E2E test, verification, and packaging scripts declared in `package.json`.
- Documentation: plan, safety, architecture, compatibility, contracts, ADRs, engineering log, requests/progress, and sanitized screenshots.

### 3.2 Deferred or out of scope

| Item | Status | Notes |
| --- | --- | --- |
| Native desktop app (Tauri/Rust) | Deferred | Not part of v0.3.1. No native app exists. |
| Rust/WASM core | Deferred | The v0.3.1 core is pure TypeScript. Any future port must pass shared parity vectors. See [ADR-0002](ADR/0002-browser-first-typescript-core.md). |
| Firefox extension | Deferred | Not implemented or tested. A future port would need WebExtension API adjustments (for example `sidebarAction`). |
| Canvas-based editors and custom-rendered editors | Out of scope | Not DOM-editable fields; unsupported. |
| Iframe targets (same-origin or cross-origin) | Deferred | v0.3.1 injects into the top frame only. |
| Target fields inside shadow roots | Deferred | Only Typegait's own HUD uses an open shadow root in v0.3.1. |
| Multi-field allowlists or queued targets | Deferred | One session locks exactly one field. |
| Rich multiline `contenteditable` | Deferred | v0.3.1 rejects newlines on `contenteditable`. |
| Any-field or unsafe mode | Rejected, not deferred | Contradicts the safety default. See [ADR-0003](ADR/0003-exact-field-lock-safety-default.md). |
| Automatic resume, automatic retarget, automatic retry | Rejected | Resume is only an explicit **Continue** after a resumable safety-guard abort, re-verifying the same locked field; a new session always requires explicit re-arm. |
| Accounts, sync, cloud planning, analytics | Out of scope | Product is fully local and offline. |
| Mobile browsers | Out of scope | Chromium desktop extension only. |
| Browser/OS-level keyboard interception | Out of scope | Keyboard lock works in page content scripts only; browser/OS shortcuts and keys while browser chrome has focus are not intercepted. |

## 4. Feature specification

### 4.1 Core planning engine (`src/core`)

- Public API frozen in [CONTRACTS.md](CONTRACTS.md): `ENGINE_VERSION`, `ALGORITHM_VERSION`, `MAX_INPUT_CHARS` (50,000), `WPM_MIN` (10), `WPM_MAX` (10,000), `DEFAULT_TIMING`, `PROFILE_PRESETS`, `normalizeInput`, `countTextStats`, `getTimingIssues`, `generatePlan`, `replayPlan`, `validatePlan`.
- Input normalization: CRLF and CR become LF; NUL is rejected; every other character is preserved (including tabs, non-ASCII, combining marks, emoji, and whitespace-only text).
- Grapheme-aware typing and backspacing. Backspace only occurs inside safe ASCII printable runs and never crosses a line break, tab, non-ASCII grapheme, or non-ASCII character.
- Deterministic seeded plan generation for mistakes, rewinds, pauses, and jitter. No `Date`, `Math.random`, timers, DOM, or Chrome APIs.
- Pause kinds: `comma`, `sentence`, `paragraph`, `distraction`, and `notice`. Structural pauses are anchored to target positions; a `notice` pause marks the start of a mistake correction or phrase rewind and samples `detectionDelayMs` (times `pauseScale`).
- Stable event ids and semantic pause anchors so toggling unrelated events does not rename pause ids or reshuffle which mistakes/rewinds are selected.
- Human-like type timing: per-op delays are sampled from a skewed lognormal distribution whose spread grows with `rhythmVariation`, with a baseline randomness even at low variation and occasional micro-hesitations (`1.25–1.95×`) so consecutive keystrokes are visibly uneven rather than metronomic.
- Variance-preserving timing solver: unpinned active delays are allocated using water-filling proportional to each sampled raw delay above its lower bound, respecting per-entry caps. Pinned delays are excluded from the solve and kept exact. At high WPM targets the sampled relative shape survives instead of every delay being clamped to the 1 ms floor; infeasible targets still return the closest feasible plan with `feasible = false`, `infeasibleReason`, and `feasibleMinMs`/`feasibleMaxMs`.
- Instant solver branch (`timing.instant === true`): `solveTiming` calls `solveInstant(rawOps)`, which keeps every emitted op (mistakes, backspaces, corrections, rewinds, pauses, and pinned ops) with `delayMs: 0`, ignores pins for pacing, returns `feasible: true` and `feasibleMinMs = feasibleMaxMs = 0`. Event selection and op ids/kinds are identical with and without Instant. `generatePlan` reports `activeWpm = wallWpm = 0` for Instant plans.

### 4.2 Timing Studio (toolbar popup and optional side panel)

- **Profiles (slowest to fastest in the UI):** `careful` (36 WPM), `distracted` (42), `casual` (48), `average` (62), `fast` (140), `turbo` (350), `warp` (1,000), `lightspeed` (6,000), `instant` (**Instant · copy-paste speed**), plus `custom` (declared last). `DEFAULT_TIMING` equals `average`. The `instant` preset keeps `mode: "wpm"`, `targetWpm: 10,000`, `targetDurationMs: 500`, `countdownSec: 3`, `lockKeyboard: true`, and `instant: true`; editing WPM/duration targets or mode clears `instant` and switches the select to `custom`, while editing randomness/pause knobs keeps Instant.
- **Speed mode (`wpm`):** editable target WPM from 10 to 10,000 with a logarithmic slider and numeric field; active typing time is solved to hit it within bounds (active key-delay minimum 1 ms, backspace interval minimum 1 ms). Warp, Lightspeed, and 10,000 WPM targets are feasible for minute-scale text on typical inputs; the plan card reports the feasible range for the current text.
- **Duration mode (`duration`):** editable total duration in `mm:ss`; unpinned operations are scaled by one common factor, and the feasible minimum/maximum range is shown.
- **Keyboard lock toggle:** visible checkbox **Block keys while running** (`lock-keyboard-input`), bound to `timing.lockKeyboard`, default on for every preset and `DEFAULT_TIMING`; editing timing switches the preset to Custom. Hint copy explains keys are blocked while running and Alt+Shift+X stops (or that typing after countdown stops the session when off). When Instant is active, `instant-hint` explains Instant ignores speed, pauses, and pins while every step still runs and verifies.
- **Editable fundamentals (in `Randomness & pauses` disclosure):** countdown seconds (0–15), mistake rate per 100 input characters, rewind rate per 100 input words, pause scale (0.25–2).
- **Advanced numeric fields and ranges (in `Advanced timing` disclosure):** active key-delay bounds, backspace interval, detection delay, comma/sentence/paragraph/distraction pauses, distraction rate, rhythm variation, punctuation slowdown, immediate-correction ratio.
- **Seed (in `Seed` disclosure):** editable deterministic numeric seed with reroll.
- **Timeline (in `Timeline` disclosure):** per-event toggles, per-pause pin overrides with individual reset, live preview of event counts and warnings.
- **Live speed trim:** 0.5x–2.0x while countdown, active, or paused; scales delays that have not yet elapsed (the un-elapsed remainder of the current unpinned wait and later unpinned waits); pinned waits are never scaled.
- **Preview and errors:** compact plan card rendered inside the transport dock (`.dock__plan`), showing ETA including countdown, active WPM (or `plan-instant` chip **Instant copy-paste** instead of WPM), mistakes/rewinds, character/word/step counts, and feasibility, plus inline warnings and a visible error banner for invalid text or timing.
- **Compact warm-neutral visual design:** light palette (`#f4efe7` page, `#fffdf9` surface, `#2b2622` ink, single terracotta accent `#bc4f2b`, green `#3f6f54`, amber `#c1872a`, danger `#b5453a`), no external fonts or images. The toolbar action opens `popup.html` (`action.default_popup`; `html[data-surface="popup"]`): a 380px-wide card with the same layouts; while idle it is 580px tall with the workspace scrolling, and in live phases it shrinks to the dock. The same UI remains available as an optional per-tab side panel. Shortened layout: slim topbar with logo, Typegait, and a `Local only` chip; primary cards Text → Pace → Timeline → dock (with the plan readout inside it); secondary controls tucked into disclosures while every required test id stays reachable.
- **Transport dock:** compact status pill, target/lock chips (`keys blocked` when locked), countdown or progress bar, live speed trim while live, status message, and buttons **Start**, **Pause**/**Continue**, **Stop**. The pause control is enabled during countdown, active, and paused and reads **Continue** whenever paused. After a resumable safety-guard abort the dock shows **Continue** (`resume-button`) next to Start.
- **Live-session minimal mode:** while the phase is `countdown`, `active`, or `paused`, the root gets `data-live="true"`: the top bar, workspace (text, settings, timeline), and dock plan readout are hidden and only the small progress/transport box is shown. Terminal phases restore the full panel. In the toolbar popup, `height: auto` in live mode lets the popup shrink to the dock (under 320px); in the side panel the editor hides and the dock sits at the top while Chrome's panel frame stays full height.
- **Per-tab panel targeting and hydration:** a panel opened with `?tabId=<id>` targets that http(s) tab (falling back to the active http(s) tab when absent or invalid). On mount and when it becomes visible without its own session, the panel queries content `TG_GET_STATE`; if the content script is unreachable, it accepts only the background worker's cached terminal state. Commands target the owning tab, and `TG_STATE` is accepted only for the current session id from that tab.
- Required test ids are listed in [CONTRACTS.md](CONTRACTS.md).

### 4.3 Safety and execution (`src/content`)

- Programmatic injection with idempotent initialization.
- HUD rendered in an open shadow root on host `#typegait-hud-host`: a 252px warm-neutral progress box with status (`hud-status`), thin progress bar (`hud-progress`), one short detail line (`hud-detail`), Pause/Continue (`hud-pause`), Continue after resumable abort (`hud-resume`), Stop (`hud-stop`), and post-session Dismiss (`hud-dismiss`). Panel attributes `data-phase`, `data-keyboard-lock="on|off"`, and `data-reason-code`; the status gains a ` · keys locked` suffix while lock is active. Paused HUD controls read **Continue**.
- Editable countdown, followed by atomic target capture and eligibility validation. Capture/preflight rejection ends in phase `error` with zero edits; existing content is allowed and preserved.
- Countdown pause freezes the remaining countdown before any lock and reports it in `SessionState.countdownRemainingMs`; Continue restarts the countdown from that remainder. Active pause in timed mode freezes the remaining wait over the locked field and Continue resumes it with guards still armed; in Instant mode Pause stops the loop at the next batch boundary and Continue bumps the generation and restarts the Instant loop from `currentOpIndex`.
- **Instant execution:** when the armed plan has `timing.instant === true`, the controller runs `runInstantSession`: one non-timed `yieldToMain()` after lock, then batches bounded by `INSTANT_BATCH_MS = 8` ms or `INSTANT_BATCH_MAX_OPS = 400` ops. Every op still runs `guardLock()` and the shared `executeOp()` (edit + immediate read-back + metrics; pause ops make no edit), and after each batch updates the HUD / emits state at most about every 100 ms or on finish. Yields use `MessageChannel` (fallback `setTimeout(0)`) so background-tab timer throttling does not pace typing.
- **State query:** content `TG_GET_STATE` returns `{ ok: true, state }` with the authoritative retained state (including terminal states; `null` only when `idle`). The background worker answers with `{ ok: true, session, state }` from its memory-only ids/state caches.
- **Tab/window/visibility persistence:** tab activation, window focus changes, window blur while `activeElement` stays on the locked target, and page visibility changes never abort. Only closing or navigating the owning tab ends that tab's session, and other tabs' sessions are unaffected.
- Exact-field lock, guard checks, abort handling, and strict whole-field read-back verification (`prefix + typedSegment + suffix`; email: whole value only).
- **Keyboard lock:** while a running phase (countdown, active, paused) uses a plan with `timing.lockKeyboard === true`, a window capture `keydown` listener cancels trusted physical keys (`preventDefault`, stop propagation, immediate propagation) so they never reach the page or locked field, without aborting the session. Untrusted/synthetic events, pure modifier keys, HUD-originated events, and the extension command combos Alt+Shift+P / Alt+Shift+X pass through so explicit controls still work. When `lockKeyboard` is false, trusted non-modifier typing keys during a locked phase trigger `abortWithRecovery('input-detected', 'Keyboard input detected')` as before.
- **Explicit Continue after a resumable guard abort:** guard-originated aborts (`focus-change`, `selection-moved`, `input-detected`, `verification-failed`, `target-readonly`, `lock-lost`) retain a recovery snapshot (plan, ops, cursor, locked target, adapter, expected state, metrics, elapsed time, speed factor). `SessionState.resumable` is true only for these aborts. `TG_RESUME` (from the panel's `resume-button` or the HUD's `hud-resume`, never automatic) restores the refs and runs `guardLock()` to re-verify connection, visibility, editability, focus, exact expected value, and expected caret/selection. On success it builds a fresh `TimingScheduler` at the preserved speed factor (timed mode) or restarts `runSession(gen, currentOpIndex)` through the Instant loop, bumps the generation, reattaches safety listeners, sets phase `active`, emits state, and runs the remaining ops from `currentOpIndex`. On failure it clears the recovery snapshot and live plan/target refs, keeps phase `aborted`, sets `reasonCode`/`message`, emits state, and returns an error result; no edit occurs.
- State sequencing: every emitted `SessionState` carries a monotonic per-controller `stateSeq`; `resumable` and `keyboardLocked` are emitted, and the side panel accepts strictly newer sequenced states for HUD-initiated Continue/refusal after a resumable abort while rejecting stale/equal-seq or foreign-session states.
- Live speed changes scale delays that have not yet elapsed (un-elapsed remainder of the current unpinned wait and later waits) and never pinned waits. Instant plans ignore speed for pacing because every delay is already zero.
- Full design in [SAFETY.md](SAFETY.md).

### 4.4 Extension shell (`src/background`, manifest)

- Clicking the toolbar action opens the Chrome side panel: the worker calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on load, install, and startup (failures swallowed), and there is no manifest popup. It points each http(s) tab's panel at `sidepanel.html?tabId=<id>` via `chrome.sidePanel.setOptions({ tabId, path, enabled: true })` on activation/update and install/startup (failures swallowed). A panel without a tab id targets the active `http`/`https` tab.
- Tracks live sessions per tab in memory (Map keyed by tab id) plus a memory-only latest-state cache, persisting only an ids-only JSON array of `{ tabId, windowId, sessionId }` records under `typegait.activeSession` in `chrome.storage.session` (legacy single-record restore accepted). It also answers pace-timer deadlines from content scripts over the `typegait-ticker` port (in-memory only; numeric ids and deadlines only) so hidden tabs stay on speed.
- Does not abort on tab activation, window focus changes, or visibility changes. Aborts only the owning session when its tab is removed or starts loading/navigating, clearing that tab's record, messaging the tab when reachable, and broadcasting `TG_EXTERNAL_ABORT`; other tabs are unaffected.
- Routes `toggle-pause` (Alt+Shift+P) and `abort-session` (Alt+Shift+X) commands to the sole live session's tab when exactly one session exists, otherwise to the active tab; answers `TG_GET_STATE` from its memory-only cache.
- Minimal permissions; no network; no page-content storage. Manifest description presents private, local-only typing into one locked field with human-like pacing or Instant copy-paste speed, persistent across tabs. See [ADR-0004](ADR/0004-extension-permissions-and-privacy.md).

## 5. Architecture

Detailed architecture is in [ARCHITECTURE.md](ARCHITECTURE.md). Summary:

```text
Popup or side panel (Preact + core engine)
    | generates Plan, validates preview, hydrates via TG_GET_STATE, sends TG_ARM / TG_TOGGLE_PAUSE /
    | TG_RESUME / TG_SET_SPEED / TG_ABORT to the owning tab
    v
Background service worker (per-tab sessions, action, panel options, commands)
    | ids-only per-tab records in chrome.storage.session + memory-only latest state cache
    | routes pause/abort to the sole session tab (else active tab); answers TG_GET_STATE
    v
Content script in the page (isolated world)
    | HUD in open shadow root, session controller, keyboard lock, guards, adapters, resume snapshot;
    | timed scheduler or Instant time-sliced batches yielded via MessageChannel
    v
One locked DOM field (input / textarea / plain contenteditable)
    ^
    | TG_STATE (throttled progress, immediate phase changes, stateSeq/resumable/keyboardLocked) and abort status
    +--> side panel and extension pages
```

- Planning runs in the popup/side-panel UI via the pure core; the resulting `Plan` travels in `TG_ARM`.
- The content script is the only context that edits page DOM. It owns the state machine, timers, guards, keyboard-lock listener, adapters, recovery snapshot, and verification.
- The background service worker never touches page DOM. It tracks per-tab sessions, sets per-tab side panel targets, aborts only owning-tab close/navigation, and routes commands.
- Communication uses typed `chrome.runtime` / `chrome.tabs` messages defined in `src/shared/messages.ts`.

## 6. Core algorithm and timing solver rules

These rules restate the frozen engine contract in [CONTRACTS.md](CONTRACTS.md).

**Plan model.**

- A plan is a sequential list of operations: `type` (append one grapheme cluster), `backspace` (pop one grapheme cluster), and `pause` (timed op with reason `comma`, `sentence`, `paragraph`, `distraction`, or `notice`).
- Every op has a deterministic semantic `id` and `delayMs`, the wait before the op executes. For `pause` ops, `delayMs` is the pause duration.
- `pinned: true` marks a user-pinned delay. Pinned ops keep their exact delay through solving, retiming, and live speed trim and are excluded from the corresponding solve.
- Mistake and rewrite events are selected deterministically from text, timing rates, and seed. Selection must be identical regardless of which events are disabled; disabled events simply do not emit ops. Event ids are stable.
- Structure pauses use semantic anchors so unrelated toggles do not rename their ids.
- `HumanEvent.label` is a short description for the timeline and never contains page data.

**Safe-edit rules.**

- Typing appends one grapheme cluster; backspace deletes one grapheme.
- Typos and rewinds only edit inside safe ASCII printable runs. Backspace never crosses a line break, tab, non-ASCII grapheme, or non-ASCII character; protected graphemes are never deleted by the engine.
- `replayPlan` applies `type` and `backspace` from an empty string; `validatePlan` rejects empty plans and backspace underflow, and proves exact replay against `plan.text`.

**Normalization and limits.**

- CRLF and CR normalize to LF. NUL is rejected. Every other character is preserved.
- `MAX_INPUT_CHARS` is 50,000. `generatePlan` throws a clear `Error` for invalid input or timing.

**Timing and stats.**

- `activeDelayMs` covers typing and backspace ops; `pauseDelayMs` covers pause ops; `totalDelayMs` is their sum.
- `activeWpm = (chars / 5) / (activeDelayMs / 60000)`; `wallWpm = (chars / 5) / (totalDelayMs / 60000)`; in Instant mode both are `0`.
- `stats.mistakes` and `stats.rewinds` count enabled events only.
- Feasibility range (`feasibleMinMs`, `feasibleMaxMs`) is returned in both modes.

**Sampling and solver rules.**

- Target WPM validates 10–10,000 (`WPM_MIN`/`WPM_MAX`). Built-in presets declare `careful`, `average` (= `DEFAULT_TIMING`), `casual`, `fast`, `turbo`, `warp`, `lightspeed`, `instant`, `distracted`; the panel lists them slowest to fastest (Instant last before Custom). `instant` is an optional boolean validated when present.
- `sampleTypeDelayMs` samples a lognormal factor `clamp(exp(sigma * z), 0.25, 4)` where `sigma = 0.14 + 0.46 * rhythmVariation`, applies character-class weight, punctuation slowdown, and role factor, and with probability `0.06 + 0.16 * rhythmVariation` multiplies by an extra hesitation `1.25 + 0.7 * rng.next()`. All samples are deterministic in `(seed, opId, atom, role, timing)`.
- `wpm` mode: unpinned active ops are solved by water-filling (`allocate`) so active typing time matches `targetWpm`'s budget above lower bounds (active key delay lower bound 1 ms, backspace interval lower bound 1 ms), respecting per-entry caps and keeping each delay proportional to its sampled raw value. If the target cannot be reached, return the closest feasible plan, set `stats.feasible = false`, and provide `infeasibleReason`.
- `duration` mode: unpinned ops are scaled by one common factor to hit `targetDurationMs` (the total typing schedule excluding countdown), subject to each op category's bounds. If impossible, return the closest feasible plan with `feasible = false` and report the feasible range.
- Pins always override solved delays and are respected exactly.
- Instant mode: `solveTiming` calls `solveInstant(rawOps)`, keeping every emitted op (mistakes, backspaces, corrections, rewinds, pauses, and pinned ops) with `delayMs: 0`; pins are ignored for pacing. The plan is always feasible with `feasibleMinMs = feasibleMaxMs = 0`, and event selection/op ids are identical to non-instant plans for the same seed and toggles.
- Live speed trim is applied at execution time by the content script. Delays that have not yet elapsed are scaled: the remaining un-elapsed portion of the current unpinned wait and every later unpinned wait. Pinned waits are tracked in real time and are never scaled. The UI range is 0.5x–2.0x; the scheduler clamps factors to that range. Instant plans have no timed waits, so speed trim does not change their pacing.
- Instant execution: `runInstantSession` does one `yieldToMain()` after lock, then runs ops in batches bounded by `INSTANT_BATCH_MS = 8` ms or `INSTANT_BATCH_MAX_OPS = 400` processed ops, calling `guardLock()` and the shared `executeOp()` for each op. Batch-end HUD updates and state emission are throttled to about every 100 ms or on finish, and yields use `MessageChannel` (fallback `setTimeout(0)`) so background-tab timer throttling never paces typing.

## 7. Safety model

Full detail is in [SAFETY.md](SAFETY.md). Summary:

- Exact DOM field lock is mandatory; there is no unsafe or any-field mode.
- At countdown end the focused element is captured. Eligible targets are supported, editable, visible, non-password fields with a verifiable collapsed caret (`selectionStart === selectionEnd` for normal inputs and textareas; inside and collapsed for `contenteditable`). Existing content is allowed and preserved: typing inserts at the locked caret, and the expected state is `prefix + typedSegment + suffix` (email: whole value only, `UNKNOWN_CARET = -1`, native editing commands only). Capture or preflight rejections end in phase `error` with zero edits, using `unsupported-target` for password fields, unsupported input types or elements, nested/rich/multiline or unverifiable `contenteditable`, newline-incompatible plans, `maxLength` overflow, and unreadable input/textarea selection endpoints; `target-readonly` for disabled or read-only targets; `selection-moved` for non-collapsed selections or unverifiable `contenteditable` carets. Runtime aborts after lock end in phase `aborted`.
- Before every op (timed: after every wait; Instant: inside each batch), the controller re-checks that the target is still connected, editable, visible, and focused (`activeElement === target`), and that the caret/selection and value are exactly where the plan expects. Switching tabs/windows, window blur, focusing the side panel, or page visibility changes do not fail these checks while the locked target keeps focus in its document.
- Every edit is applied through the adapter and read back synchronously; any mismatch aborts with `verification-failed`. For normal inputs, textareas, and `contenteditable`, adapters attempt a native editing command and, only if the field state is still unchanged, a synthetic fallback that dispatches an input event. Textarea line breaks skip the native command and use the verified fallback directly; email inputs use native commands only and require exactly one atom inserted or deleted structurally. Each attempt is verified and a mismatch is never forced or retried.
- Physical or unexpected typing, paste, or drop triggers an abort when keyboard lock is off; focus moving to another element, target removal/hiding, page navigation, closing or navigating the owning tab, and verification mismatches trigger aborts via in-page listeners and/or the background supervisor. Page visibility changes, window blur, and tab/window switches are not aborts.
- Keyboard lock (`lockKeyboard`, default on) blocks physical key presses in the page from reaching the page or locked field during countdown, active typing, and pause instead of aborting, while leaving explicit stop/emergency shortcuts, HUD controls, and extension combos usable. It operates at the page content-script layer only: browser- and OS-level shortcuts, keys sent while browser UI has focus, page listeners registered earlier in the capture phase, and non-keyboard input channels are outside its interception and remain guarded by aborts.
- Pausing during the countdown (before lock) freezes the remaining countdown; Continue restarts it with no field locked yet. Pausing while active freezes the remaining wait (timed) or stops the Instant loop at the next batch boundary (Instant) with the target still locked and guards still active; Continue resumes (Instant restarts the loop under a fresh generation from `currentOpIndex`). Guards, navigation, and owning-tab close/navigation aborts still apply while paused; visibility changes and tab/window switches do not.
- All aborts and capture/preflight errors are terminal, with no automatic resume, retarget, or retry. The single deliberate exception to immediate termination is explicit user **Continue** after a resumable safety-guard abort: it is offered only for guard-originated aborts, never automatic, re-verifies the exact same locked field (connected, visible, editable, focused, exact expected value, expected caret/selection), resumes remaining ops from `currentOpIndex`, and on any mismatch stays aborted, clears the recovery snapshot, and makes no edit. User Stop, emergency/external/owning-tab-close/navigation aborts, capture errors, and completion are not resumable. Instant plans follow the same guard/Continue/Stop rules, with yields taking effect at batch boundaries.
- All abort reason codes live in `src/shared/messages.ts`: `user`, `lock-lost`, `focus-change`, `target-gone`, `target-readonly`, `selection-moved`, `navigation`, `visibility-hidden`, `input-detected`, `unsupported-target`, `verification-failed`, `tab-or-window-changed`, `timeout`, `error`, `external`.

## 8. Milestones and status

Status as of 2026-12-25 after local verification. `[x]` means implemented and verified as recorded in [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md), within the scope notes below. Scope limits in [COMPATIBILITY.md](COMPATIBILITY.md) still apply.

- [x] **Planning and design** - product plan, naming decision, safety default, Timing Studio design, ADRs, and frozen contracts.
- [x] **Repository bootstrap** - repository initialized locally on `main`, private remote configured, and commits pushed.
- [x] **Core engine** - implemented (engine 1.3.0); 121 Vitest core tests pass, including fast-target feasibility at 350, 1,000, 2,000, 6,000, and 10,000 WPM, the Turbo/Warp/Lightspeed/Instant presets, Instant zero-delay feasibility and identical event selection, human jitter distribution, and variance retention at high speed.
- [x] **Content script, DOM adapters, lock and safety** - implemented; 198 Vitest/jsdom content tests pass, including countdown pause/Continue, HUD Continue labels and progress box, keyboard lock on/off, resumable guard abort and Continue success/refusal, state sequencing, cleanup, page-visibility and window-blur non-abort, Instant execution/yields/pause/Continue/guards, and `TG_GET_STATE`.
- [x] **Popup/side-panel UI and Timing Studio** - compact 380px toolbar popup (`popup.html`, manifest `action.default_popup`) with the same bundle as the optional per-tab side panel; warm-neutral UI with log speed slider (10–10,000 WPM), slow-to-fast presets including Instant, lock toggle, disclosure-based secondary controls, plan readout inside the transport dock, collapsed live-session dock (popup shrinks below 320px in live phases), per-tab targeting/hydration, and Continue-aware controls; 36 UI unit tests pass, and the UI flow is exercised through the Playwright browser suite.
- [x] **Background supervisor, build, packaging, and test scaffolding** - implemented; 29 background tests pass, including no `setPanelBehavior` override, per-tab panel options, ids-only session array, sole-session command routing, owning-tab abort, and `TG_GET_STATE`; typecheck, build (copying `popup.html`), and package (expecting `popup.html`) succeed.
- [x] **End-to-end verification in a Playwright Chromium browser** - 25 tests pass across 5 spec files against the built unpacked extension for the fixture scope listed in section 11, including Lightspeed 6,000 WPM and 10,000 WPM exact typing, keyboard lock on/off, Continue success and safe refusals, switching tabs while typing to exact completion, Instant profile completion, live panel collapse/restore, and the toolbar popup surface (manifest `default_popup`, 380×580 idle card, Instant option/hint/plan chip, live height under 320px, exact completion, restored height). The full compatibility matrix is not exhausted by E2E.
- [x] **Packaging and private publish** - `npm run package` produces `release/typegait-0.3.1.zip`; the v0.3.1 change is pushed on `feat/popup-surface` to the private remote and awaits explicit approval before merging to `main`. The extension is not published to a browser store.

| Workstream | Status | Observed exit condition |
| --- | --- | --- |
| Planning and contracts | Complete | Plan, safety, architecture, ADRs, `CONTRACTS.md`, and `REQUESTS.md` written. |
| Repository bootstrap | Complete | Local `main` branch, ignore rules, and private remote in place. |
| Core engine | Complete | Frozen API (engine 1.3.0) implemented; 121 Vitest tests cover exact replay, determinism, pins, toggles, Unicode, jitter, variance-preserving solver, Instant mode, fast targets to 10,000 WPM, and presets. |
| Content script and safety | Complete | 198 Vitest/jsdom tests cover adapters, capture/preflight, guards, abort codes, scheduler, pause/Continue including countdown pause, keyboard lock, resume/refusal, state sequencing, HUD, Instant loop/yields/guards, page-visibility and window-blur non-abort, `TG_GET_STATE`, and cleanup. |
| UI (toolbar popup + optional side panel) | Complete | All required controls and test ids present and reachable; compact 380px toolbar popup that shrinks to the live dock, same UI in the optional side panel, warm-neutral styling, slow-to-fast presets including Instant with log speed slider, lock toggle, instant hint, disclosures, plan readout in the dock, timeline, collapsed live dock, per-tab hydration, and session flow exercised in Playwright E2E plus 36 side-panel unit tests. |
| Background and infrastructure | Complete | 29 Vitest tests cover per-tab sessions, optional panel options, ids-only storage array, owning-tab close/navigation aborts, command routing, `TG_GET_STATE`, and no `setPanelBehavior` override; popup/panel build, verify, and package scripts run successfully. |
| E2E verification | Complete for fixture scope | 25 Playwright tests in 5 files load `dist/` in Chromium and exercise exact typing (clean, mistakes/rewinds, existing content at a mid-field caret, Warp 1,000 WPM, custom 2,000 WPM, Lightspeed 6,000 WPM, 10,000 WPM ceiling), textarea newlines, contenteditable, HUD pause/Continue, side-panel Pause/Continue, countdown pause/Continue, HUD Stop, focus-change abort, switching to the side-panel tab while active and completing in the original tab, the Instant profile (390-op plan completing under 10 s with exact text), live speed trim, capture rejections in phase `error` with clean re-arm, keyboard lock on/off, Continue success/refusals, live panel collapse/restore, toolbar popup smoke (380×580 idle, Instant option/hint/plan chip, live height under 320px, exact completion and restored height), and side-panel smoke checks. |
| Packaging and publish | Complete (private repo) | `release/typegait-0.3.1.zip` produced from `dist/`; changes pushed to the private remote. No store release. |

## 9. Acceptance criteria

These criteria were checked during the 2026-12-25 local verification runs; see [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md) for observed results and scope.

**Engine**

- Same input, timing, seed, toggles, and pins always produce an identical plan; changing the seed changes plan content while replay stays exact.
- `normalizeInput` maps CRLF/CR to LF, rejects NUL, and preserves every other character; over-limit and invalid inputs throw clear errors.
- `replayPlan(plan.ops)` equals `plan.text` for all valid plans, including Unicode, emoji/ZWJ sequences, combining marks, tabs, punctuation, and newlines.
- `validatePlan` accepts every generated plan and rejects empty plans and backspace underflow.
- No backspace crosses a line break, tab, or non-ASCII boundary; backspaces appear only inside safe ASCII runs.
- Toggling events changes enabled counts and ops for those events without changing which mistakes/rewinds are selected or renaming unrelated pause ids; disabled events emit no ops.
- WPM and duration modes hit targets when feasible, report `feasible = false` with the closest plan and reason/range when not, and always expose `feasibleMinMs`/`feasibleMaxMs`.
- Target WPM validates 10–10,000; minute-scale plans at 350, 1,000, 2,000, 6,000, and 10,000 WPM are feasible on typical text; presets include Turbo 350, Warp 1,000, Lightspeed 6,000, and Instant; `DEFAULT_TIMING` still equals `average`; `lockKeyboard` must be boolean and defaults to true everywhere; `instant` must be boolean when present.
- Instant plans keep every emitted op (mistakes, backspaces, corrections, rewinds, pauses, pins) with `delayMs: 0`, `feasible: true`, `feasibleMinMs = feasibleMaxMs = 0`, `activeWpm = wallWpm = 0`, and identical event selection/op ids to non-instant plans.
- Per-keystroke delays at 1,000–10,000 WPM retain distinct random variation and occasional outliers instead of collapsing to a uniform floor; the jitter is deterministic per seed.
- Pinned delays survive solving and retiming exactly and are excluded from the solve.
- Stats formulas match the contract; mistake/rewind counts include enabled events only.

**Side panel**

- Every timing control is editable, including speed/duration modes, countdown, rates, pause scale, advanced ranges, seed, keyboard-lock toggle, and live speed trim; secondary controls live in disclosures but remain reachable.
- Required `data-testid` attributes from `CONTRACTS.md` are present (including `lock-keyboard-input`, `resume-button`, `hud-resume` on the HUD side).
- Text and timing errors appear in `error-banner`; the plan readout in the dock shows ETA, active WPM (or `plan-instant` **Instant copy-paste** without active WPM for Instant plans), mistakes/rewinds, progress/step context, warnings, and feasibility.
- The Instant preset appears after Lightspeed in the preset select, shows `instant-hint` when active, and editing speed/duration or mode clears `instant` and switches to `custom`.
- A panel opened with `?tabId=<id>` targets that http(s) tab (else the active http(s) tab), hydrates from content `TG_GET_STATE` (falling back to background cached terminal state only when content is unreachable), and accepts `TG_STATE` only for its session id and owning tab.
- Live speed trim is accepted while countdown, active, or paused and sends `TG_SET_SPEED`.
- Pause/Continue is consistent across the panel dock, HUD, and shortcut: paused controls read **Continue**; Pause works during countdown (before lock) and active typing, freezing the remaining countdown or wait, and Continue resumes it; `TG_STATE` and `TG_EXTERNAL_ABORT` update the status and mark terminal sessions.
- During countdown, active, and paused phases the root sets `data-live="true"` and hides the top bar, workspace, and dock plan readout so only the small progress/transport box is shown; terminal phases restore the full panel.
- After a resumable safety-guard abort, `resume-button` appears only when `phase === 'aborted'` and `state.resumable === true`; clicking sends `TG_RESUME` and the panel handles HUD-initiated Continue/refusal through sequenced state updates.
- Panel settings persist in `chrome.storage.local` (`typegait.settings`); the pasted draft text is written only to `chrome.storage.session` (`typegait.draftText`, removed when empty) and never to `chrome.storage.local`, logs, or the network. Generated plans and typed content stay in memory.

**Content script and safety**

- Injection is idempotent; repeated injection does not duplicate HUD or listeners.
- HUD is inside the open shadow root under `#typegait-hud-host` with `hud-status`, `hud-progress`, `hud-detail`, `hud-pause`, `hud-resume`, `hud-stop`, and `hud-dismiss`; panel attributes `data-phase`, `data-keyboard-lock`, `data-reason-code` reflect state.
- Countdown, then capture of `document.activeElement`; eligible supported, editable, visible, non-password `input`, `textarea`, and plain inline single-line `contenteditable` targets with a verifiable collapsed caret are locked. Existing content is allowed and preserved around the locked caret. Password, non-editable, unsupported, non-collapsed-selection, rich/nested/multiline `contenteditable`, newline-incompatible, and `maxLength`-overflow targets are rejected in phase `error` with zero edits, using `unsupported-target`, `target-readonly`, or `selection-moved` as applicable.
- Newlines are rejected before any edit on single-line inputs and `contenteditable`; `textarea` supports newlines.
- Each kill switch (focus moving to another element, selection/caret drift, target removal, hidden target, owning-tab close/navigation, unexpected or physical typing when lock is off, verification mismatch, timeout) produces a hard runtime abort with the matching reason code and no further edits. Visibility hidden/visible, tab activation, and window blur (with `activeElement` still on the target) do not abort.
- Keyboard lock blocks trusted physical keydowns in capture phase without aborting while running when `lockKeyboard` is true, while extension combos, modifiers, HUD controls, and Stop continue working; with `lockKeyboard` false, typing during a locked phase aborts with `input-detected`.
- Pause/Continue freezes and continues the remaining countdown (before lock) or remaining wait (over the locked field). Live speed trim scales the un-elapsed remainder of the current unpinned wait and all later unpinned waits; pinned waits stay in real time. In Instant mode, Pause stops at a batch boundary, Continue bumps the generation and restarts `runSession(gen, currentOpIndex)`, and speed trim does not change pacing.
- Instant execution runs the full deterministic plan (mistakes, backspaces, corrections, rewinds, pauses) with zero delays in batches bounded by 8 ms or 400 ops, runs `guardLock()` and the shared edit+read-back verification for every op, yields via `MessageChannel` (fallback `setTimeout(0)`), and updates the HUD / emits state per batch at most about every 100 ms or on finish.
- After a resumable guard abort, `SessionState.resumable` is true, the panel/HUD expose only explicit Continue, and `TG_RESUME` re-verifies the exact locked field (connected, visible, editable, focused, expected value, expected caret/selection) before resuming from `currentOpIndex` (fresh scheduler for timed, restarted Instant loop for Instant). A failed re-verification leaves phase `aborted`, clears the snapshot, reports the reason, and performs no edits. Non-guard aborts and completion never set `resumable`.
- `TG_GET_STATE` returns the controller's authoritative retained state (terminal states included; `null` only when idle).
- Completed sessions leave the typed segment equal to normalized input text at the locked caret and the whole field equal to its captured initial prefix + pasted text + captured suffix (an empty field equals the normalized input text exactly). Email inputs verify the whole value only.
- After any abort or completion, listeners and HUD are cleaned up, no automatic continuation occurs, and a new session requires a new `TG_ARM`; only an explicit `TG_RESUME` on a resumable abort reuses the saved snapshot.
- `contenteditable` and framework-controlled fields that reject or alter edits end in `verification-failed` and never in silent corruption.

**Background and extension shell**

- Clicking the action opens the Chrome side panel via `sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`; each http(s) tab also gets per-tab side panel options pointing at `sidepanel.html?tabId=<id>`.
- Pause/continue and abort commands route to the sole live session's tab when exactly one session exists, otherwise to the active tab; tab activation only refreshes panel options and never aborts; tab removal and tab load abort only the owning session and broadcast `TG_EXTERNAL_ABORT`; window focus changes and visibility changes are not supervised as aborts.
- `chrome.storage.session` holds `typegait.activeSession` (a JSON array of `{ tabId, windowId, sessionId }` ids-only records, one per live tab; legacy single-record shape accepted on restore) and `typegait.draftText` (pasted draft text written by the side panel, removed when cleared). `chrome.storage.local` holds `typegait.settings` (panel settings only). The latest-state cache and ticker timers are memory-only; `TG_GET_STATE` is answered asynchronously.
- Manifest requests only the planned permissions and host permissions; no network calls or remote code exist.

**Build and release**

- `npm run verify` (typecheck, unit tests, build) passes before a release candidate is declared: 384 Vitest tests in 18 files.
- `npm run build` produces a `dist/` directory that loads unpacked in Chromium with no manifest errors.
- `npm run test:e2e` passes against the built extension: 25 Playwright tests in 5 spec files.
- `npm run package` produces a zip under `release/` from `dist/`, named for the manifest version (`release/typegait-0.3.1.zip` for this release).
- Extension version `0.3.1` is synchronized across `package.json`, `package-lock.json`, `public/manifest.json`, the release zip, and the docs; engine/algorithm versions (`1.3.0`) remain separate. `package.json` declares Node.js `>=20`.

## 10. Performance targets

These are engineering targets, not production benchmarks. The core test suite includes a 10,000-character generation smoke threshold and high-speed jitter tests; the tighter values in this table remain targets for future measurement.

| Area | Target | Notes |
| --- | --- | --- |
| Plan preview | 2,000-character text regenerates within 50 ms typical | Debounce may be used for larger inputs. |
| Plan generation | 10,000 characters within 250 ms; 50,000 characters within 1.5 s | Desktop hardware; measured by core tests/benchmarks. |
| Replay validation | 50,000-character plan validates within 150 ms | Validation should be linear in operation count. |
| Per-operation overhead | Guard + edit + read-back within 2 ms typical for normal fields | At the 50,000-character limit, target under 10 ms per operation. |
| Timer accuracy | Wake close to scheduled op time; no hard real-time guarantee | Browser timers may drift or be delayed under load. At human-scale speeds delays are tens to hundreds of milliseconds; at Warp/Lightspeed and 10,000 WPM per-key delays are around the 1 ms floor, where timer jitter dominates pacing but exactness verification is unaffected. Instant mode is time-sliced (8 ms/400-op batches with `MessageChannel` yields), so its wall-clock duration depends on field cost and browser/CPU scheduling rather than timers. |
| UI responsiveness | Controls acknowledge input within 100 ms for typical texts | Heavy work is deferred or debounced; no text persistence. |
| Session cleanup | HUD, listeners, and session record released immediately on terminal phase | Measured by leak/listener tests. |
| Package size | Small single zip; Preact only UI dependency; no source maps required at runtime | Observed: 72.4 KB zip (12 archive entries including `popup.html`). |

## 11. Testing strategy

Test layers implemented in the repository are listed below. Observed local results are recorded in [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md); coverage limits are noted in [COMPATIBILITY.md](COMPATIBILITY.md).

1. **Core unit and property tests (Vitest).** Normalization, stats, deterministic generation, seed variation, event toggling stability, pins, solver clamping/water-filling and feasibility in both modes, fast targets (350/1,000/2,000/6,000/10,000 WPM), human jitter variance retention at high speed, profile presets including Instant, Instant solving (kept ops, zero delays, identical events, zero WPM, feasibility), exact replay, `validatePlan` rejection cases, grapheme handling (emoji, ZWJ, combining marks), and boundary inputs (empty text, whitespace-only, tabs, trailing newline, 50,000 chars). Implemented: 121 tests in 4 files.
2. **Adapter and controller tests (Vitest + jsdom, fake timers).** Eligibility matrix and capture/preflight `error` phase; append/backspace, caret handling, and whole-field expected-state (`prefix + typedSegment + suffix`) verification for input, textarea, and contenteditable; existing-content preservation; email value-only tracking, native-only edits, and structural insertion/deletion checks; aria-disabled, disabled, and read-only rejection; countdown and capture; pause/Continue during countdown and active typing; every guard and abort reason code; visibility hidden/visible and window blur not aborting (tab activation and window focus changes not aborting are covered by background tests); keyboard lock on/off interception; resumable guard abort with Continue success and safe refusals; state sequencing; speed trim semantics; no auto-resume; cleanup; HUD test ids, progress box attributes, Continue/Resume controls; newline and `maxLength` rejection; Instant controller tests (full plan with mistakes/backspaces/rewinds/pauses, `MessageChannel` yield and `setTimeout(0)` fallback, pause/Continue restart, guard abort/Continue, user abort, `TG_GET_STATE`). Implemented: 198 tests in 8 files.
3. **Side panel tests.** 36 Vitest unit tests in 5 files cover status/progress copy, incoming state sequencing guard, defensive `TG_STATE` parsing (`resumable`, `keyboardLocked`, `stateSeq`), timing draft parsing incl. `instant` retention/clearing, plan summary for Instant, and `readPanelTabId`/`resolveStartTab` per-tab helpers. The UI flow is exercised through the Playwright browser E2E suite: rendering and editing timing controls, presets and speed range including Instant, lock toggle, instant hint, plan summary in the dock and feasibility display, timeline toggles/pins, error banner, transport controls including Pause/Continue and Continue after abort, live speed trim, collapsed live dock and restored terminal panel, per-tab panel switching while typing, and status rendering.
4. **Background tests.** Mocked `chrome` APIs for leaving the toolbar popup to the manifest (no `setPanelBehavior` call), per-tab `sidePanel.setOptions`, multi-session Map and ids-only storage array (including legacy restore), sole-session command routing with active-tab fallback, tab activation not aborting, owning-tab removal/loading aborts with `TG_EXTERNAL_ABORT`, memory-only `TG_GET_STATE` cache, serialized lifecycle, and absence of network or content storage. Implemented: 29 tests in 1 file.
5. **End-to-end tests (Playwright).** Build `dist/`, launch Chromium with the unpacked extension, and drive a fixture page. Implemented: 25 tests in 5 spec files covering the service worker and side panel smoke path; the toolbar popup surface (manifest `default_popup: popup.html`, 380×580 idle, Instant option/hint/plan chip, live height under 320px, exact completion and restored height); exact typing into a text input clean, with mistakes/rewinds enabled, around existing content at a mid-field collapsed caret, at Warp 1,000 WPM, at custom 2,000 WPM, at Lightspeed 6,000 WPM, and at the 10,000 WPM ceiling; multiline textarea; plain single-line contenteditable; HUD pause/Continue; side-panel Pause/Continue while the panel tab is in the background; countdown pause and Continue before any lock; focus-change abort; HUD Stop abort; capture rejection in phase `error` with zero edits for a password field (followed by re-arm), unsupported input type, non-editable element, and a newline plan on a single-line input; live speed trim applied through the UI and reflected in the HUD with reset after completion; switching to the side-panel tab while active keeping the original tab typing to exact completion with other fields untouched; the Instant profile (profile select `instant`, `plan-instant`, `instant-hint`, plan summary Instant copy-paste, 390-op plan with mistakes/rewind/pauses completing under 10 s with exact text and other fields untouched); keyboard lock on (blocked keys during countdown, active, paused; HUD pause/resume/stop still work; Stop not resumable) and off (typing aborts); Continue after a focus-change abort via HUD completing the exact remaining text; Continue refusal when focus was not restored; Continue refusal when the locked value was modified; and live panel collapse/restore. Adapter-level checks for email, non-input existing content, `maxLength`, controlled-input behavior, and the remaining background supervisor cases (tab close, navigation, worker restart) are covered by jsdom/unit/mocked-background tests rather than browser E2E; those browser-level matrix rows remain future expansion or manual checks.
6. **Manual hardening.** Try real pages where automation is permitted, verify password rejection, confirm browser chrome and browser/OS shortcuts are out of scope, and record known site failures in [COMPATIBILITY.md](COMPATIBILITY.md).
7. **Parity vectors (future-port groundwork).** Once the core stabilizes, generate deterministic test vectors: `{ text, timing, seed, disabledEventIds, pins }` mapped to expected ops, replay, stats, warnings, and error behavior, stamped with `ENGINE_VERSION` and `ALGORITHM_VERSION`. Any future Rust/WASM or native implementation must reproduce them exactly.

## 12. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Page scripts reject, reformat, or asynchronously mutate programmatic edits | Wrong or partial field content | Strict synchronous read-back after every edit; abort with `verification-failed`; document best-effort adapters; never force edits or retry. |
| Framework-controlled inputs (React/Vue) reject or ignore dispatched edits | Field text and framework state diverge | Dispatch realistic input events in the adapter; verify DOM after each edit; mark as best-effort; abort on divergence. |
| `contenteditable` markup varies (`div`, `br`, inline elements, rich editors) | Text extraction and caret placement differ | v0.3.1 accepts plain single-line contenteditable only; rejects newlines up front; verifies text and selection; abort on mismatch. |
| Timer throttling or tab backgrounding | Paused or bursty typing, wrong timing | Tab/window/visibility changes never abort a session; timed modes may stretch waits under browser throttling while Instant uses `MessageChannel` batches with guards and batch-boundary Pause/Stop; owning-tab close/navigation still aborts. |
| Extreme-speed targets (Lightspeed 6,000, 10,000 WPM) collapse timing to the floor or become infeasible | Robotic pacing or unusable plan | Water-filling solver preserves sampled relative variance above lower bounds; feasibility range and reason are computed and shown before Start; E2E verifies exact completion at 6,000 and 10,000 WPM. |
| Physical key presses during a run corrupt the field or abort accidentally | Partial/wrong text or interrupted session | Keyboard-lock mode cancels trusted page keydowns during running phases without aborting; explicit Stop/emergency shortcuts and HUD stay usable; lock-off restores abort-on-typing; browser/OS-level limits documented. |
| Continue after a guard abort resumes against a changed field | Wrong caret/value or edits outside expected state | Recovery snapshot only for guard-originated aborts; explicit user action only; `guardLock()` re-verifies element identity, connectivity, visibility, editability, focus, expected value, and caret; any mismatch clears the snapshot and refuses with no edit; `stateSeq` blocks stale state resurrection. |
| Browser/OS shortcuts or non-keyboard input bypass page keyboard lock | Unexpected input reaches page or shortcut fires | Keyboard lock is documented as page-level only; unexpected input, focus-to-another-element, target-visibility, and navigation guards still abort; emergency shortcut remains intentionally available. |
| Countdown boundary ambiguity (focus changes near zero) | Typing into the wrong field | Capture happens once, at the countdown boundary, and validates eligibility before any edit; ambiguous or ineligible capture rejects with no edits. |
| Same-origin or cross-origin iframes, shadow DOM fields | User expects them to work | Explicitly unsupported in v0.3.1; documented in compatibility matrix; rejected targets cause no edits. |
| Very large inputs (up to 50,000 chars) slow planning or verification | UI stalls or per-op lag | Performance targets and benchmarks; full-string verification bounded by target per-op budget; debounce heavy preview; document practical limits. |
| MV3 service worker suspension while idle | Missed supervisor events | Content script owns the active session, timers, and Instant loop; supervisor listeners are registered at top level; per-tab ids-only session records live in `chrome.storage.session` and are rehydrated; latest states are memory-only and panels query content `TG_GET_STATE` first. |
| Broad `http`/`https` host permission concerns in review or user trust | Install friction or store review pushback | On-demand injection only via `scripting`, no network, no persistent pasted-text storage (draft text stays in memory-backed session storage), minimal additional permissions, documented rationale in ADR-0004. |
| Pasted text leaks via logs, storage, errors, or timeline | Privacy breach | Pasted text is never written to `chrome.storage.local`; the side panel keeps only the draft text in `chrome.storage.session` (removed when cleared) and settings without text; timeline labels never contain page data; no logging of field values; tests assert the storage key layout and that `storage.local` contains no draft text. |
| Background-tab timer throttling slows or stalls typing while the user switches tabs/windows | Incomplete or stalled session | Instant batches yield through `MessageChannel` (fallback `setTimeout(0)`) so typing continues in background tabs; timed modes schedule absolute deadlines against the wall clock and route them through background-worker tickers so hidden tabs stay on speed; guards stay active; session states are per tab. |
| Name collision or trademark issue | Rebrand or legal friction | Preliminary check found only an unrelated ASN.1 symbol; re-run a proper clearance check before public distribution; no trademark claims. |
| Playwright extension support constrains E2E | Gaps in browser-level coverage | Persistent Chromium context with the unpacked extension is implemented; current E2E covers the core fixture paths and primary kill switches, while remaining matrix rows are covered by jsdom/unit tests or documented manual checks. |
| User attempts password or secure fields | Policy and safety violation | Password fields are rejected at capture and never adapted; prominent disclaimer; no unsafe mode. |

## 13. Future roadmap

- **After v0.3.1 stabilization.** Expand browser E2E to the remaining compatibility fixtures (owning-tab close/navigation, per-tab panel targeting, background-tab persistence end to end), benchmark against performance targets including Instant throughput, harden adapters on real pages, freeze parity vectors, and publish privately first.
- **Later browser releases.** Richer `contenteditable` (including controlled newlines), open shadow-root and same-origin iframe targets, optional user-defined per-site adapter notes, and Firefox port using WebExtension APIs. Exact-field lock and hard-abort rules remain mandatory.
- **Native desktop option.** Revisit a Tauri/Rust desktop app only if a concrete need appears for typing outside the browser. A native build would need its own safety model and permission story; it is not an extension of the browser extension's guarantees.
- **Rust/WASM core option.** Port the deterministic core behind the frozen API and validate against parity vectors before any switch. The TypeScript core remains the reference implementation until then.
- **Multi-field allowlists.** Only consider explicit, pre-declared ordered field sequences with per-field eligibility checks and hard aborts. Never as an any-field fallback.

## 14. Open contract follow-ups

The contract now covers existing-content handling (`prefix + typedSegment + suffix`), email value-only tracking with caret sentinel `-1`, capture/preflight rejection ending in phase `error` with zero edits, speed trim on the un-elapsed remainder and later unpinned waits, `TG_DISMISS_HUD` and `TG_GET_STATE` among side-panel sends, per-tab ids-only session record array encoding/restoration (legacy single record accepted), countdown pause/Continue with `countdownRemainingMs`, sole-session command routing with active-tab fallback, per-tab `sidePanel.setOptions`, keyboard-lock timing validation and running-phase interception, `lockKeyboard` defaults, `TimingConfig.instant` validation/clearing/preset rules, Instant solver and `runInstantSession` batch/yield/guard rules, tab/window/visibility non-abort semantics with owning-tab close/navigation terminal, `TG_RESUME` after resumable safety-guard aborts (including Instant restart), `SessionState.resumable`/`keyboardLocked`/`stateSeq`, and side-panel acceptance of newer sequenced states after a terminal phase for HUD-initiated Continue/refusal. One detail remains descriptive rather than frozen:

1. **Reason strings versus reason codes.** `AbortMessage.reason` and `TG_EXTERNAL_ABORT.reason` are free-form strings. The background worker sends descriptive strings (for example `Tab closed`, `Page navigated`, `Emergency shortcut`), while `SessionState.reasonCode` is the typed `AbortReasonCode`. The content controller's `mapAbortMessage` maps an empty reason to `user` (or `external` when `external: true`); `user` to `user`; legacy tab/window strings and patterns to `tab-or-window-changed`; navigation strings to `navigation`; legacy hidden strings to `visibility-hidden`; `timeout` to `timeout`; and `Emergency shortcut`, `emergency`, `external`, or `external: true` to `external`, defaulting to `user`. Tab activation, window focus changes, and page visibility changes no longer trigger aborts; the legacy mappings remain for protocol compatibility. This mapping is not frozen in `messages.ts` or `CONTRACTS.md`; the docs describe the current mapping and tests cover it.
