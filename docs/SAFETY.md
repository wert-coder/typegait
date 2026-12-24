# Typegait Safety Design and Threat Model

**Status date:** 2026-12-24
**Implementation status:** v0.1.0 is implemented and locally verified as recorded in [DEVLOG.md](DEVLOG.md), with coverage scope in [COMPATIBILITY.md](COMPATIBILITY.md). This document describes the implemented safety design and threat model. Automated unit, jsdom, and mocked-background tests cover guard, adapter, and supervisor behavior; the Chromium Playwright E2E suite against the built unpacked extension passed for the fixture scenarios noted in section 14. Scenarios not exercised in the browser remain covered by unit/jsdom/background tests where applicable or are listed as manual checks in [COMPATIBILITY.md](COMPATIBILITY.md).

Related documents: [PLAN.md](PLAN.md), [ARCHITECTURE.md](ARCHITECTURE.md), [COMPATIBILITY.md](COMPATIBILITY.md), [CONTRACTS.md](CONTRACTS.md), [ADR-0003](ADR/0003-exact-field-lock-safety-default.md), [ADR-0004](ADR/0004-extension-permissions-and-privacy.md), and `src/shared/messages.ts`.

## 1. Scope and principles

Typegait types into a live browser page. A mistake means text lands in the wrong field, a partially typed value is left where the user did not expect it, or a field ends up with content that is not the pasted text. The safety model exists to make those outcomes either impossible or immediately visible and stopped.

Principles:

1. **Exact-field lock is mandatory.** One session targets one DOM element, captured at the end of the countdown and verified before the first edit. There is no any-field mode, no "best effort anywhere" mode, and no override flag.
2. **Fail closed.** If the controller cannot positively confirm that the locked field is still focused, editable, visible, supported, and at the expected caret position, it aborts. Uncertainty is never resolved in favor of typing.
3. **Verify, do not force.** After every edit the adapter reads the field back and compares it to the expected model. A mismatch aborts with `verification-failed`. Typegait does not overwrite, retry, or patch around a rejection.
4. **Stops are terminal.** After a runtime abort or a capture/preflight error, Typegait never resumes, never moves to another field, and never retries. A new session requires an explicit re-arm by the user.
5. **Explicit user control.** Stop is available at all times from the side panel, the in-page HUD, and a keyboard shortcut, and releases the target field. Pause/Continue is also available from all three surfaces; the paused action is labelled **Continue** in the panel, HUD, and shortcut description.
6. **No unsafe fallback.** Unsupported targets (iframes, shadow DOM fields, canvas editors, password fields, browser chrome, other apps) are refused rather than attempted with weaker guarantees.

## 2. Default lock policy

- A session begins in `countdown`. No field is locked yet and no DOM edits are scheduled.
- When the countdown reaches zero, the content script captures `document.activeElement` once and validates it against the eligibility rules in section 3.
- If the element is eligible, the controller locks that exact element object and enters `active`. The lock is an identity and state lock: the same node, focused, editable, visible, at the expected caret/selection, with the expected content. The expected content starts from the captured snapshot and evolves as `prefix + typedSegment + suffix`; existing prefix and suffix are never edited.
- If the element is not eligible, the session ends in a terminal `error` state with no edits and the HUD shows `Error: ...`. Adapters reject password fields, unsupported input types, unsupported or nested elements, unverifiable `contenteditable` structures, and newline-incompatible plans with `unsupported-target`; disabled or read-only targets with `target-readonly`; non-collapsed selections or unverifiable `contenteditable` carets with `selection-moved` (unreadable input/textarea selection endpoints use `unsupported-target`). If capture fails unexpectedly instead of returning a `TargetRejection`, the session also ends in `error` with `reasonCode: 'error'` and message `Could not lock the selected field.` Existing field content is allowed; it is captured, preserved, and verified. A runtime abort after lock (user, guard, supervisor, or verification) uses phase `aborted`.
- The lock is never transferred to another element, including another field that looks identical, a re-rendered replacement node, or the same field after it lost focus.
- Lock level is reported as `exact-field` in `SessionState.lockLevel`.

## 3. Target eligibility rules

The target is evaluated once at capture and re-checked continuously while active. All conditions must hold.

| Rule | Eligible | Rejected at capture | Detected during session |
| --- | --- | --- | --- |
| Element identity | Currently focused `document.activeElement` is an element node | `body`, `html`, `null`, non-element | Replacement or detachment: `target-gone` |
| Adapter support | `<input>` with type `text`, `search`, `email`, `url`, or `tel`; `<textarea>`; plain inline editing-host `contenteditable` with single-line text and a verifiable collapsed caret | Password inputs, other input types (`number`, `date`, `checkbox`, `file`, etc.), `<select>`, media elements, canvas editors, custom non-editable widgets, nested editable regions, rich or multiline `contenteditable` | If the element no longer satisfies its adapter: `unsupported-target`, `target-readonly`, or `lock-lost` |
| Password / secure field | None | Any `input[type=password]` is always rejected | Never eligible |
| Editability | Not `disabled`, not `readOnly`; `contenteditable` must be editable | Disabled, read-only, `aria-disabled` or otherwise non-editable targets | Becomes disabled or read-only: `target-readonly` |
| Existing content | Any existing value or text is allowed and preserved. Capture snapshots the full field and caret; typed text inserts at the locked caret, preserving the prefix and suffix around it. | Not rejected based on content; only unverifiable `contenteditable` content (rich markup, nested editable, line breaks) is rejected as `unsupported-target` | Whole-field verification compares `prefix + typedSegment + suffix` and the expected caret; unexpected changes abort with `verification-failed`, `selection-moved`, or `input-detected` |
| Newlines | `<textarea>` accepts newlines; single-line inputs and `contenteditable` reject any text containing LF after normalization | Newline-incompatible plan rejected during preflight with `unsupported-target`; clear error before any edit | Not applicable |
| Visibility | Connected and rendered visibly in the document | Hidden, detached, or unrendered target rejected | Hidden or unrendered: `visibility-hidden`; detached: `target-gone` |
| Focus | Target holds focus | Focus on another element or no element | Focus moves: `focus-change`; lock cannot be confirmed: `lock-lost` |
| Caret / selection | Collapsed, verifiable caret at capture: `selectionStart === selectionEnd` for normal inputs and textareas; inside-and-collapsed for `contenteditable`. Email inputs have no caret API and are tracked by value only (`UNKNOWN_CARET = -1`). | Non-collapsed selection rejected with `selection-moved`; unreadable or unverifiable caret rejected with `selection-moved` (`input`/`textarea` unreadable selection API: `unsupported-target`) | Any drift from the expected offset in inputs, textareas, and `contenteditable`: `selection-moved`. Email: caret not independently verifiable; whole-value and exact single-atom insertion/deletion checks apply (`verification-failed`). |
| Frame and root | Element is in the top-level document and not inside another shadow root | Targets inside iframes, fields inside shadow roots, closed shadow roots | Out of scope; rejected or unreachable |

**Note on existing content.** Existing field content is allowed and is never cleared. At capture, the adapter snapshots the whole field and, where a selection API exists, the locked caret. Typing inserts at that caret; backspaces delete only graphemes previously typed by the plan, because the plan is replay-valid from empty and never deletes below the typed segment. The expected field state is therefore `prefix + typedSegment + suffix`, where `prefix` and `suffix` are the captured content before and after the locked caret. Every edit and the final completion check verify the whole field and caret (email: whole value only) against that expected state. When the captured field is empty, `prefix` and `suffix` are empty and the completed field equals the pasted text exactly; when it is non-empty, the completed field preserves the existing prefix and suffix around the exact pasted text.

**Field constraints are never bypassed.** `maxlength`, `minlength`, `pattern`, input masks, autocomplete, and site formatters are left in place. Preflight checks the final length against `maxLength` using the existing field length plus the net characters added by the plan (`type` minus `backspace`) and rejects an impossible plan with `unsupported-target` before any edit. If a constraint causes the browser or page to truncate, reject, or reformat an edit, read-back verification fails and the session aborts with `verification-failed`.

## 4. Lifecycle: arm, countdown, capture, lock, typing, pause, stop

| Phase | Meaning | Allowed next phases |
| --- | --- | --- |
| `idle` (content script, reported by `TG_PING`) | No session. HUD hidden or removed. | `countdown` on `TG_ARM` |
| `countdown` | Session armed. No target locked and no edits. Countdown is editable before arming in the Timing Studio, and during the countdown the user may still click into the intended field. | `paused` on Pause before lock (frozen countdown remainder, still no lock); `active` after successful capture; `error` on capture/preflight rejection with zero edits; `aborted` on a runtime abort during countdown |
| `active` | Exact field locked; ops are scheduled and applied one at a time with guards and verification. | `paused`, `completed`, `aborted` |
| `paused` | Timer frozen; no edits occur. If paused during `countdown` (before lock), the remaining countdown is frozen and reported as `countdownRemainingMs` with no `targetLabel`. If paused during `active`, the remaining delay of the current wait is frozen and the field stays locked. | `countdown` on Continue when paused before lock; `active` on Continue when paused after lock; `aborted` |
| `completed` | All ops applied and final verification proved the whole field equals the expected state (`prefix + typed segment + suffix`) and the typed segment equals the plan text; for an initially empty field this means the field equals the plan text exactly. Terminal. | None without a new `TG_ARM` |
| `aborted` | Runtime session ended after lock by user, guard, supervisor, navigation, hidden page, input, or verification failure. Terminal, with `reasonCode`. | None without a new `TG_ARM` |
| `error` | Capture or preflight rejection, or an internal failure while capturing. Terminal, with `reasonCode` (`unsupported-target`, `target-readonly`, `selection-moved`, or `error` for an unexpected capture exception with message `Could not lock the selected field.`) and zero edits; HUD shows `Error: ...`. | None without a new `TG_ARM` |

Sequence details:

1. **Arm.** The side panel generates the plan with the core, validates it, injects the content script if needed, and sends `TG_ARM` with `{ plan, countdownMs, sessionId }`.
2. **Countdown.** The content script shows the HUD countdown. Focus may move and clicks or typing in the page are ignored during the countdown; no target is locked yet and no Typegait edits occur. Pausing during countdown freezes the remaining countdown time without locking any field; **Continue** restarts the countdown for that frozen remainder. Tab or window changes, hidden page, navigation, or user stop still end the session, including while paused.
3. **Capture.** At zero, the controller cancels the countdown, reads `document.activeElement`, and runs the full eligibility check synchronously. The plan was validated by the core (`validatePlan`) in the side panel before arming, and `TG_ARM` shape checks require non-empty ops and valid op shapes. The controller runs the adapter's preflight (rejecting line breaks on single-line targets and `maxLength` values too small for the existing field length plus the net characters added by the plan), runs visibility checks, and confirms the selection is a verifiable collapsed caret (normal inputs and textareas: `selectionStart === selectionEnd`; `contenteditable`: inside and collapsed; email: no caret API, value only). It captures the existing content and caret, if any. Any capture or preflight rejection ends the session in phase `error` with the rejection's `reasonCode` and zero edits; the HUD shows `Error: ...`. An unexpected capture exception uses phase `error` with `reasonCode: 'error'` and message `Could not lock the selected field.`
4. **Lock and start.** On success, the controller records the locked element, the initial expected snapshot (existing value or text plus the locked caret; for email the value with `UNKNOWN_CARET = -1`), and the plan cursor, then enters `active`. Guard listeners are armed before the first wait.
5. **Execution.** For each op: wait `delayMs` (pausable, trimmed for unpinned ops); run post-wait/pre-op checks; if the op is an edit, apply it and immediately read back and verify; if it is a pause, only checks run; after every op, verify caret and guards again before scheduling the next wait. Typed text inserts at the locked caret and backspaces delete only typed graphemes, so the expected field is `prefix + typedSegment + suffix`; existing prefix and suffix are preserved.
6. **Completion.** After the last op, run a final full verification that the locked field content and caret (email: whole value only) equal the expected state (`prefix + typedSegment + suffix`) built from the captured snapshot and applied ops. Because the plan satisfies exact replay validation, the typed segment equals `plan.text`; only then enter `completed`. Otherwise abort with `verification-failed` (or `selection-moved` on caret drift).
7. **Pause and Continue.** `TG_TOGGLE_PAUSE` (from the panel, the HUD, or the keyboard command) toggles pause/continue while the phase is `countdown`, `active`, or `paused`. During `countdown` before lock, it freezes the remaining countdown, reports it as `SessionState.countdownRemainingMs` with no `targetLabel`, and leaves no field locked; the next toggle (**Continue**) restarts the countdown for the frozen remainder. During `active`, it freezes the remaining time of the current wait while keeping the locked field and guards active; **Continue** resumes the remaining delay and elapsed time is not re-run. Guards, page visibility, navigation, and supervisor aborts still apply while paused. The paused control reads **Continue** in the side panel, the HUD, and the keyboard command description.
8. **Stop.** After lock, `TG_ABORT` (user, supervisor, or external), any guard failure, or verification failure ends the session immediately in phase `aborted`. Capture or preflight rejection uses phase `error`. See section 6.

Pausing the countdown before lock is part of the contract in [CONTRACTS.md](CONTRACTS.md). While paused before lock, `SessionState` carries a finite `countdownRemainingMs` and no `targetLabel`; continuing emits a `countdown` state and resumes capture at the end of the frozen remainder. While paused after lock, `SessionState` carries the locked field's `targetLabel` and no countdown remainder; continuing emits `active` and resumes typing from the frozen wait.

## 5. Guard conditions, pre-op and post-wait checks

### 5.1 When checks run

- **Event-driven checks (always armed while locked):** focus changes, target removal or replacement, selection changes in the target, page visibility changes, navigation/unload, unexpected or physical input, and window blur.
- **Post-wait / pre-op checks (before every op):** re-run the full guard set after the timer fires and immediately before applying any edit. A wait is long enough for focus, visibility, or DOM state to change; nothing is applied based on stale assumptions.
- **Post-edit checks (immediately after every edit, synchronously):** read back the complete field content and selection, compare to the expected model state, verify caret position, and re-check relevant guards. Any discrepancy aborts.
- **Final check:** whole-field and caret equality against the expected state (`prefix + typedSegment + suffix`; email: whole value) before entering `completed`, relying on the plan's exact replay validation for `plan.text`.

### 5.2 Conditions and reason codes

Abort reason codes are frozen in `src/shared/messages.ts` (`AbortReasonCode`). The table maps each code to its trigger.

| Trigger | Detection | Reason code |
| --- | --- | --- |
| User stops via HUD Stop or side panel Stop | `TG_ABORT` message (`reason: 'user'`) or HUD click | `user` |
| User presses the abort shortcut (Alt+Shift+X) | Background `onCommand` forwards `TG_ABORT` with a reason string (currently `Emergency shortcut`) to the registered session tab, falling back to the active tab | `external` (content controller `mapAbortMessage` maps `Emergency shortcut` and `emergency` reasons to `external`) |
| Focus moves to a different element | `focusin`/`focusout` listeners, `document.activeElement` checks | `focus-change` |
| Focus is lost or exact-field ownership can no longer be confirmed (for example, document loses focus) | `blur`, `document.hasFocus()`, lock-state checks | `lock-lost` |
| Locked element is removed, detached, or replaced by another node | Connection/identity checks, removal observers, pre-op checks | `target-gone` |
| Locked element becomes disabled, read-only, or otherwise non-editable | Pre-op and post-wait property checks | `target-readonly` |
| Caret or selection in the locked field moves from the expected position | `selectionchange`, selection range checks before/after edits | `selection-moved` |
| Page unloads, reloads, or navigates | `beforeunload`/`pagehide` listeners, page context teardown, background tab-load watcher | `navigation` |
| Page becomes hidden (tab backgrounded, minimized, or document hidden) | `visibilitychange`, `document.visibilityState`/`hidden` | `visibility-hidden` |
| Locked target becomes hidden or unrendered | Visibility checks before ops | `visibility-hidden` |
| Physical keyboard input, paste, drop, IME composition, or any input event not produced by Typegait's current edit | Trusted/unexpected `keydown`, `beforeinput`, `input`, `paste`, `drop`, `compositionstart` listeners; per-edit marker window | `input-detected` |
| Captured target or plan is rejected: no focused editable field, password field, unsupported input type or element, nested/rich/multiline or unverifiable `contenteditable`, newline-incompatible plan, `maxLength` overflow, or unreadable input/textarea selection endpoints (`unsupported-target`); disabled or read-only target (`target-readonly`); non-collapsed selection or unverifiable `contenteditable` caret (`selection-moved`). Existing content is never a rejection reason. | Capture validation, adapter `createFieldAdapter`, `capture`, and `preflight`; the session ends in phase `error` with zero edits. An unexpected non-`TargetRejection` exception uses phase `error`, `reasonCode: 'error'`, and message `Could not lock the selected field.` | `unsupported-target`, `target-readonly`, `selection-moved`, or `error` |
| Read-back differs from expected content or selection; final equality check fails | Post-edit and final verification | `verification-failed` |
| Tab activated away, tab removed, tab loaded/reloaded, or window focus lost | Background service worker watchers using the `typegait.activeSession` record | `tab-or-window-changed` |
| Expected phase transition or acknowledgement does not occur within its deadline | Controller/supervisor timers | `timeout` |
| Unhandled internal exception or inconsistent controller state | `try`/`catch` around controller steps | `error` (phase `error` during capture; phase `aborted` after lock) |
| Abort from outside the session with no more specific code | Supervisor or extension broadcast | `external` |

`lock-lost` and `focus-change` overlap in some browser behaviors, as do `visibility-hidden` and `tab-or-window-changed`. The codes are frozen; the exact code chosen for a given browser event is an implementation detail. Capture/preflight rejections emit terminal phase `error` with zero edits. Runtime aborts after lock emit terminal phase `aborted`. Every path must end in a terminal rejection or abort, never in silent continuation.

### 5.3 Distinguishing Typegait's edits from foreign input

The controller marks a narrow per-edit window while it applies one edit through the adapter and dispatches the corresponding input events. Input events observed inside that window are expected. Any input event outside it, any trusted event (`isTrusted === true` from user or browser interactions), or any content change that does not match the expected replay state triggers `input-detected` or `verification-failed`. The marker window never extends across a wait.

## 6. Hard abort semantics

An abort must be immediate, terminal, and observable:

1. **Stop scheduling.** Increment the session generation / mark the session aborted and clear pending timers. Every timer callback re-checks the session id, terminal flag, and generation before doing anything. A callback that fires after an abort performs no edit.
2. **Remove surface and listeners.** Remove the HUD host, guard listeners, and observers associated with the session. Release the lock reference.
3. **Report state.** Emit a `TG_STATE` message with terminal phase (`aborted` or `error`), `reasonCode`, a short human-readable `message`, metrics collected so far, and `updatedAt`. The side panel renders the terminal state; the HUD shows `Stopped: ...` for `aborted` and `Error: ...` for `error`. The background supervisor clears the active session record when the session ends.
4. **Broadcast supervisor aborts.** When the background service worker aborts a session, it messages the locked tab and broadcasts `TG_EXTERNAL_ABORT` (`tabId`, optional `sessionId`, `reason`) to extension pages so an open side panel reflects the abort even if the content script is unreachable.
5. **Leave field content as-is.** Edits already applied are not rolled back. On abort the field may contain a partial prefix, typo, or other intermediate state. The user is responsible for clearing or fixing it before re-arming. On `completed`, the typed segment equals the pasted text exactly at the locked caret and the whole field equals its captured initial content with that text inserted; for an initially empty field this means the field equals the pasted text exactly. Capture/preflight `error` sessions make zero edits and leave the field unchanged.
6. **No automatic continuation.** Aborted, errored, and completed sessions are terminal. Typegait does not auto-resume after an abort, does not re-capture a new target after focus loss, does not retry a failed edit or verification, and does not auto-start a new session. Continuing a paused session requires an explicit Continue action; a new session requires a fresh user-initiated Start that sends a new `TG_ARM` with a new `sessionId`.
7. **Re-arm requires explicit user action.** The side panel may keep the pasted text and settings in memory for convenience, but it must not send a new `TG_ARM` without a new user action. Starting a new session after `completed`, `aborted`, or `error` always requires clicking Start.

## 7. Controls and surfaces

| Surface | Controls | Notes |
| --- | --- | --- |
| Side panel | Start (`start-button`), Pause/Continue (`pause-button`), Stop (`stop-button`), status (`status-pill`), live speed trim (`live-speed-input`), error banner (`error-banner`), plan card (`plan-summary`), timeline (`timeline-section`, `events-list`, `pause-list`) | Sends `TG_ARM`, `TG_TOGGLE_PAUSE`, `TG_ABORT`, `TG_SET_SPEED`, `TG_PING`, and `TG_DISMISS_HUD`. Handles `TG_STATE` and `TG_EXTERNAL_ABORT`. The pause control is enabled in `countdown`, `active`, and `paused`; its label is `Pause` otherwise and `Continue` while paused. |
| In-page HUD | `hud-status`, `hud-pause`, `hud-stop`, `hud-dismiss` | Rendered in an open shadow root on host `#typegait-hud-host`. Shows countdown/phase, progress, and terminal state. Pause is enabled in `countdown`, `active`, and `paused` and labelled `Continue` while paused. Stop aborts with `user`; the dismiss control hides the HUD after terminal states. |
| Keyboard commands | `toggle-pause` (default Alt+Shift+P), `abort-session` (default Alt+Shift+X) | Declared in the manifest `commands` section and configurable at `chrome://extensions/shortcuts`. The background service worker receives `chrome.commands.onCommand` and forwards `TG_TOGGLE_PAUSE` or `TG_ABORT` (with reason string `Emergency shortcut`) to the registered active-session tab when one exists, falling back to the active tab otherwise, so the shortcut works while focus is on the side panel or another surface. The content controller maps `Emergency shortcut` to `external`. On macOS, Alt is the Option key. |
| Background supervisor | No direct UI | Aborts locked sessions on tab or window changes, messages the locked tab with `TG_ABORT` (`external: true`, descriptive reason string) when reachable, and broadcasts `TG_EXTERNAL_ABORT` to extension pages. |

**Stop** aborts the session with code `user`, stops all scheduled work, removes guards and the HUD, releases the target field, and clears the active session record. It does not clear or undo text already typed into the field.

## 8. Background supervisor responsibilities

The MV3 service worker (`src/background/main.ts`) is the session supervisor:

- **Side panel.** Calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on worker load and on `onInstalled`/`onStartup` so clicking the extension action opens the side panel.
- **Top-level listeners.** Registers `chrome.runtime.onMessage`, `chrome.commands.onCommand`, `chrome.tabs` (`onActivated`, `onRemoved`, `onUpdated`), and `chrome.windows.onFocusChanged` at top level so they survive worker suspension.
- **Session registration from `TG_STATE`.** The content script broadcasts `TG_STATE`; the background worker receives it with `sender.tab` identifying the tab and window. When the reported phase is `countdown`, `active`, or `paused`, the worker makes `{ tabId, windowId, sessionId }` its authoritative in-memory active session and writes it JSON-encoded under `typegait.activeSession` in `chrome.storage.session` (only when the record changed). When the phase is terminal (`completed`, `aborted`, `error`), it clears the matching in-memory record and removes the stored key. On worker start it restores any stored record from `chrome.storage.session`.
- **Supervision while a record exists:**
  - `tabs.onActivated`: if the activated tab or window differs from the registered session's tab/window, abort with reason `Active tab changed`.
  - `tabs.onRemoved`: if the registered tab is removed, clear memory and storage and broadcast `TG_EXTERNAL_ABORT` with reason `Tab closed` (there is no tab left to message).
  - `tabs.onUpdated`: when the registered tab reports `status: "loading"`, abort with reason `Page navigated`.
  - `windows.onFocusChanged`: when the focused window is not the registered window (including `WINDOW_ID_NONE`), abort with reason `Window focus changed` or `Window lost focus`.
- **External abort ordering.** For an abort, the worker clears its registration first, then sends `TG_ABORT { reason, external: true }` to the locked tab when it still exists and broadcasts `TG_EXTERNAL_ABORT { tabId, sessionId, reason }` to extension pages. Lifecycle events are serialized through a queue, and failed sends to missing tabs or closed extension pages are swallowed.
- **Command routing.** `toggle-pause` becomes `TG_TOGGLE_PAUSE` and `abort-session` becomes `TG_ABORT` with a reason string (`Emergency shortcut`). Each command is sent to the registered active-session tab when one exists, falling back to the active tab otherwise. This keeps Alt+Shift+P/X working when the side panel or another extension page has focus while a session runs in another tab.
- **Privacy boundary.** No network access, no page-DOM access, and no page content. Storage holds only the JSON-encoded IDs record.

Because the service worker can be suspended at any time, session execution lives in the content script and supervision state is rehydrated from `chrome.storage.session`. The supervisor is a second layer of defense, not a synchronous lock. `CONTRACTS.md` states that active phases are registered by the background worker in `chrome.storage.session` under `SESSION_STORAGE_KEY` and cleared on terminal phases; the JSON encoding and `TG_STATE`-driven update path are implementation details described here, with remaining contract clarity tracked in [PLAN.md section 14](PLAN.md#14-open-contract-follow-ups).

## 9. DOM adapter verification and exactness guarantees

Each adapter in `src/content/adapters.ts` (`input` types text/search/email/url/tel, `textarea`, plain editing-host `contenteditable`) implements a common internal interface: `checkEditable`, `capture`, `preflight(plan)`, `verify(expected)`, `type(atom, expected)`, and `backspace(expected)`.

**Capture and preflight.**

- Password inputs, unsupported input types, non-editable elements, nested `contenteditable` regions, and `contenteditable` content with unsupported markup (`br`, blocks, non-inline elements, nested editables) or whose measured editable text differs from `textContent` are rejected with `unsupported-target`.
- Disabled or read-only targets are rejected with `target-readonly`.
- For normal `input` and `textarea` elements, non-collapsed selections are rejected with `selection-moved`, and unreadable selection endpoints are rejected with `unsupported-target`. For `contenteditable`, a selection outside the root, a non-collapsed selection, or an invalid caret offset is rejected with `selection-moved`.
- `<input type="email">` has no selection API in Chromium. Capture returns the full value with `caret: UNKNOWN_CARET` (`-1`); its caret is browser-managed and not independently verifiable.
- `preflight` rejects line breaks on single-line inputs and `contenteditable` (`unsupported-target`) and rejects plans whose net added characters would make the existing field value exceed `maxLength` (`unsupported-target`).
- `capture()` snapshots the existing content and locked caret (email: full value only) as `FieldState`. Existing content is allowed and preserved; typing inserts at the locked caret, preserving the existing prefix and suffix. Empty and non-empty fields follow the same capture path.

**How one edit is applied and verified.**

1. Confirm the live field still matches the expected state before editing (normal fields and `contenteditable`: value/text plus caret; email: value only); otherwise fail with `verification-failed` or `selection-moved`.
2. Preferred step: native editing command (`document.execCommand('insertText', false, atom)` for typing, `document.execCommand('delete')` for backspace), so the browser applies the edit and emits its normal input events. Newline typing in textareas goes straight to the verified fallback; single-line inputs reject newline plans in preflight. Email inputs use native editing commands only.
3. If a native command left a normal input, textarea, or `contenteditable` unchanged, fallback: for normal inputs and textareas, `setRangeText` plus selection update and an `InputEvent` (`insertText` or `deleteContentBackward`); for `contenteditable`, a `Range` insertion or deletion with the selection collapsed appropriately, then an `InputEvent`. Email inputs have no fallback: if the native command leaves the value unchanged, the edit fails with `verification-failed`.
4. After every attempt, read back the complete resulting value or text and the selection, synchronously, in the same page task, and compare against the controller's expected state.
5. For email inputs, the native result must also be structurally exact: for typing, the previous value with the atom inserted once at some index (`isAtomInsertion`); for backspace, the previous value with exactly one grapheme cluster deleted (`isSingleAtomDeletion`). Any other change fails with `verification-failed`.

**Verification checks.**

- The controller maintains the expected `FieldState` independently of the DOM, starting from the captured snapshot. For normal inputs, textareas, and `contenteditable`, each `type` inserts the op's atom at the expected caret and advances it, and each `backspace` deletes the preceding grapheme cluster and moves back. The resulting expected field is `prefix + typedSegment + suffix`, where `prefix` and `suffix` are the captured content before and after the locked caret.
- For normal `input` and `textarea`, the full native `value` must equal the expected value and the selection must be collapsed with `selectionStart` at the expected caret. A text mismatch reports `verification-failed`; caret drift reports `selection-moved`.
- For `contenteditable`, `textContent` must equal the expected single-line value and the DOM selection must be inside the root, collapsed, at the expected offset.
- For `email`, verification compares the full native `value` only against the expected value, with `caret` kept at `UNKNOWN_CARET = -1`. Structural single-atom insertion/deletion checks apply to each native edit; caret position is not independently checked.
- After the last op, completion runs a final `adapter.verify(expected)` check before entering `completed`; a mismatch aborts with `verification-failed` (or `selection-moved` on caret drift).
- If the element rejects the edit, truncates it (`maxLength`), reformats it (site input mask), fires a framework handler that reverts or alters it, or moves the caret, the read-back differs and the session aborts. No corrective edit is attempted.
- Adapters do not overwrite a mismatch, do not clear existing content, and make at most the single native-then-fallback attempt within one normal op (native-only for email).

**Exactness guarantee.** Starting from the captured field state (existing prefix and suffix around the locked caret) and a replay-valid plan:

- every applied op either leaves the field equal to the expected state (email: value only plus structural edit checks) or the session aborts;
- if the session reaches `completed`, the typed segment equals `plan.text` (the side panel validated exact replay with the core's `validatePlan` before arming) and therefore the normalized pasted text, and the whole field equals `prefix + pasted text + suffix` (email: whole value matches that expected state);
- when the captured field was empty, `prefix` and `suffix` are empty, so the whole field equals the pasted text exactly.

So: **completed implies the typed segment equals the pasted text exactly and existing prefix and suffix were preserved exactly**. Capture/preflight `error` sessions make no edits. Aborted sessions make no claim about final content and may leave partial edits.

## 10. Performance, latency, and enforcement boundary

Typegait does not claim hard real-time behavior. The enforcement boundary is:

- **Within a single edit, checks and edit are atomic with respect to page JavaScript.** Applying an edit and reading it back happen synchronously in one page JavaScript task. Page scripts cannot run in the middle of that synchronous apply-and-verify step.
- **Between edits, page scripts can run.** Guards run before scheduling, after the wait, before the edit, and after the edit. A page script that changes focus, attributes, selection, or content asynchronously is detected at the next guard or verification point. Timer wake-up has normal browser timer jitter (typically milliseconds to tens of milliseconds under load), which is acceptable at human typing scales but is not a real-time guarantee.
- **Event-driven checks handle many changes immediately** (focus, selection, visibility, target removal, navigation, physical input, blur) and flip the abort flag so no later timer applies another edit.
- **The background supervisor is asynchronous.** Tab/window changes are observed by the service worker and delivered by messaging. In-page checks (`visibilitychange`, blur, focus) usually fire first, but there is no zero-latency guarantee. A single edit could in principle be dispatched just as a window switch occurs before the supervisor's abort arrives. The session then aborts; Typegait does not undo that edit or continue typing.
- **Asynchronous page changes cannot be prevented.** A page script can alter the field at any time, including immediately after Typegait's read-back or after a session completes. Typegait detects mismatches at its check points and aborts; it cannot freeze the DOM or guarantee the field stays unchanged after completion.
- **Native race caveat (future only).** A future native desktop app would face a different boundary problem: focus and window switches in the operating system and target-app event loops cannot be controlled from a DOM adapter. No safety claim in this document applies to native; that would require a separate safety design.

## 11. Unsupported targets

The following are rejected or out of scope in v0.1:

- Password fields (`input[type=password]`) and any non-text, non-search, non-email, non-url, non-tel input types.
- Non-editable elements (`div`, `span`, `body`, `<select>`, buttons, links) and disabled or read-only fields.
- No focused editable field (`document.activeElement` is `null`, `body`, or `html`), or a target inside Typegait's HUD.
- Canvas-based and custom-rendered editors, and rich editors that do not expose a plain supported DOM target.
- Targets inside iframes (same-origin or cross-origin).
- Target fields inside shadow roots, and closed shadow roots.
- Browser chrome and built-in pages (`chrome://`, `edge://`, extension pages, PDF viewer, address bar, Web Store), `file://` URLs (not in host permissions), and other applications.
- Newline text on single-line inputs and on `contenteditable` in v1.
- Non-collapsed selections at capture, and unverifiable carets or selections outside the target.
- Rich, block-markup, nested-editable, or multiline `contenteditable` content, and plans that would exceed a field's `maxLength` given its existing content.

Existing content in a supported field is not an unsupported target: it is captured, preserved around the locked caret, and included in whole-field verification. Email inputs are supported with value-only verification (their caret is not independently verifiable).

## 12. `contenteditable` and newline limitations

- `contenteditable` support is best-effort and limited to plain inline single-line editing-host content in v1. Existing single-line content with a verifiable collapsed caret is allowed and preserved; rich/block markup, nested editables, or content whose measured editable text differs from `textContent` are rejected at capture with `unsupported-target`. Any LF in the normalized text is rejected before any edit. Pasting multiline text only works in `<textarea>`.
- Browser and site editors represent contenteditable content with varied markup (`<div>`, `<br>`, zero-width characters, inline wrappers). Typegait verifies plain inline text content and selection strictly; if the editor creates unsupported markup or moves the caret in a way that does not match the expected plain text state, the session aborts with `lock-lost`, `verification-failed`, or `selection-moved`.
- Complex framework editors (for example React/Vue controlled inputs or contenteditable-backed editors) may accept, defer, reformat, or revert edits. They are eligible only when they expose a supported adapter target, and only under strict verification with abort on mismatch. No framework-specific hacks override verification.
- Pasting newlines into `<textarea>` works because textarea adapters support LF. CR and CRLF in pasted text are normalized to LF by the engine before planning.

## 13. Privacy and security

**Data flow boundaries.**

- Pasted text, generated plans, and typed content exist only in memory in the side panel, message payloads to the content script, and the content script's controller. They are not written to `chrome.storage`, `localStorage`, IndexedDB, downloads, clipboard, logs, or the network.
- The only stored extension value is `typegait.activeSession` in `chrome.storage.session`: a JSON-encoded `{ tabId, windowId, sessionId }` record written by the background worker while a session is in `countdown`, `active`, or `paused` and removed on terminal phases and supervisor aborts. No text, no field values, no URLs, no plan.
- Timeline labels and target labels describe events and target types generically and never contain page data.
- `chrome.storage.session` is in-memory and cleared when the browser session ends.

**Minimal permissions.**

- `sidePanel` for the UI, `storage` for the session record, `scripting` for on-demand content-script injection, host permissions `http://*/*` and `https://*/*` for those pages, and the `commands` manifest key for the two shortcuts.
- No `tabs` permission, no `activeTab`, no `<all_urls>`, no `webRequest`, no `cookies`, no `downloads`, no `clipboardRead`/`clipboardWrite`.
- No network requests, no remote code, no `eval` of page content, no analytics, no accounts, no secrets. See [ADR-0004](ADR/0004-extension-permissions-and-privacy.md).

**Trust model.**

- The page is untrusted. It can observe Typegait's edits through normal DOM and input events (that is how forms work), can alter its own DOM at any time, and can attempt to hide or interfere with the HUD host. The HUD shadow root reduces style collisions; it is not a security boundary.
- The content script runs in the extension's isolated world and communicates with extension pages via typed `chrome.runtime` messages. It does not execute page scripts or trust page-provided data.
- Typegait protects the user from typing into the wrong or unsupported field. It is not a defense against a malicious page, and it cannot prevent a page from accepting or acting on typed text.
- Misuse risk: a human-paced typing tool could be used to automate input where automation is prohibited. Mitigations are hard blocking of password fields, exact-field lock, no any-field mode, no auto-retry/auto-resume, local-only operation, and the usage disclaimer. Users must follow the rules of any site or application.

## 14. Kill-switch test checklist

Automated tests exist at the unit, jsdom, background, and Playwright E2E layers; observed results and their scope are recorded in [DEVLOG.md](DEVLOG.md) and [COMPATIBILITY.md](COMPATIBILITY.md). On 2026-12-24 `npm run verify` passed (strict TypeScript typecheck, 316 Vitest tests in 12 files, build), and `npm run test:e2e` passed 17 Playwright tests in Chromium against the built unpacked extension: service worker/manifest/side panel smoke; exact typing into the fixture text input clean, with mistakes and rewinds enabled, around existing content at a mid-field collapsed caret, at Warp 1,000 WPM, and at the 2,000 WPM ceiling; multiline textarea; plain single-line `contenteditable`; HUD Pause/Continue freezing typing and completing the exact text; side-panel Pause/Continue while active with the panel tab in the background; countdown Pause/Continue before any field is locked; HUD Stop locking partial text; focus change aborting and locking partial text without touching the other field; active tab switch aborting through the background supervisor and freezing partial text; live speed trim applied through the UI and reflected in the HUD with reset after completion; and capture/preflight rejection in phase `error` with zero edits for a focused password field (followed by clean re-arm), an unsupported number input, a non-editable element, and a newline plan on a single-line input. The table below states the design expectation for each scenario; scenarios not in that browser E2E list are covered where applicable by unit/jsdom or background tests or remain manual browser checks, and are not claimed as browser-E2E verified here.

| # | Scenario | Expected terminal phase | Expected reason code | Required postcondition |
| --- | --- | --- | --- | --- |
| 1 | Stop from side panel or HUD Stop during active typing; abort shortcut (Alt+Shift+X) during active typing | `aborted` | `user` (side panel or HUD); `external` (abort shortcut maps from reason `Emergency shortcut`) | No further edits; HUD/listeners removed; field released; record cleared |
| 2 | User clicks another field during active typing | `aborted` | `focus-change` | Second field untouched; no further edits |
| 3 | Window or document loses focus without another element receiving focus | `aborted` | `lock-lost` | No further edits |
| 4 | Caret moved with arrow keys, click, or `setSelectionRange` during active typing | `aborted` | `selection-moved` | No corrective edits |
| 5 | Target removed, detached, or replaced by a cloned node | `aborted` | `target-gone` | No edits to a replacement field |
| 6 | Target hidden (`display:none`, `visibility:hidden`, `hidden`, removed from layout) | `aborted` | `visibility-hidden` or `target-gone` | No further edits |
| 7 | Target becomes `readOnly` or `disabled` mid-session | `aborted` | `target-readonly` | No further edits |
| 8 | Active tab switched, locked tab closed, or tab reloaded | `aborted` / `TG_EXTERNAL_ABORT` | `tab-or-window-changed` or `navigation` | No edits in any other tab; side panel reflects abort |
| 9 | Browser window loses focus or is minimized | `aborted` | `tab-or-window-changed` or `lock-lost` | No further edits |
| 10 | Page hidden (`document.visibilityState === "hidden"`) | `aborted` | `visibility-hidden` | No further edits |
| 11 | Page navigation or reload during countdown or active typing | `aborted` (or context destroyed plus external abort) | `navigation` or `tab-or-window-changed` | No resume after reload; record cleared |
| 12 | Physical typing, paste, drop, or IME input during active or paused locked typing | `aborted` | `input-detected` | No Typegait edits after abort |
| 13 | Page script changes field value outside Typegait's edit window | `aborted` | `input-detected` or `verification-failed` | No overwrite attempt |
| 14 | Capture on password field | `error` | `unsupported-target` | Zero edits; HUD shows `Error: ...` |
| 15 | Capture on non-editable element, unsupported input type (`number`), iframe, shadow-root field, nested/rich/multiline or unverifiable contenteditable | `error` | `unsupported-target` | Zero edits; HUD shows `Error: ...` |
| 16 | Capture on disabled or read-only field | `error` | `target-readonly` | Zero edits; HUD shows `Error: ...` |
| 17 | Capture with text selected, caret outside the root, or unverifiable caret | `error` | `selection-moved` (`unsupported-target` for unreadable input/textarea selection endpoints) | Zero edits; HUD shows `Error: ...` |
| 18 | Capture on existing plain content with a collapsed caret in an input, textarea, contenteditable, or email field | `completed` | n/a | Typed segment equals pasted text; existing prefix and suffix preserved and verified (email: whole value only) |
| 19 | Newline text on single-line input or `contenteditable` | `error` | `unsupported-target` | Zero edits; HUD shows `Error: ...` before first edit |
| 20 | Final value longer than the field's `maxLength` given existing content | `error` | `unsupported-target` | Zero edits; rejected in preflight; HUD shows `Error: ...` |
| 21 | Site formatter or page script alters or rejects an edit | `aborted` | `verification-failed` | No retry or forced overwrite |
| 22 | Unsolicited external abort from supervisor or extension | `aborted` | `external` | No further edits; side panel notified |
| 23 | Pause during active typing or a wait, then Continue | `paused` then `active` | n/a | Remaining delay preserved; no edits while paused; locked field and guards stay active; Continue button/label on panel, HUD, and shortcut |
| 24 | Live speed trim while active, with a pinned pause ahead | `active` | n/a | Remaining unpinned delays scale (including un-elapsed portion of current wait); pinned pause stays exact |
| 25 | After any abort, wait without user action | remains `aborted` | unchanged | No auto-resume, no auto-retarget, no auto-retry; new `TG_ARM` required |
| 26 | Successful session with typos, rewinds, pauses, Unicode, and textarea newlines | `completed` | n/a | Typed segment equals normalized pasted text exactly; whole field equals prefix + pasted text + suffix (empty field: field equals pasted text exactly) |
| 27 | Service worker suspended while session runs | session unaffected by suspension alone | n/a | Session state remains in content script; supervisor rehydrates record from `chrome.storage.session` |
| 28 | Inspect storage, console, and network during a session | n/a | n/a | Storage holds only `typegait.activeSession` (JSON IDs); no pasted text in storage/logs; no network requests from extension |
| 29 | Capture on a focused field with existing content placed at a mid-field collapsed caret | `completed` | n/a | Pasted text inserted at the locked caret; existing prefix and suffix unchanged; whole field and caret verified after every edit |
| 30 | Capture failure with a non-`TargetRejection` exception | `error` | `error` | Zero edits; HUD shows `Error: Could not lock the selected field.` |
| 31 | Pause during countdown before any field is locked, wait, Continue | `paused` then `countdown` | n/a | Frozen `countdownRemainingMs` preserved with no `targetLabel`; countdown does not tick, no field is captured or locked, and no edits occur while paused; Continue restarts the frozen remainder and then captures and types exactly |
| 32 | Fast pacing: Warp preset (1,000 WPM), Turbo (350 WPM), and custom 2,000 WPM ceiling | plan feasible; `completed` | n/a | Validated target range 10–2,000 WPM; minute-scale plans at 350/1,000/2,000 WPM are feasible; exact text completion still holds |

During the editable countdown, focus changes and page input are not locked; the field focused at capture has its current content and, where exposed, caret snapshotted at capture time.

Observed browser E2E coverage on 2026-12-24 maps to these rows as follows: row 1 for HUD Stop only (side panel Stop and the abort shortcut are covered by unit/jsdom/background tests), row 2 for focus change, row 8 for active tab switch through the background supervisor, rows 14 and 15 for password, number-input, and non-editable capture rejection, rows 18 and 29 for existing-content preservation around a mid-field caret in a text input, row 19 for newline rejection on a single-line input, row 23 for HUD Pause/Continue and side-panel Pause/Continue while active, row 24 for live speed trim through the UI without a pinned pause (pinned-wait semantics are covered by unit tests), parts of row 26 (exact completion into an empty text input clean and with mistakes and rewinds enabled, textarea newlines, and HUD Pause/Continue; those E2E fixtures use ASCII-only samples, so Unicode is covered by unit tests rather than browser E2E), row 31 for countdown pause/Continue before lock, and row 32 for exact typing with the Warp preset (1,000 WPM) and at the 2,000 WPM ceiling (Turbo 350 WPM feasibility is covered by core tests). Rows 3-7, 9-13, 16-17, 20-22, 25, 27-28, and 30 and the remaining parts of the scenarios above are expectations backed by unit/jsdom/background tests where applicable or remain manual checks; see [COMPATIBILITY.md](COMPATIBILITY.md).

## 15. Known limitations

- Page scripts can modify the DOM asynchronously; Typegait detects mismatches at guard and verification points and aborts, but cannot prevent all later modifications, including changes after completion.
- No hard real-time guarantees; timers can be delayed under load, and focus/tab transitions can race with an in-flight edit before an abort lands.
- Unsupported targets listed in section 11 cannot be used at all in v0.1.
- `contenteditable` is best-effort and limited to plain inline single-line editing-host content with a collapsed caret in v1; rich, block-markup, nested, or multiline editors are rejected.
- `<input type="email">` is tracked by value only because Chromium exposes no selection API; caret position is not independently verified, and any edit that is not exactly one atom inserted or one grapheme deleted aborts.
- Existing content is preserved around the locked caret and never cleared automatically. Clearing or editing outside the locked caret is not performed.
- Password detection is by input type and editability, not by reading page intent. A site that collects secrets in a normal text input will not be detected; do not use Typegait on credential or payment fields.
- If the content script cannot be reached (for example, the tab navigated or the page is restricted), the background supervisor can only clear the session record and notify extension pages; there is no target left to type into.
