# Typegait Product and Build Plan

**Version:** v0.1.0 (implemented and locally verified)
**Status date:** 2026-12-24
**Scope of this document:** revised product, engineering, and release plan for the first deliverable: a Chromium Manifest V3 extension. It reflects the decisions recorded in the ADRs and the frozen interfaces in [CONTRACTS.md](CONTRACTS.md).

Verification results and their scope are recorded in [DEVLOG.md](DEVLOG.md). The extension has been verified locally; it has not been published to a browser store. See [Milestones and status](#8-milestones-and-status).

## 1. Vision and invariants

Typegait simulates human-paced typing into one explicitly chosen field. The user pastes text, tunes timing or speed, arms the session, clicks the target field during an editable countdown, and watches a single locked field receive typed text with pauses, typos, backspaces, corrections, and phrase rewinds. The finished text is identical to the pasted text.

The product is built around seven invariants:

1. **Exact typed segment and whole-field verification.** When a session completes, the typed segment inserted at the locked caret equals the normalized pasted text exactly, character for character, and the whole field equals its captured initial content with that text inserted (`prefix + pasted text + suffix`). For an initially empty field, the field equals the pasted text exactly. If exactness cannot be guaranteed and verified, the session aborts.
2. **One exact locked field.** A session targets exactly one DOM element, captured at the end of the countdown and locked before the first edit. There is no any-field mode and no unsafe mode.
3. **Hard abort, no recovery by automation.** Any lock, focus, selection, visibility, navigation, input, or verification violation terminates the session immediately. Typegait never auto-resumes into another field and never auto-retries. A new session requires an explicit re-arm.
4. **Determinism.** The same text, timing configuration, seed, event toggles, and pins produce the same plan. The core has no clock, randomness, DOM, or browser API dependencies.
5. **Local and private by construction.** No network access, no text persistence, no page-content storage, no remote code, and no analytics.
6. **Human-like pacing, not hard real time.** Timing is produced by a browser-timer scheduler plus synchronous per-edit checks. The target is plausible human pacing with bounded overhead, not real-time scheduling guarantees.
7. **Honest scope.** The Chromium extension is the only v0.1 deliverable. Native desktop and Firefox support are deferred, and no doc claims otherwise.

## 2. Users and UX flow

**Intended users.** People who need realistic typed input in fields they control or are authorized to automate: developers and QA engineers exercising form or editor behavior, and users demonstrating typing flows on their own pages. Use is limited to systems where automated input is permitted. Password and secure credential fields are never eligible.

**End-to-end flow.**

1. The user pins Typegait and clicks its toolbar icon. The side panel opens.
2. The user pastes text and either selects a profile (`casual`, `average`, `fast`, `careful`, `distracted`) or edits timing directly in the Timing Studio.
3. The side panel shows a plan summary: speed, wall time, feasibility warnings, event counts, and an editable timeline. Infeasible targets are surfaced before arming, with the feasible range.
4. The user clicks **Arm & Start**. The content script is injected into the active tab if it is not already present, and the session enters the countdown phase.
5. During the countdown, the user clicks the target field. The countdown is the window in which focus may still move freely.
6. When the countdown reaches zero, the focused element is captured and validated. If it is eligible (existing content is allowed when the caret is collapsed), it is locked and typing starts at the captured caret. If not, the session ends in phase `error` with the rejection's reason code and no edits.
7. While typing, the user can pause or resume, adjust live speed trim (0.5x-2.0x), or abort using the side panel, the in-page HUD, or the keyboard commands Alt+Shift+P and Alt+Shift+X.
8. On success, the typed segment equals the pasted text and the whole field equals its captured initial content with that text inserted at the locked caret (an empty field contains the pasted text exactly). On abort, the session ends, partial text already applied remains in the field, and the user must fix it and re-arm.

## 3. Scope

### 3.1 In scope for Chromium v0.1

- Chromium Manifest V3 extension for Chrome and Chromium-based Edge.
- Side panel UI built with Preact and TypeScript, bundled to `dist/sidepanel.js`.
- Pure deterministic TypeScript planning engine in `src/core`.
- Programmatically injected content script with idempotent initialization, an in-page HUD in an open shadow root, countdown capture, exact-field lock, guards, DOM adapters, and read-back verification.
- Target adapters: `<input>` types `text`, `search`, `email`, `url`, `tel`; `<textarea>`; plain `contenteditable`.
- Background service worker supervising the active session across tab and window changes, opening the side panel from the action, and routing keyboard commands.
- Timing Studio, profiles, deterministic seed, timeline event toggles, per-pause pins with reset, and live speed trim.
- Build, unit test, E2E test, verification, and packaging scripts declared in `package.json`.
- Documentation: plan, safety, architecture, compatibility, ADRs, and engineering log.

### 3.2 Deferred or out of scope

| Item | Status | Notes |
| --- | --- | --- |
| Native desktop app (Tauri/Rust) | Deferred | Not part of v0.1. No native app exists. |
| Rust/WASM core | Deferred | v0.1 core is pure TypeScript. Any future port must pass shared parity vectors. See [ADR-0002](ADR/0002-browser-first-typescript-core.md). |
| Firefox extension | Deferred | Not implemented or tested. A future port would need WebExtension API adjustments (for example `sidebarAction`). |
| Canvas-based editors and custom-rendered editors | Out of scope | Not DOM-editable fields; unsupported. |
| Iframe targets (same-origin or cross-origin) | Deferred | v0.1 injects into the top frame only. |
| Target fields inside shadow roots | Deferred | Only Typegait's own HUD uses an open shadow root in v0.1. |
| Multi-field allowlists or queued targets | Deferred | One session locks exactly one field. |
| Rich multiline `contenteditable` | Deferred | v1 rejects newlines on `contenteditable`. |
| Any-field or unsafe mode | Rejected, not deferred | Contradicts the safety default. See [ADR-0003](ADR/0003-exact-field-lock-safety-default.md). |
| Auto-resume, auto-retarget, auto-retry | Rejected | A new session always requires explicit re-arm. |
| Accounts, sync, cloud planning, analytics | Out of scope | Product is fully local and offline. |
| Mobile browsers | Out of scope | Chromium desktop extension only. |

## 4. Feature specification

### 4.1 Core planning engine (`src/core`)

- Public API frozen in [CONTRACTS.md](CONTRACTS.md): `ENGINE_VERSION`, `ALGORITHM_VERSION`, `MAX_INPUT_CHARS` (50,000), `DEFAULT_TIMING`, `PROFILE_PRESETS`, `normalizeInput`, `countTextStats`, `getTimingIssues`, `generatePlan`, `replayPlan`, `validatePlan`.
- Input normalization: CRLF and CR become LF; NUL is rejected; every other character is preserved (including tabs, non-ASCII, combining marks, emoji, and whitespace-only text).
- Grapheme-aware typing and backspacing. Backspace only occurs inside safe ASCII printable runs and never crosses a line break, tab, non-ASCII grapheme, or non-ASCII character.
- Deterministic seeded plan generation for mistakes, rewinds, pauses, and jitter. No `Date`, `Math.random`, timers, DOM, or Chrome APIs.
- Pause kinds: `comma`, `sentence`, `paragraph`, `distraction`, and `notice`. Structural pauses are anchored to target positions; a `notice` pause marks the start of a mistake correction or phrase rewind and samples `detectionDelayMs` (times `pauseScale`).
- Stable event ids and semantic pause anchors so toggling unrelated events does not rename pause ids or reshuffle which mistakes/rewinds are selected.

### 4.2 Timing Studio (side panel)

- **Profiles:** `casual`, `average`, `fast`, `careful`, `distracted`, plus `custom`.
- **Speed mode (`wpm`):** editable target WPM; active typing time is solved to hit it within bounds.
- **Duration mode (`duration`):** editable total duration in `mm:ss`; unpinned operations are scaled by one common factor, and the feasible minimum/maximum range is shown.
- **Editable fundamentals:** countdown seconds, mistake rate per 100 input characters, rewind rate per 100 input words, pause scale.
- **Advanced numeric fields and ranges:** active key-delay bounds, backspace interval, detection delay, comma/sentence/paragraph/distraction pauses, distraction rate, rhythm variation, punctuation slowdown, immediate-correction ratio.
- **Timeline and overrides:** per-event toggles, per-pause pin overrides with individual reset, live preview of event counts and warnings.
- **Deterministic seed:** editable numeric seed passed to the engine.
- **Live speed trim:** 0.5x-2.0x while countdown, active, or paused; scales delays that have not yet elapsed (the un-elapsed remainder of the current unpinned wait and later unpinned waits); pinned waits are never scaled.
- **Preview and errors:** plan summary (active WPM, wall WPM, active/wall time, mistake/rewind counts, feasibility) and a visible error banner for invalid text or timing.
- **Transport:** Arm & Start, Pause/Resume, Stop & Release, and status pill reflecting `countdown`, `active`, `paused`, `completed`, `aborted`, or `error`.
- Required test ids are listed in [CONTRACTS.md](CONTRACTS.md).

### 4.3 Safety and execution (`src/content`)

- Programmatic injection with idempotent initialization.
- HUD rendered in an open shadow root on host `#typegait-hud-host`, with status, pause/resume, and Stop controls (`hud-status`, `hud-pause`, `hud-stop`).
- Editable countdown, followed by atomic target capture and eligibility validation. Capture/preflight rejection ends in phase `error` with zero edits; existing content is allowed and preserved.
- Exact-field lock, guard checks, abort handling, and strict whole-field read-back verification (`prefix + typedSegment + suffix`; email: whole value only).
- Pause/resume freezes and resumes remaining delay; live speed changes scale delays that have not yet elapsed (un-elapsed remainder of the current unpinned wait and later waits) and never pinned waits.
- Full design in [SAFETY.md](SAFETY.md).

### 4.4 Extension shell (`src/background`, manifest)

- Opens the side panel when the toolbar action is clicked.
- Routes `toggle-pause` and `abort-session` commands to the active tab.
- Watches tab activation, tab removal, tab load, and window focus loss while a session record exists in `chrome.storage.session`, aborting the locked tab and broadcasting `TG_EXTERNAL_ABORT` to extension pages.
- Minimal permissions; no network; no page-content storage. See [ADR-0004](ADR/0004-extension-permissions-and-privacy.md).

## 5. Architecture

Detailed architecture is in [ARCHITECTURE.md](ARCHITECTURE.md). Summary:

```text
Side panel (Preact + core engine)
    | generates Plan, validates preview, sends TG_ARM / controls
    v
Background service worker (supervisor, action, commands)
    | watches tab/window events via chrome.storage.session record
    | routes pause/abort to the locked tab
    v
Content script in the page (isolated world)
    | HUD in open shadow root, session controller, guards, adapters
    v
One locked DOM field (input / textarea / plain contenteditable)
    ^
    | TG_STATE (throttled progress, immediate phase changes) and abort status
    +--> side panel and extension pages
```

- Planning runs in the side panel via the pure core; the resulting `Plan` travels in `TG_ARM`.
- The content script is the only context that edits page DOM. It owns the state machine, timers, guards, adapters, and verification.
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

**Solver rules.**

- `wpm` mode: unpinned active ops are scaled so active time matches `targetWpm`, subject to clamp bounds. If the target cannot be reached, return the closest feasible plan, set `stats.feasible = false`, and provide `infeasibleReason`.
- `duration` mode: unpinned ops are scaled by one common factor to hit `targetDurationMs` (the total typing schedule excluding countdown), subject to each op category's bounds. If impossible, return the closest feasible plan with `feasible = false` and report the feasible range.
- Pins always override solved delays and are respected exactly.
- Live speed trim is applied at execution time by the content script. Delays that have not yet elapsed are scaled: the remaining un-elapsed portion of the current unpinned wait and every later unpinned wait. Pinned waits are tracked in real time and are never scaled. The UI range is 0.5x-2.0x; the scheduler clamps factors to that range.

## 7. Safety model

Full detail is in [SAFETY.md](SAFETY.md). Summary:

- Exact DOM field lock is mandatory; there is no unsafe or any-field mode.
- At countdown end the focused element is captured. Eligible targets are supported, editable, visible, non-password fields with a verifiable collapsed caret (`selectionStart === selectionEnd` for normal inputs and textareas; inside and collapsed for `contenteditable`). Existing content is allowed and preserved: typing inserts at the locked caret, and the expected state is `prefix + typedSegment + suffix` (email: whole value only, `UNKNOWN_CARET = -1`, native editing commands only). Capture or preflight rejections end in phase `error` with zero edits, using `unsupported-target` for password fields, unsupported input types or elements, nested/rich/multiline or unverifiable `contenteditable`, newline-incompatible plans, `maxLength` overflow, and unreadable input/textarea selection endpoints; `target-readonly` for disabled or read-only targets; `selection-moved` for non-collapsed selections or unverifiable `contenteditable` carets. Runtime aborts after lock end in phase `aborted`.
- Before and after every wait, the controller re-checks that the page is visible, the tab/window has not changed, the target is still connected, editable, visible, and focused, and the caret/selection is exactly where the plan expects.
- Every edit is applied through the adapter and read back synchronously; any mismatch aborts with `verification-failed`. For normal inputs, textareas, and `contenteditable`, adapters attempt a native editing command and, only if the field state is still unchanged, a synthetic fallback that dispatches an input event. Textarea line breaks skip the native command and use the verified fallback directly; email inputs use native commands only and require exactly one atom inserted or deleted structurally. Each attempt is verified and a mismatch is never forced or retried.
- Physical or unexpected typing, paste, or drop triggers an abort. Page navigation, hidden page, and tab/window changes trigger an abort via in-page listeners and the background supervisor.
- All aborts and capture/preflight errors are terminal. Typegait never auto-resumes into another field and never auto-retries. Re-arming is an explicit user action.
- All abort reason codes live in `src/shared/messages.ts`: `user`, `lock-lost`, `focus-change`, `target-gone`, `target-readonly`, `selection-moved`, `navigation`, `visibility-hidden`, `input-detected`, `unsupported-target`, `verification-failed`, `tab-or-window-changed`, `timeout`, `error`, `external`.

## 8. Milestones and status

Status as of 2026-12-24 after local verification. `[x]` means implemented and verified as recorded in [DEVLOG.md](DEVLOG.md), within the scope notes below. Scope limits in [COMPATIBILITY.md](COMPATIBILITY.md) still apply.

- [x] **Planning and design** - product plan, naming decision, safety default, Timing Studio design, ADRs, and frozen contracts.
- [x] **Repository bootstrap** - repository initialized locally on `main`, private remote configured, and commits pushed.
- [x] **Core engine** - implemented; 107 Vitest core tests pass.
- [x] **Content script, DOM adapters, lock and safety** - implemented; 179 Vitest/jsdom content tests pass.
- [x] **Side panel UI and Timing Studio** - implemented; exercised through the Playwright browser suite.
- [x] **Background supervisor, build, packaging, and test scaffolding** - implemented; 22 background tests pass, and typecheck, build, and package succeed.
- [x] **End-to-end verification in a Playwright Chromium browser** - 14 tests pass against the built unpacked extension for the fixture scope listed in section 11. The full compatibility matrix is not exhausted by E2E.
- [x] **Packaging and private publish** - `npm run package` produces a zip; `main` is pushed to the private remote. The extension is not published to a browser store.

| Workstream | Status | Observed exit condition |
| --- | --- | --- |
| Planning and contracts | Complete | Plan, safety, architecture, ADRs, and `CONTRACTS.md` written. |
| Repository bootstrap | Complete | Local `main` branch, ignore rules, and private remote in place. |
| Core engine | Complete | Frozen API implemented; 107 Vitest tests cover exact replay, determinism, pins, toggles, Unicode, and solver feasibility. |
| Content script and safety | Complete | 179 Vitest/jsdom tests cover adapters, capture/preflight, guards, abort codes, scheduler, HUD, and cleanup. |
| Side panel UI | Complete | All required controls and test ids present; plan preview, timeline, and session flow exercised in Playwright E2E. |
| Background and infrastructure | Complete | 22 Vitest tests cover supervisor behavior; manifest, build, verify, and package scripts run successfully. |
| E2E verification | Complete for fixture scope | 14 Playwright tests load `dist/` in Chromium and exercise exact typing (clean, mistakes/rewinds, existing content at a mid-field caret), textarea newlines, contenteditable, HUD pause/resume, HUD Stop, focus-change and tab-switch aborts, live speed trim, capture rejections in phase `error` with clean re-arm, and smoke checks. |
| Packaging and publish | Complete (private repo) | `release/typegait-0.1.0.zip` produced from `dist/`; changes pushed to the private remote. No store release. |

## 9. Acceptance criteria

These criteria were checked during the 2026-12-24 local verification run; see [DEVLOG.md](DEVLOG.md) for observed results and scope.

**Engine**

- Same input, timing, seed, toggles, and pins always produce an identical plan; changing the seed changes plan content while replay stays exact.
- `normalizeInput` maps CRLF/CR to LF, rejects NUL, and preserves every other character; over-limit and invalid inputs throw clear errors.
- `replayPlan(plan.ops)` equals `plan.text` for all valid plans, including Unicode, emoji/ZWJ sequences, combining marks, tabs, punctuation, and newlines.
- `validatePlan` accepts every generated plan and rejects empty plans and backspace underflow.
- No backspace crosses a line break, tab, or non-ASCII boundary; backspaces appear only inside safe ASCII runs.
- Toggling events changes enabled counts and ops for those events without changing which mistakes/rewinds are selected or renaming unrelated pause ids; disabled events emit no ops.
- WPM and duration modes hit targets when feasible, report `feasible = false` with the closest plan and reason/range when not, and always expose `feasibleMinMs`/`feasibleMaxMs`.
- Pinned delays survive solving and retiming exactly and are excluded from the solve.
- Stats formulas match the contract; mistake/rewind counts include enabled events only.

**Side panel**

- Every timing control is editable, including speed/duration modes, countdown, rates, pause scale, advanced ranges, seed, and live speed trim.
- Required `data-testid` attributes from `CONTRACTS.md` are present.
- Text and timing errors appear in `error-banner`; preview shows plan summary, warnings, feasible range, events, and pauses.
- Live speed trim is accepted while countdown, active, or paused and sends `TG_SET_SPEED`.
- `TG_STATE` and `TG_EXTERNAL_ABORT` update the status and clear or mark the session as aborted.
- No pasted text is written to storage, logs, or network.

**Content script and safety**

- Injection is idempotent; repeated injection does not duplicate HUD or listeners.
- HUD is inside the open shadow root under `#typegait-hud-host` with `hud-status`, `hud-pause`, and `hud-stop`.
- Countdown, then capture of `document.activeElement`; eligible supported, editable, visible, non-password `input`, `textarea`, and plain inline single-line `contenteditable` targets with a verifiable collapsed caret are locked. Existing content is allowed and preserved around the locked caret. Password, non-editable, unsupported, non-collapsed-selection, rich/nested/multiline `contenteditable`, newline-incompatible, and `maxLength`-overflow targets are rejected in phase `error` with zero edits, using `unsupported-target`, `target-readonly`, or `selection-moved` as applicable.
- Newlines are rejected before any edit on single-line inputs and `contenteditable`; `textarea` supports newlines.
- Each kill switch (focus loss, selection/caret drift, target removal, hidden target, tab/window change, navigation, hidden page, unexpected or physical typing, verification mismatch, timeout) produces a hard runtime abort with the matching reason code and no further edits.
- Pause/resume freezes and continues remaining delay. Live speed trim scales the un-elapsed remainder of the current unpinned wait and all later unpinned waits; pinned waits stay in real time.
- Completed sessions leave the typed segment equal to normalized input text at the locked caret and the whole field equal to its captured initial prefix + pasted text + captured suffix (an empty field equals the normalized input text exactly). Email inputs verify the whole value only.
- After any abort or completion, listeners and HUD are cleaned up, the session cannot resume, and a new session requires a new `TG_ARM`.
- `contenteditable` and framework-controlled fields that reject or alter edits end in `verification-failed` and never in silent corruption.

**Background and extension shell**

- Clicking the action opens the side panel.
- Pause and abort commands route to the active tab; tab activation, tab removal, tab load, and window focus loss abort a registered session and broadcast `TG_EXTERNAL_ABORT`.
- `chrome.storage.session` holds only `typegait.activeSession` with `{ tabId, windowId, sessionId }` while a session is registered.
- Manifest requests only the planned permissions and host permissions; no network calls or remote code exist.

**Build and release**

- `npm run verify` (typecheck, unit tests, build) passes before a release candidate is declared.
- `npm run build` produces a `dist/` directory that loads unpacked in Chromium with no manifest errors.
- `npm run test:e2e` passes against the built extension.
- `npm run package` produces a zip under `release/` from `dist/`.

## 10. Performance targets

These are engineering targets, not production benchmarks. The core test suite includes a 10,000-character generation smoke threshold of 500 ms; the tighter values in this table remain targets for future measurement.

| Area | Target | Notes |
| --- | --- | --- |
| Plan preview | 2,000-character text regenerates within 50 ms typical | Debounce may be used for larger inputs. |
| Plan generation | 10,000 characters within 250 ms; 50,000 characters within 1.5 s | Desktop hardware; measured by core tests/benchmarks. |
| Replay validation | 50,000-character plan validates within 150 ms | Validation should be linear in operation count. |
| Per-operation overhead | Guard + edit + read-back within 2 ms typical for normal fields | At the 50,000-character limit, target under 10 ms per operation. |
| Timer accuracy | Wake close to scheduled op time; no hard real-time guarantee | Browser timers may drift or be delayed under load. Human-scale delays are tens to hundreds of milliseconds, so tens of milliseconds of jitter are acceptable. |
| UI responsiveness | Controls acknowledge input within 100 ms for typical texts | Heavy work is deferred or debounced; no text persistence. |
| Session cleanup | HUD, listeners, and session record released immediately on terminal phase | Measured by leak/listener tests. |
| Package size | Small single zip; Preact only UI dependency; no source maps required at runtime | Exact size measured after implementation. |

## 11. Testing strategy

Test layers implemented in the repository are listed below. Observed local results are recorded in [DEVLOG.md](DEVLOG.md); coverage limits are noted in [COMPATIBILITY.md](COMPATIBILITY.md).

1. **Core unit and property tests (Vitest).** Normalization, stats, deterministic generation, seed variation, event toggling stability, pins, solver clamping and feasibility in both modes, exact replay, `validatePlan` rejection cases, grapheme handling (emoji, ZWJ, combining marks), and boundary inputs (empty text, whitespace-only, tabs, trailing newline, 50,000 chars). Implemented: 107 tests.
2. **Adapter and controller tests (Vitest + jsdom, fake timers).** Eligibility matrix and capture/preflight `error` phase; append/backspace, caret handling, and whole-field expected-state (`prefix + typedSegment + suffix`) verification for input, textarea, and contenteditable; existing-content preservation; email value-only tracking, native-only edits, and structural insertion/deletion checks; aria-disabled, disabled, and read-only rejection; countdown and capture; every guard and abort reason code; pause/resume remaining delay; speed trim semantics; no auto-resume; cleanup; HUD test ids; newline and `maxLength` rejection. Implemented: 179 tests.
3. **Side panel tests.** Exercised through the Playwright browser E2E flow (no standalone side-panel unit suite in v0.1): rendering and editing of timing controls, profile/mode switching, plan summary and feasibility display, timeline toggles/pins, error banner, transport controls, live speed trim, and status rendering.
4. **Background tests.** Mocked `chrome` APIs for action click, command routing, session record lifecycle, tab activation/removal/update, window focus loss, `TG_EXTERNAL_ABORT` broadcast, and absence of network or content storage. Implemented: 22 tests.
5. **End-to-end tests (Playwright).** Build `dist/`, launch Chromium with the unpacked extension, and drive a fixture page. Implemented: 14 tests covering the service worker and side panel smoke path; exact typing into a text input clean, with mistakes/rewinds enabled, and around existing content at a mid-field collapsed caret; multiline textarea; plain single-line contenteditable; HUD pause/resume; focus-change abort; HUD Stop abort; capture rejection in phase `error` with zero edits for a password field (followed by re-arm), unsupported input type, non-editable element, and a newline plan on a single-line input; live speed trim applied through the UI and reflected in the HUD with reset after completion; and a tab-switch abort through the background supervisor. Adapter-level checks for email, non-input existing content, `maxLength`, controlled-input behavior, and the remaining background supervisor cases (tab close, window blur, navigation, worker restart) are covered by jsdom/unit/mocked-background tests rather than browser E2E; those browser-level matrix rows remain future expansion or manual checks.
6. **Manual hardening.** Try real pages where automation is permitted, verify password rejection, confirm browser chrome is out of scope, and record known site failures in [COMPATIBILITY.md](COMPATIBILITY.md).
7. **Parity vectors (future-port groundwork).** Once the core stabilizes, generate deterministic test vectors: `{ text, timing, seed, disabledEventIds, pins }` mapped to expected ops, replay, stats, warnings, and error behavior, stamped with `ENGINE_VERSION` and `ALGORITHM_VERSION`. Any future Rust/WASM or native implementation must reproduce them exactly.

## 12. Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Page scripts reject, reformat, or asynchronously mutate programmatic edits | Wrong or partial field content | Strict synchronous read-back after every edit; abort with `verification-failed`; document best-effort adapters; never force edits or retry. |
| Framework-controlled inputs (React/Vue) reject or ignore dispatched edits | Field text and framework state diverge | Dispatch realistic input events in the adapter; verify DOM after each edit; mark as best-effort; abort on divergence. |
| `contenteditable` markup varies (`div`, `br`, inline elements, rich editors) | Text extraction and caret placement differ | v1 accepts plain single-line contenteditable only; rejects newlines up front; verifies text and selection; abort on mismatch. |
| Timer throttling or tab backgrounding | Paused or bursty typing, wrong timing | Abort when the page becomes hidden; background supervisor aborts on tab/window changes; no typing continues while hidden. |
| Countdown boundary ambiguity (focus changes near zero) | Typing into the wrong field | Capture happens once, at the countdown boundary, and validates eligibility before any edit; ambiguous or ineligible capture rejects with no edits. |
| Same-origin or cross-origin iframes, shadow DOM fields | User expects them to work | Explicitly unsupported in v0.1; documented in compatibility matrix; rejected targets cause no edits. |
| Very large inputs (up to 50,000 chars) slow planning or verification | UI stalls or per-op lag | Performance targets and benchmarks; full-string verification bounded by target per-op budget; debounce heavy preview; document practical limits. |
| MV3 service worker suspension while idle | Missed supervisor events | Content script owns the active session and timers; supervisor listeners are registered at top level; session record lives in `chrome.storage.session` and is rehydrated. |
| Broad `http`/`https` host permission concerns in review or user trust | Install friction or store review pushback | On-demand injection only via `scripting`, no network, no text persistence, minimal additional permissions, documented rationale in ADR-0004. |
| Pasted text leaks via logs, storage, errors, or timeline | Privacy breach | No text in storage; timeline labels never contain page data; no logging of field values; tests assert storage contains only the active session record. |
| Name collision or trademark issue | Rebrand or legal friction | Preliminary check found only an unrelated ASN.1 symbol; re-run a proper clearance check before public distribution; no trademark claims. |
| Playwright extension support constrains E2E | Gaps in browser-level coverage | Persistent Chromium context with the unpacked extension is implemented; current E2E covers the core fixture paths and primary kill switches, while remaining matrix rows are covered by jsdom/unit tests or documented manual checks. |
| User attempts password or secure fields | Policy and safety violation | Password fields are rejected at capture and never adapted; prominent disclaimer; no unsafe mode. |

## 13. Future roadmap

- **After v0.1 stabilization.** Expand browser E2E to the remaining compatibility fixtures, benchmark against performance targets, harden adapters on real pages, freeze parity vectors, and publish privately first.
- **Later browser releases.** Richer `contenteditable` (including controlled newlines), open shadow-root and same-origin iframe targets, optional user-defined per-site adapter notes, and Firefox port using WebExtension APIs. Exact-field lock and hard-abort rules remain mandatory.
- **Native desktop option.** Revisit a Tauri/Rust desktop app only if a concrete need appears for typing outside the browser. A native build would need its own safety model and permission story; it is not an extension of v0.1's guarantees.
- **Rust/WASM core option.** Port the deterministic core behind the frozen API and validate against parity vectors before any switch. The TypeScript core remains the reference implementation until then.
- **Multi-field allowlists.** Only consider explicit, pre-declared ordered field sequences with per-field eligibility checks and hard aborts. Never as an any-field fallback.

## 14. Open contract follow-ups

These remaining points are not fully frozen in [CONTRACTS.md](CONTRACTS.md) or `src/shared/messages.ts`. The contract now covers existing-content handling (`prefix + typedSegment + suffix`), email value-only tracking with caret sentinel `-1`, capture/preflight rejection ending in phase `error` with zero edits, speed trim on the un-elapsed remainder and later unpinned waits, and `TG_DISMISS_HUD` among side-panel sends. They do not block implementation, but the contract owner should confirm the remaining details and, where useful, fold them into `CONTRACTS.md`:

1. **Active session record encoding and restoration.** `CONTRACTS.md` states that active phases (`countdown`/`active`/`paused`) are registered by the background worker in `chrome.storage.session` under `SESSION_STORAGE_KEY` and cleared on terminal phases. The implementation detail not spelled out there is that the record is the JSON encoding of `{ tabId, windowId, sessionId }`, that `TG_STATE` is broadcast to the background worker as well as extension pages, that the worker restores the stored record after a worker restart, and that supervisor aborts and session tab removal also clear it.
2. **Pause during countdown.** `CONTRACTS.md` specifies live speed trim during countdown/active/paused and pause/resume delay freezing, but does not state whether the countdown itself can be paused. The docs do not claim countdown pausing.
3. **Reason strings versus reason codes.** `AbortMessage.reason` and `TG_EXTERNAL_ABORT.reason` are free-form strings. The background worker sends descriptive strings (for example `Active tab changed`, `Tab closed`, `Page navigated`, `Window lost focus`, `Emergency shortcut`), while `SessionState.reasonCode` is the typed `AbortReasonCode`. The content controller's `mapAbortMessage` currently maps an empty reason to `user` (or `external` when `external: true`); `user` to `user`; tab/window strings and patterns to `tab-or-window-changed`; navigation strings to `navigation`; hidden strings to `visibility-hidden`; `timeout` to `timeout`; and `Emergency shortcut`, `emergency`, `external`, or `external: true` to `external`, defaulting to `user`. This mapping is not frozen in `messages.ts` or `CONTRACTS.md`; the docs describe the current mapping.
