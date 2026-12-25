# Typegait Product and Build Plan

**Version:** v0.2.0 (implemented and locally verified; includes fast pacing up to 10,000 WPM, human-jitter timing, keyboard-lock mode, explicit Continue after safety-guard aborts, the compact warm-neutral side panel, live-session minimal mode, and the v0.2.0 version/release/documentation refresh)
**Status date:** 2026-12-25
**Scope of this document:** revised product, engineering, and release plan for the Chromium Manifest V3 extension. It reflects the decisions recorded in the ADRs and the frozen interfaces in [CONTRACTS.md](CONTRACTS.md). The tracked change requests and step-by-step progress for every revision live in [REQUESTS.md](REQUESTS.md).

Verification results and their scope are recorded in [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md). The extension has been verified locally; it has not been published to a browser store. See [Milestones and status](#8-milestones-and-status).

## 1. Vision and invariants

Typegait simulates human-paced typing into one explicitly chosen field. The user pastes text, picks a pace (from 10 to 10,000 WPM or by total duration), arms the session, clicks the target field during an editable countdown, and watches a single locked field receive typed text with pauses, typos, backspaces, corrections, and phrase rewinds. The finished text is identical to the pasted text.

The product is built around seven invariants:

1. **Exact typed segment and whole-field verification.** When a session completes, the typed segment inserted at the locked caret equals the normalized pasted text exactly, character for character, and the whole field equals its captured initial content with that text inserted (`prefix + pasted text + suffix`). For an initially empty field, the field equals the pasted text exactly. If exactness cannot be guaranteed and verified, the session aborts.
2. **One exact locked field.** A session targets exactly one DOM element, captured at the end of the countdown and locked before the first edit. There is no any-field mode and no unsafe mode.
3. **Hard abort, no automatic recovery.** Any lock, focus, selection, visibility, navigation, input, or verification violation terminates the session immediately. Typegait never auto-resumes into another field and never auto-retries. A safety-guard abort may retain a recovery snapshot for one explicit user **Continue**; Continue is never automatic, first re-verifies the same locked field (connected, visible, editable, focused, exact expected value, expected caret/selection), and either resumes the remaining operations from `currentOpIndex` or refuses safely and clears the snapshot. User Stop, external tab/window aborts, capture errors, navigation, hidden-page aborts, and completion are not resumable. A new session requires an explicit re-arm.
4. **Determinism.** The same text, timing configuration, seed, event toggles, and pins produce the same plan. The core has no clock, randomness, DOM, or browser API dependencies.
5. **Local and private by construction.** No network access, no text persistence, no page-content storage, no remote code, and no analytics.
6. **Human-like pacing, not hard real time.** Per-keystroke delays are sampled with human-like random spread and occasional hesitations, even at high speeds. Timing is produced by a browser-timer scheduler plus synchronous per-edit checks. The target is plausible uneven human pacing with bounded overhead, not real-time scheduling guarantees.
7. **Honest scope.** The Chromium extension is the only current deliverable. Native desktop and Firefox support are deferred, and no doc claims otherwise.

## 2. Users and UX flow

**Intended users.** People who need realistic typed input in fields they control or are authorized to automate: developers and QA engineers exercising form or editor behavior, and users demonstrating typing flows on their own pages. Use is limited to systems where automated input is permitted. Password and secure credential fields are never eligible.

**End-to-end flow.**

1. The user pins Typegait and clicks its toolbar icon. The side panel opens with a compact warm-neutral **paste → pace → Start** layout.
2. The user pastes text into the Text card and picks a pace in the Pace card: a preset (`careful`, `distracted`, `casual`, `average`, `fast`, `turbo`, `warp`, `lightspeed` — listed slowest to fastest), a target speed anywhere from 10 to 10,000 WPM with a logarithmic slider or numeric field, or a total duration. **Block keys while running** is on by default. Seed, randomness/pause knobs, advanced timing, and the timeline live in compact disclosures.
3. The side panel shows a compact plan summary: ETA including countdown, active WPM, mistakes/rewinds, character/word/step counts, feasibility warnings, and warnings. Infeasible targets are surfaced before starting, with the feasible range.
4. The user clicks **Start**. The content script is injected into the active tab if it is not already present, and the session enters the countdown phase. While a session is live (countdown, active typing, or paused), the side panel collapses to only its small progress box; the in-page HUD shows a small warm-neutral progress box in the corner.
5. During the countdown, the user clicks the target field. The countdown is the window in which focus may still move freely. Pausing during the countdown freezes its remaining time before any field is locked; **Continue** restarts the countdown from the frozen remainder.
6. When the countdown reaches zero, the focused element is captured and validated. If it is eligible (existing content is allowed when the caret is collapsed), it is locked and typing starts at the captured caret. If not, the session ends in phase `error` with the rejection's reason code and no edits.
7. While typing, the user can pause/continue, adjust live speed trim (0.5x–2.0x), or stop using the side panel progress box, the in-page HUD, or the keyboard commands Alt+Shift+P (pause/continue) and Alt+Shift+X (abort). Paused controls read **Continue** on the panel, HUD, and command description. With **Block keys while running** enabled, physical key presses inside the page are cancelled before reaching the page or locked field during running phases (countdown, active, paused), keeping stray keys from aborting or corrupting the run; extension shortcuts and HUD buttons still work. With it unchecked, the older behavior returns: a physical keystroke while active/paused aborts with `input-detected`.
8. On success, the typed segment equals the pasted text and the whole field equals its captured initial content with that text inserted at the locked caret (an empty field contains the pasted text exactly); the full side panel returns. On a safety-guard abort after lock (focus moved, caret drifted, value changed, typing detected when lock is off, verification mismatch, and similar), the full panel returns and both it and the HUD offer **Continue**; partial text already applied stays in the field. **Continue** re-checks the same locked field and finishes the remaining operations, or refuses safely with the reason and no edits. User Stop, emergency shortcut, tab/window changes, navigation, hidden page, and capture errors are terminal; fix or clear the field and start a new session.

## 3. Scope

### 3.1 In scope for Chromium v0.2.0

- Chromium Manifest V3 extension for Chrome and Chromium-based Edge.
- Side panel UI built with Preact and TypeScript, bundled to `dist/sidepanel.js`.
- Pure deterministic TypeScript planning engine in `src/core` (engine/algorithm `1.2.0`).
- Programmatically injected content script with idempotent initialization, an in-page HUD in an open shadow root, countdown capture, exact-field lock, guards, DOM adapters, keyboard-lock input interception, resumable guard-abort snapshot, and read-back verification.
- Target adapters: `<input>` types `text`, `search`, `email`, `url`, `tel`; `<textarea>`; plain single-line `contenteditable`.
- Background service worker supervising the active session across tab and window changes, opening the side panel from the action, and routing keyboard commands.
- Timing Studio, profiles (Careful 36, Distracted 42, Casual 48, Average 62, Fast 140, Turbo 350, Warp 1,000, and Lightspeed 6,000 WPM; custom targets up to the 10,000 WPM ceiling), human-like random jitter with occasional hesitations, variance-preserving water-filling solver, deterministic seed, timeline event toggles, per-pause pins with reset, and live speed trim.
- Pause and **Continue** during both the countdown (before lock) and active typing (over the locked field), consistent across side panel, HUD, and keyboard command.
- Explicit **Continue** after safety-guard aborts, with `TG_RESUME`, re-verification of the exact locked field, safe refusal, and state sequencing (`stateSeq`, `resumable`).
- Keyboard-lock mode (`lockKeyboard` timing option, default on, visible toggle) plus lock-off abort-on-typing behavior.
- Compact warm-neutral side panel and HUD, disclosure-based secondary controls, and live-session minimal mode (small progress box only).
- Build, unit test, E2E test, verification, and packaging scripts declared in `package.json`.
- Documentation: plan, safety, architecture, compatibility, contracts, ADRs, engineering log, requests/progress, and sanitized screenshots.

### 3.2 Deferred or out of scope

| Item | Status | Notes |
| --- | --- | --- |
| Native desktop app (Tauri/Rust) | Deferred | Not part of v0.2.0. No native app exists. |
| Rust/WASM core | Deferred | The v0.2.0 core is pure TypeScript. Any future port must pass shared parity vectors. See [ADR-0002](ADR/0002-browser-first-typescript-core.md). |
| Firefox extension | Deferred | Not implemented or tested. A future port would need WebExtension API adjustments (for example `sidebarAction`). |
| Canvas-based editors and custom-rendered editors | Out of scope | Not DOM-editable fields; unsupported. |
| Iframe targets (same-origin or cross-origin) | Deferred | v0.2.0 injects into the top frame only. |
| Target fields inside shadow roots | Deferred | Only Typegait's own HUD uses an open shadow root in v0.2.0. |
| Multi-field allowlists or queued targets | Deferred | One session locks exactly one field. |
| Rich multiline `contenteditable` | Deferred | v0.2.0 rejects newlines on `contenteditable`. |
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

### 4.2 Timing Studio (side panel)

- **Profiles (slowest to fastest in the UI):** `careful` (36 WPM), `distracted` (42), `casual` (48), `average` (62), `fast` (140), `turbo` (350), `warp` (1,000), `lightspeed` (6,000), plus `custom` (declared last). `DEFAULT_TIMING` equals `average`.
- **Speed mode (`wpm`):** editable target WPM from 10 to 10,000 with a logarithmic slider and numeric field; active typing time is solved to hit it within bounds (active key-delay minimum 1 ms, backspace interval minimum 1 ms). Warp, Lightspeed, and 10,000 WPM targets are feasible for minute-scale text on typical inputs; the plan card reports the feasible range for the current text.
- **Duration mode (`duration`):** editable total duration in `mm:ss`; unpinned operations are scaled by one common factor, and the feasible minimum/maximum range is shown.
- **Keyboard lock toggle:** visible checkbox **Block keys while running** (`lock-keyboard-input`), bound to `timing.lockKeyboard`, default on for every preset and `DEFAULT_TIMING`; editing timing switches the preset to Custom. Hint copy explains keys are blocked while running and Alt+Shift+X stops (or that typing after countdown stops the session when off).
- **Editable fundamentals (in `Randomness & pauses` disclosure):** countdown seconds (0–15), mistake rate per 100 input characters, rewind rate per 100 input words, pause scale (0.25–2).
- **Advanced numeric fields and ranges (in `Advanced timing` disclosure):** active key-delay bounds, backspace interval, detection delay, comma/sentence/paragraph/distraction pauses, distraction rate, rhythm variation, punctuation slowdown, immediate-correction ratio.
- **Seed (in `Seed` disclosure):** editable deterministic numeric seed with reroll.
- **Timeline (in `Timeline` disclosure):** per-event toggles, per-pause pin overrides with individual reset, live preview of event counts and warnings.
- **Live speed trim:** 0.5x–2.0x while countdown, active, or paused; scales delays that have not yet elapsed (the un-elapsed remainder of the current unpinned wait and later unpinned waits); pinned waits are never scaled.
- **Preview and errors:** compact plan card showing ETA including countdown, active WPM, mistakes/rewinds, character/word/step counts, and feasibility, plus inline warnings and a visible error banner for invalid text or timing.
- **Compact warm-neutral visual design:** light palette (`#f4efe7` page, `#fffdf9` surface, `#2b2622` ink, single terracotta accent `#bc4f2b`, green `#3f6f54`, amber `#c1872a`, danger `#b5453a`), no external fonts or images. Slim topbar with logo, Typegait, and a `Local only` chip; primary cards Text → Pace → Plan → Timeline → dock; secondary controls tucked into disclosures while every required test id stays reachable.
- **Transport dock:** compact status pill, target/lock chips (`keys blocked` when locked), countdown or progress bar, live speed trim while live, status message, and buttons **Start**, **Pause**/**Continue**, **Stop**. The pause control is enabled during countdown, active, and paused and reads **Continue** whenever paused. After a resumable safety-guard abort the dock shows **Continue** (`resume-button`) next to Start.
- **Live-session minimal mode:** while the phase is `countdown`, `active`, or `paused`, the root gets `data-live="true"`: the topbar and workspace (text, settings, plan, timeline) are hidden and only the small progress/transport box is shown. Terminal phases restore the full panel.
- Required test ids are listed in [CONTRACTS.md](CONTRACTS.md).

### 4.3 Safety and execution (`src/content`)

- Programmatic injection with idempotent initialization.
- HUD rendered in an open shadow root on host `#typegait-hud-host`: a 252px warm-neutral progress box with status (`hud-status`), thin progress bar (`hud-progress`), one short detail line (`hud-detail`), Pause/Continue (`hud-pause`), Continue after resumable abort (`hud-resume`), Stop (`hud-stop`), and post-session Dismiss (`hud-dismiss`). Panel attributes `data-phase`, `data-keyboard-lock="on|off"`, and `data-reason-code`; the status gains a ` · keys locked` suffix while lock is active. Paused HUD controls read **Continue**.
- Editable countdown, followed by atomic target capture and eligibility validation. Capture/preflight rejection ends in phase `error` with zero edits; existing content is allowed and preserved.
- Countdown pause freezes the remaining countdown before any lock and reports it in `SessionState.countdownRemainingMs`; Continue restarts the countdown from that remainder. Active pause freezes the remaining wait over the locked field; Continue resumes it with guards still armed.
- Exact-field lock, guard checks, abort handling, and strict whole-field read-back verification (`prefix + typedSegment + suffix`; email: whole value only).
- **Keyboard lock:** while a running phase (countdown, active, paused) uses a plan with `timing.lockKeyboard === true`, a window capture `keydown` listener cancels trusted physical keys (`preventDefault`, stop propagation, immediate propagation) so they never reach the page or locked field, without aborting the session. Untrusted/synthetic events, pure modifier keys, HUD-originated events, and the extension command combos Alt+Shift+P / Alt+Shift+X pass through so explicit controls still work. When `lockKeyboard` is false, trusted non-modifier typing keys during a locked phase trigger `abortWithRecovery('input-detected', 'Keyboard input detected')` as before.
- **Explicit Continue after a resumable guard abort:** guard-originated aborts (`focus-change`, `selection-moved`, `input-detected`, `verification-failed`, `target-readonly`, `lock-lost`) retain a recovery snapshot (plan, ops, cursor, locked target, adapter, expected state, metrics, elapsed time, speed factor). `SessionState.resumable` is true only for these aborts. `TG_RESUME` (from the panel's `resume-button` or the HUD's `hud-resume`, never automatic) restores the refs and runs `guardLock()` to re-verify connection, visibility, editability, focus, exact expected value, and expected caret/selection. On success it builds a fresh `TimingScheduler` at the preserved speed factor, bumps the generation, reattaches safety listeners, sets phase `active`, emits state, and runs the remaining ops from `currentOpIndex`. On failure it clears the recovery snapshot and live plan/target refs, keeps phase `aborted`, sets `reasonCode`/`message`, emits state, and returns an error result; no edit occurs.
- State sequencing: every emitted `SessionState` carries a monotonic per-controller `stateSeq`; `resumable` and `keyboardLocked` are emitted, and the side panel accepts strictly newer sequenced states for HUD-initiated Continue/refusal after a resumable abort while rejecting stale/equal-seq or foreign-session states.
- Live speed changes scale delays that have not yet elapsed (un-elapsed remainder of the current unpinned wait and later waits) and never pinned waits.
- Full design in [SAFETY.md](SAFETY.md).

### 4.4 Extension shell (`src/background`, manifest)

- Opens the side panel when the toolbar action is clicked.
- Routes `toggle-pause` (Alt+Shift+P) and `abort-session` (Alt+Shift+X) commands to the registered active-session tab when one is registered, falling back to the active tab otherwise.
- Watches tab activation, tab removal, tab load, and window focus loss while a session record exists in `chrome.storage.session`, aborting the locked tab and broadcasting `TG_EXTERNAL_ABORT` to extension pages.
- Minimal permissions; no network; no page-content storage. Manifest description presents private, local-only typing into one locked field with human-like timing, pauses, and corrections up to 10,000 WPM. See [ADR-0004](ADR/0004-extension-permissions-and-privacy.md).

## 5. Architecture

Detailed architecture is in [ARCHITECTURE.md](ARCHITECTURE.md). Summary:

```text
Side panel (Preact + core engine)
    | generates Plan, validates preview, sends TG_ARM / TG_TOGGLE_PAUSE / TG_RESUME / TG_SET_SPEED / TG_ABORT
    v
Background service worker (supervisor, action, commands)
    | watches tab/window events via chrome.storage.session record
    | routes pause/abort to the registered session tab first
    v
Content script in the page (isolated world)
    | HUD in open shadow root, session controller, keyboard lock, guards, adapters, resume snapshot
    v
One locked DOM field (input / textarea / plain contenteditable)
    ^
    | TG_STATE (throttled progress, immediate phase changes, stateSeq/resumable/keyboardLocked) and abort status
    +--> side panel and extension pages
```

- Planning runs in the side panel via the pure core; the resulting `Plan` travels in `TG_ARM`.
- The content script is the only context that edits page DOM. It owns the state machine, timers, guards, keyboard-lock listener, adapters, recovery snapshot, and verification.
- The background service worker never touches page DOM. It supervises session-level hazards and routes commands.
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
- `activeWpm = (chars / 5) / (activeDelayMs / 60000)`; `wallWpm = (chars / 5) / (totalDelayMs / 60000)`.
- `stats.mistakes` and `stats.rewinds` count enabled events only.
- Feasibility range (`feasibleMinMs`, `feasibleMaxMs`) is returned in both modes.

**Sampling and solver rules.**

- Target WPM validates 10–10,000 (`WPM_MIN`/`WPM_MAX`). Built-in presets declare `careful`, `average` (= `DEFAULT_TIMING`), `casual`, `fast`, `turbo`, `warp`, `lightspeed`, `distracted`; the panel lists them slowest to fastest plus Custom.
- `sampleTypeDelayMs` samples a lognormal factor `clamp(exp(sigma * z), 0.25, 4)` where `sigma = 0.14 + 0.46 * rhythmVariation`, applies character-class weight, punctuation slowdown, and role factor, and with probability `0.06 + 0.16 * rhythmVariation` multiplies by an extra hesitation `1.25 + 0.7 * rng.next()`. All samples are deterministic in `(seed, opId, atom, role, timing)`.
- `wpm` mode: unpinned active ops are solved by water-filling (`allocate`) so active typing time matches `targetWpm`'s budget above lower bounds (active key delay lower bound 1 ms, backspace interval lower bound 1 ms), respecting per-entry caps and keeping each delay proportional to its sampled raw value. If the target cannot be reached, return the closest feasible plan, set `stats.feasible = false`, and provide `infeasibleReason`.
- `duration` mode: unpinned ops are scaled by one common factor to hit `targetDurationMs` (the total typing schedule excluding countdown), subject to each op category's bounds. If impossible, return the closest feasible plan with `feasible = false` and report the feasible range.
- Pins always override solved delays and are respected exactly.
- Live speed trim is applied at execution time by the content script. Delays that have not yet elapsed are scaled: the remaining un-elapsed portion of the current unpinned wait and every later unpinned wait. Pinned waits are tracked in real time and are never scaled. The UI range is 0.5x–2.0x; the scheduler clamps factors to that range.

## 7. Safety model

Full detail is in [SAFETY.md](SAFETY.md). Summary:

- Exact DOM field lock is mandatory; there is no unsafe or any-field mode.
- At countdown end the focused element is captured. Eligible targets are supported, editable, visible, non-password fields with a verifiable collapsed caret (`selectionStart === selectionEnd` for normal inputs and textareas; inside and collapsed for `contenteditable`). Existing content is allowed and preserved: typing inserts at the locked caret, and the expected state is `prefix + typedSegment + suffix` (email: whole value only, `UNKNOWN_CARET = -1`, native editing commands only). Capture or preflight rejections end in phase `error` with zero edits, using `unsupported-target` for password fields, unsupported input types or elements, nested/rich/multiline or unverifiable `contenteditable`, newline-incompatible plans, `maxLength` overflow, and unreadable input/textarea selection endpoints; `target-readonly` for disabled or read-only targets; `selection-moved` for non-collapsed selections or unverifiable `contenteditable` carets. Runtime aborts after lock end in phase `aborted`.
- Before and after every wait, the controller re-checks that the page is visible, the tab/window has not changed, the target is still connected, editable, visible, and focused, and the caret/selection is exactly where the plan expects.
- Every edit is applied through the adapter and read back synchronously; any mismatch aborts with `verification-failed`. For normal inputs, textareas, and `contenteditable`, adapters attempt a native editing command and, only if the field state is still unchanged, a synthetic fallback that dispatches an input event. Textarea line breaks skip the native command and use the verified fallback directly; email inputs use native commands only and require exactly one atom inserted or deleted structurally. Each attempt is verified and a mismatch is never forced or retried.
- Physical or unexpected typing, paste, or drop triggers an abort when keyboard lock is off; page navigation, hidden page, and tab/window changes trigger an abort via in-page listeners and the background supervisor.
- Keyboard lock (`lockKeyboard`, default on) blocks physical key presses in the page from reaching the page or locked field during countdown, active typing, and pause instead of aborting, while leaving explicit stop/emergency shortcuts, HUD controls, and extension combos usable. It operates at the page content-script layer only: browser- and OS-level shortcuts, keys sent while browser UI has focus, page listeners registered earlier in the capture phase, and non-keyboard input channels are outside its interception and remain guarded by aborts.
- Pausing during the countdown (before lock) freezes the remaining countdown; Continue restarts it with no field locked yet. Pausing while active freezes the remaining wait with the target still locked and guards still active; Continue resumes. Guards, visibility, navigation, and supervisor aborts still apply while paused.
- All aborts and capture/preflight errors are terminal, with no automatic resume, retarget, or retry. The single deliberate exception to immediate termination is explicit user **Continue** after a resumable safety-guard abort: it is offered only for guard-originated aborts, never automatic, re-verifies the exact same locked field (connected, visible, editable, focused, exact expected value, expected caret/selection), resumes remaining ops from `currentOpIndex`, and on any mismatch stays aborted, clears the recovery snapshot, and makes no edit. User Stop, emergency/external/supervisor aborts, capture errors, navigation, hidden-page aborts, and completion are not resumable.
- All abort reason codes live in `src/shared/messages.ts`: `user`, `lock-lost`, `focus-change`, `target-gone`, `target-readonly`, `selection-moved`, `navigation`, `visibility-hidden`, `input-detected`, `unsupported-target`, `verification-failed`, `tab-or-window-changed`, `timeout`, `error`, `external`.

## 8. Milestones and status

Status as of 2026-12-25 after local verification. `[x]` means implemented and verified as recorded in [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md), within the scope notes below. Scope limits in [COMPATIBILITY.md](COMPATIBILITY.md) still apply.

- [x] **Planning and design** - product plan, naming decision, safety default, Timing Studio design, ADRs, and frozen contracts.
- [x] **Repository bootstrap** - repository initialized locally on `main`, private remote configured, and commits pushed.
- [x] **Core engine** - implemented (engine 1.2.0); 117 Vitest core tests pass, including fast-target feasibility at 350, 1,000, 2,000, 6,000, and 10,000 WPM, the Turbo/Warp/Lightspeed presets, human jitter distribution, and variance retention at high speed.
- [x] **Content script, DOM adapters, lock and safety** - implemented; 192 Vitest/jsdom content tests pass, including countdown pause/Continue, HUD Continue labels and progress box, keyboard lock on/off, resumable guard abort and Continue success/refusal, state sequencing, and cleanup.
- [x] **Side panel UI and Timing Studio** - compact warm-neutral panel with log speed slider (10–10,000 WPM), slow-to-fast presets, lock toggle, disclosure-based secondary controls, plan card, live-session minimal progress box, and Continue-aware dock; 19 side-panel unit tests pass, and the UI flow is exercised through the Playwright browser suite.
- [x] **Background supervisor, build, packaging, and test scaffolding** - implemented; 23 background tests pass, including session-tab-first command routing, and typecheck, build, and package succeed.
- [x] **End-to-end verification in a Playwright Chromium browser** - 23 tests pass across 5 spec files against the built unpacked extension for the fixture scope listed in section 11, including Lightspeed 6,000 WPM and 10,000 WPM exact typing, keyboard lock on/off, Continue success and safe refusals, and live minimal UI collapse/restore. The full compatibility matrix is not exhausted by E2E.
- [x] **Packaging and private publish** - `npm run package` produces a zip; `main` is pushed to the private remote. The extension is not published to a browser store.

| Workstream | Status | Observed exit condition |
| --- | --- | --- |
| Planning and contracts | Complete | Plan, safety, architecture, ADRs, `CONTRACTS.md`, and `REQUESTS.md` written. |
| Repository bootstrap | Complete | Local `main` branch, ignore rules, and private remote in place. |
| Core engine | Complete | Frozen API (engine 1.2.0) implemented; 117 Vitest tests cover exact replay, determinism, pins, toggles, Unicode, jitter, variance-preserving solver, fast targets to 10,000 WPM, and presets. |
| Content script and safety | Complete | 192 Vitest/jsdom tests cover adapters, capture/preflight, guards, abort codes, scheduler, pause/Continue including countdown pause, keyboard lock, resume/refusal, state sequencing, HUD, and cleanup. |
| Side panel UI | Complete | All required controls and test ids present and reachable; warm-neutral compact panel, slow-to-fast presets with log speed slider, lock toggle, disclosures, plan card, timeline, live minimal mode, dock, and session flow exercised in Playwright E2E plus 19 side-panel unit tests. |
| Background and infrastructure | Complete | 23 Vitest tests cover supervisor behavior and session-tab-first command routing; manifest, build, verify, and package scripts run successfully. |
| E2E verification | Complete for fixture scope | 23 Playwright tests in 5 files load `dist/` in Chromium and exercise exact typing (clean, mistakes/rewinds, existing content at a mid-field caret, Warp 1,000 WPM, custom 2,000 WPM, Lightspeed 6,000 WPM, 10,000 WPM ceiling), textarea newlines, contenteditable, HUD pause/Continue, side-panel Pause/Continue, countdown pause/Continue, HUD Stop, focus-change and tab-switch aborts, live speed trim, capture rejections in phase `error` with clean re-arm, keyboard lock on/off, Continue success/refusals, minimal live UI collapse/restore, and smoke checks. |
| Packaging and publish | Complete (private repo) | `release/typegait-0.2.0.zip` produced from `dist/`; changes pushed to the private remote. No store release. |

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
- Target WPM validates 10–10,000; minute-scale plans at 350, 1,000, 2,000, 6,000, and 10,000 WPM are feasible on typical text; presets include Turbo 350, Warp 1,000, and Lightspeed 6,000; `DEFAULT_TIMING` still equals `average`; `lockKeyboard` must be boolean and defaults to true everywhere.
- Per-keystroke delays at 1,000–10,000 WPM retain distinct random variation and occasional outliers instead of collapsing to a uniform floor; the jitter is deterministic per seed.
- Pinned delays survive solving and retiming exactly and are excluded from the solve.
- Stats formulas match the contract; mistake/rewind counts include enabled events only.

**Side panel**

- Every timing control is editable, including speed/duration modes, countdown, rates, pause scale, advanced ranges, seed, keyboard-lock toggle, and live speed trim; secondary controls live in disclosures but remain reachable.
- Required `data-testid` attributes from `CONTRACTS.md` are present (including `lock-keyboard-input`, `resume-button`, `hud-resume` on the HUD side).
- Text and timing errors appear in `error-banner`; the plan card shows ETA, active WPM, mistakes/rewinds, progress/step context, warnings, and feasibility.
- Live speed trim is accepted while countdown, active, or paused and sends `TG_SET_SPEED`.
- Pause/Continue is consistent across the panel dock, HUD, and shortcut: paused controls read **Continue**; Pause works during countdown (before lock) and active typing, freezing the remaining countdown or wait, and Continue resumes it; `TG_STATE` and `TG_EXTERNAL_ABORT` update the status and mark terminal sessions.
- During countdown, active, and paused phases the root sets `data-live="true"` and shows only the small progress/transport box; terminal phases restore the full panel.
- After a resumable safety-guard abort, `resume-button` appears only when `phase === 'aborted'` and `state.resumable === true`; clicking sends `TG_RESUME` and the panel handles HUD-initiated Continue/refusal through sequenced state updates.
- No pasted text is written to storage, logs, or network.

**Content script and safety**

- Injection is idempotent; repeated injection does not duplicate HUD or listeners.
- HUD is inside the open shadow root under `#typegait-hud-host` with `hud-status`, `hud-progress`, `hud-detail`, `hud-pause`, `hud-resume`, `hud-stop`, and `hud-dismiss`; panel attributes `data-phase`, `data-keyboard-lock`, `data-reason-code` reflect state.
- Countdown, then capture of `document.activeElement`; eligible supported, editable, visible, non-password `input`, `textarea`, and plain inline single-line `contenteditable` targets with a verifiable collapsed caret are locked. Existing content is allowed and preserved around the locked caret. Password, non-editable, unsupported, non-collapsed-selection, rich/nested/multiline `contenteditable`, newline-incompatible, and `maxLength`-overflow targets are rejected in phase `error` with zero edits, using `unsupported-target`, `target-readonly`, or `selection-moved` as applicable.
- Newlines are rejected before any edit on single-line inputs and `contenteditable`; `textarea` supports newlines.
- Each kill switch (focus loss, selection/caret drift, target removal, hidden target, tab/window change, navigation, hidden page, unexpected or physical typing when lock is off, verification mismatch, timeout) produces a hard runtime abort with the matching reason code and no further edits.
- Keyboard lock blocks trusted physical keydowns in capture phase without aborting while running when `lockKeyboard` is true, while extension combos, modifiers, HUD controls, and Stop continue working; with `lockKeyboard` false, typing during a locked phase aborts with `input-detected`.
- Pause/Continue freezes and continues the remaining countdown (before lock) or remaining wait (over the locked field). Live speed trim scales the un-elapsed remainder of the current unpinned wait and all later unpinned waits; pinned waits stay in real time.
- After a resumable guard abort, `SessionState.resumable` is true, the panel/HUD expose only explicit Continue, and `TG_RESUME` re-verifies the exact locked field (connected, visible, editable, focused, expected value, expected caret/selection) before resuming from `currentOpIndex`. A failed re-verification leaves phase `aborted`, clears the snapshot, reports the reason, and performs no edits. Non-guard aborts and completion never set `resumable`.
- Completed sessions leave the typed segment equal to normalized input text at the locked caret and the whole field equal to its captured initial prefix + pasted text + captured suffix (an empty field equals the normalized input text exactly). Email inputs verify the whole value only.
- After any abort or completion, listeners and HUD are cleaned up, no automatic continuation occurs, and a new session requires a new `TG_ARM`; only an explicit `TG_RESUME` on a resumable abort reuses the saved snapshot.
- `contenteditable` and framework-controlled fields that reject or alter edits end in `verification-failed` and never in silent corruption.

**Background and extension shell**

- Clicking the action opens the side panel.
- Pause/continue and abort commands route to the registered active-session tab first (falling back to the active tab); tab activation, tab removal, tab load, and window focus loss abort a registered session and broadcast `TG_EXTERNAL_ABORT`.
- `chrome.storage.session` holds only `typegait.activeSession` with `{ tabId, windowId, sessionId }` while a session is registered.
- Manifest requests only the planned permissions and host permissions; no network calls or remote code exist.

**Build and release**

- `npm run verify` (typecheck, unit tests, build) passes before a release candidate is declared.
- `npm run build` produces a `dist/` directory that loads unpacked in Chromium with no manifest errors.
- `npm run test:e2e` passes against the built extension.
- `npm run package` produces a zip under `release/` from `dist/`, named for the manifest version (`release/typegait-0.2.0.zip` for this release).
- Extension version `0.2.0` is synchronized across `package.json`, `package-lock.json`, `public/manifest.json`, the release zip, and the docs; engine/algorithm versions (`1.2.0`) remain separate. `package.json` declares Node.js `>=20`.

## 10. Performance targets

These are engineering targets, not production benchmarks. The core test suite includes a 10,000-character generation smoke threshold and high-speed jitter tests; the tighter values in this table remain targets for future measurement.

| Area | Target | Notes |
| --- | --- | --- |
| Plan preview | 2,000-character text regenerates within 50 ms typical | Debounce may be used for larger inputs. |
| Plan generation | 10,000 characters within 250 ms; 50,000 characters within 1.5 s | Desktop hardware; measured by core tests/benchmarks. |
| Replay validation | 50,000-character plan validates within 150 ms | Validation should be linear in operation count. |
| Per-operation overhead | Guard + edit + read-back within 2 ms typical for normal fields | At the 50,000-character limit, target under 10 ms per operation. |
| Timer accuracy | Wake close to scheduled op time; no hard real-time guarantee | Browser timers may drift or be delayed under load. At human-scale speeds delays are tens to hundreds of milliseconds; at Warp/Lightspeed and 10,000 WPM per-key delays are around the 1 ms floor, where timer jitter dominates pacing but exactness verification is unaffected. |
| UI responsiveness | Controls acknowledge input within 100 ms for typical texts | Heavy work is deferred or debounced; no text persistence. |
| Session cleanup | HUD, listeners, and session record released immediately on terminal phase | Measured by leak/listener tests. |
| Package size | Small single zip; Preact only UI dependency; no source maps required at runtime | Observed: 69.2 KB zip. |

## 11. Testing strategy

Test layers implemented in the repository are listed below. Observed local results are recorded in [DEVLOG.md](DEVLOG.md) and [REQUESTS.md](REQUESTS.md); coverage limits are noted in [COMPATIBILITY.md](COMPATIBILITY.md).

1. **Core unit and property tests (Vitest).** Normalization, stats, deterministic generation, seed variation, event toggling stability, pins, solver clamping/water-filling and feasibility in both modes, fast targets (350/1,000/2,000/6,000/10,000 WPM), human jitter variance retention at high speed, profile presets, exact replay, `validatePlan` rejection cases, grapheme handling (emoji, ZWJ, combining marks), and boundary inputs (empty text, whitespace-only, tabs, trailing newline, 50,000 chars). Implemented: 117 tests in 4 files.
2. **Adapter and controller tests (Vitest + jsdom, fake timers).** Eligibility matrix and capture/preflight `error` phase; append/backspace, caret handling, and whole-field expected-state (`prefix + typedSegment + suffix`) verification for input, textarea, and contenteditable; existing-content preservation; email value-only tracking, native-only edits, and structural insertion/deletion checks; aria-disabled, disabled, and read-only rejection; countdown and capture; pause/Continue during countdown and active typing; every guard and abort reason code; keyboard lock on/off interception; resumable guard abort with Continue success and safe refusals; state sequencing; speed trim semantics; no auto-resume; cleanup; HUD test ids, progress box attributes, Continue/Resume controls; newline and `maxLength` rejection. Implemented: 192 tests in 7 files.
3. **Side panel tests.** 19 Vitest unit tests cover status/progress copy, incoming state sequencing guard, defensive `TG_STATE` parsing (`resumable`, `keyboardLocked`, `stateSeq`), and timing draft parsing. The UI flow is exercised through the Playwright browser E2E suite: rendering and editing timing controls, presets and speed range, lock toggle, plan summary and feasibility display, timeline toggles/pins, error banner, transport controls including Pause/Continue and Continue after abort, live speed trim, minimal live mode, and status rendering.
4. **Background tests.** Mocked `chrome` APIs for action click, session-tab-first command routing with active-tab fallback, session record lifecycle, tab activation/removal/update, window focus loss, `TG_EXTERNAL_ABORT` broadcast, and absence of network or content storage. Implemented: 23 tests in 1 file.
5. **End-to-end tests (Playwright).** Build `dist/`, launch Chromium with the unpacked extension, and drive a fixture page. Implemented: 23 tests in 5 spec files covering the service worker and side panel smoke path; exact typing into a text input clean, with mistakes/rewinds enabled, around existing content at a mid-field collapsed caret, at Warp 1,000 WPM, at custom 2,000 WPM, at Lightspeed 6,000 WPM, and at the 10,000 WPM ceiling; multiline textarea; plain single-line contenteditable; HUD pause/Continue; side-panel Pause/Continue while the panel tab is in the background; countdown pause and Continue before any lock; focus-change abort; HUD Stop abort; capture rejection in phase `error` with zero edits for a password field (followed by re-arm), unsupported input type, non-editable element, and a newline plan on a single-line input; live speed trim applied through the UI and reflected in the HUD with reset after completion; tab-switch abort through the background supervisor; keyboard lock on (blocked keys during countdown, active, paused; HUD pause/resume/stop still work; Stop not resumable) and off (typing aborts); Continue after a focus-change abort via HUD completing the exact remaining text; Continue refusal when focus was not restored; Continue refusal when the locked value was modified; and live minimal panel collapse/restore. Adapter-level checks for email, non-input existing content, `maxLength`, controlled-input behavior, and the remaining background supervisor cases (tab close, window blur, navigation, worker restart) are covered by jsdom/unit/mocked-background tests rather than browser E2E; those browser-level matrix rows remain future expansion or manual checks.
6. **Manual hardening.** Try real pages where automation is permitted, verify password rejection, confirm browser chrome and browser/OS shortcuts are out of scope, and record known site failures in [COMPATIBILITY.md](COMPATIBILITY.md).
7. **Parity vectors (future-port groundwork).** Once the core stabilizes, generate deterministic test vectors: `{ text, timing, seed, disabledEventIds, pins }` mapped to expected ops, replay, stats, warnings, and error behavior, stamped with `ENGINE_VERSION` and `ALGORITHM_VERSION`. Any future Rust/WASM or native implementation must reproduce them exactly.

## 12. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Page scripts reject, reformat, or asynchronously mutate programmatic edits | Wrong or partial field content | Strict synchronous read-back after every edit; abort with `verification-failed`; document best-effort adapters; never force edits or retry. |
| Framework-controlled inputs (React/Vue) reject or ignore dispatched edits | Field text and framework state diverge | Dispatch realistic input events in the adapter; verify DOM after each edit; mark as best-effort; abort on divergence. |
| `contenteditable` markup varies (`div`, `br`, inline elements, rich editors) | Text extraction and caret placement differ | v0.2.0 accepts plain single-line contenteditable only; rejects newlines up front; verifies text and selection; abort on mismatch. |
| Timer throttling or tab backgrounding | Paused or bursty typing, wrong timing | Abort when the page becomes hidden; background supervisor aborts on tab/window changes; no typing continues while hidden. |
| Extreme-speed targets (Lightspeed 6,000, 10,000 WPM) collapse timing to the floor or become infeasible | Robotic pacing or unusable plan | Water-filling solver preserves sampled relative variance above lower bounds; feasibility range and reason are computed and shown before Start; E2E verifies exact completion at 6,000 and 10,000 WPM. |
| Physical key presses during a run corrupt the field or abort accidentally | Partial/wrong text or interrupted session | Keyboard-lock mode cancels trusted page keydowns during running phases without aborting; explicit Stop/emergency shortcuts and HUD stay usable; lock-off restores abort-on-typing; browser/OS-level limits documented. |
| Continue after a guard abort resumes against a changed field | Wrong caret/value or edits outside expected state | Recovery snapshot only for guard-originated aborts; explicit user action only; `guardLock()` re-verifies element identity, connectivity, visibility, editability, focus, expected value, and caret; any mismatch clears the snapshot and refuses with no edit; `stateSeq` blocks stale state resurrection. |
| Browser/OS shortcuts or non-keyboard input bypass page keyboard lock | Unexpected input reaches page or shortcut fires | Keyboard lock is documented as page-level only; unexpected input, focus, visibility, and navigation guards still abort; emergency shortcut remains intentionally available. |
| Countdown boundary ambiguity (focus changes near zero) | Typing into the wrong field | Capture happens once, at the countdown boundary, and validates eligibility before any edit; ambiguous or ineligible capture rejects with no edits. |
| Same-origin or cross-origin iframes, shadow DOM fields | User expects them to work | Explicitly unsupported in v0.2.0; documented in compatibility matrix; rejected targets cause no edits. |
| Very large inputs (up to 50,000 chars) slow planning or verification | UI stalls or per-op lag | Performance targets and benchmarks; full-string verification bounded by target per-op budget; debounce heavy preview; document practical limits. |
| MV3 service worker suspension while idle | Missed supervisor events | Content script owns the active session and timers; supervisor listeners are registered at top level; session record lives in `chrome.storage.session` and is rehydrated. |
| Broad `http`/`https` host permission concerns in review or user trust | Install friction or store review pushback | On-demand injection only via `scripting`, no network, no text persistence, minimal additional permissions, documented rationale in ADR-0004. |
| Pasted text leaks via logs, storage, errors, or timeline | Privacy breach | No text in storage; timeline labels never contain page data; no logging of field values; tests assert storage contains only the active session record. |
| Name collision or trademark issue | Rebrand or legal friction | Preliminary check found only an unrelated ASN.1 symbol; re-run a proper clearance check before public distribution; no trademark claims. |
| Playwright extension support constrains E2E | Gaps in browser-level coverage | Persistent Chromium context with the unpacked extension is implemented; current E2E covers the core fixture paths and primary kill switches, while remaining matrix rows are covered by jsdom/unit tests or documented manual checks. |
| User attempts password or secure fields | Policy and safety violation | Password fields are rejected at capture and never adapted; prominent disclaimer; no unsafe mode. |

## 13. Future roadmap

- **After v0.2.0 stabilization.** Expand browser E2E to the remaining compatibility fixtures, benchmark against performance targets, harden adapters on real pages, freeze parity vectors, and publish privately first.
- **Later browser releases.** Richer `contenteditable` (including controlled newlines), open shadow-root and same-origin iframe targets, optional user-defined per-site adapter notes, and Firefox port using WebExtension APIs. Exact-field lock and hard-abort rules remain mandatory.
- **Native desktop option.** Revisit a Tauri/Rust desktop app only if a concrete need appears for typing outside the browser. A native build would need its own safety model and permission story; it is not an extension of the browser extension's guarantees.
- **Rust/WASM core option.** Port the deterministic core behind the frozen API and validate against parity vectors before any switch. The TypeScript core remains the reference implementation until then.
- **Multi-field allowlists.** Only consider explicit, pre-declared ordered field sequences with per-field eligibility checks and hard aborts. Never as an any-field fallback.

## 14. Open contract follow-ups

The contract now covers existing-content handling (`prefix + typedSegment + suffix`), email value-only tracking with caret sentinel `-1`, capture/preflight rejection ending in phase `error` with zero edits, speed trim on the un-elapsed remainder and later unpinned waits, `TG_DISMISS_HUD` among side-panel sends, active session record encoding/restoration, countdown pause/Continue with `countdownRemainingMs`, session-tab-first command routing, keyboard-lock timing validation and running-phase interception, `lockKeyboard` defaults, `TG_RESUME` after resumable safety-guard aborts, `SessionState.resumable`/`keyboardLocked`/`stateSeq`, and side-panel acceptance of newer sequenced states after a terminal phase for HUD-initiated Continue/refusal. One detail remains descriptive rather than frozen:

1. **Reason strings versus reason codes.** `AbortMessage.reason` and `TG_EXTERNAL_ABORT.reason` are free-form strings. The background worker sends descriptive strings (for example `Active tab changed`, `Tab closed`, `Page navigated`, `Window lost focus`, `Emergency shortcut`), while `SessionState.reasonCode` is the typed `AbortReasonCode`. The content controller's `mapAbortMessage` maps an empty reason to `user` (or `external` when `external: true`); `user` to `user`; tab/window strings and patterns to `tab-or-window-changed`; navigation strings to `navigation`; hidden strings to `visibility-hidden`; `timeout` to `timeout`; and `Emergency shortcut`, `emergency`, `external`, or `external: true` to `external`, defaulting to `user`. This mapping is not frozen in `messages.ts` or `CONTRACTS.md`; the docs describe the current mapping and tests cover it.
