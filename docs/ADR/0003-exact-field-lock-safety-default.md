# ADR-0003: Exact-Field Lock as the Mandatory Safety Default

- **Status:** Accepted
- **Date:** 2026-12-24
- **Version note:** Written for the initial browser release; the current extension release is v0.3.0 (engine 1.3.0). Decision 4 was amended on 2026-12-25 (explicit, never-automatic Continue after a resumable safety-guard abort; optional keyboard-lock mode). Decisions 3, 4, and 6 were amended on 2026-12-25 for Revision 3: switching tabs/windows or hiding the page no longer aborts an active session; closing or navigating the owning tab stays terminal; `contenteditable` stays single-line only.
- **Related:** [SAFETY.md](../SAFETY.md), [PLAN.md](../PLAN.md), [COMPATIBILITY.md](../COMPATIBILITY.md), [CONTRACTS.md](../CONTRACTS.md)

## Context

An earlier draft left open whether Typegait should offer a permissive "any-field" mode that keeps typing wherever focus lands, alongside a strict locked mode. The question mattered because strictness reduces the number of sites where Typegait works, while permissiveness risks typing into the wrong field, a password field, or a field the user cannot edit.

Additional constraints:

- Browsers let page scripts mutate focus, DOM structure, and field values asynchronously.
- Frameworks and rich editors may accept, reformat, or reject programmatic edits.
- Typegait's promise is that a completed session's typed segment equals the pasted text exactly at the locked caret, and the whole field equals its captured initial content with that text inserted.

## Decision

1. **Exact DOM field lock is mandatory.** Every session captures `document.activeElement` at the end of the countdown and locks that exact element. There is no any-field mode and no unsafe mode.
2. **Eligibility is strict.** Supported, editable, visible, non-password fields with a verifiable collapsed caret are captured: `input` types `text`, `search`, `email`, `url`, `tel`, `<textarea>`, and plain inline `contenteditable`. Existing content is allowed and preserved; typing inserts at the locked caret, preserving any existing prefix and suffix. Password fields, non-editable targets, unsupported types, nested or rich/multiline `contenteditable`, non-collapsed or unverifiable selections, and newline-incompatible text are rejected before any edit with phase `error` and zero edits. Email inputs have no caret API in Chromium and are captured and verified by value only (`UNKNOWN_CARET = -1`) using native editing commands.
3. **Hard abort on any violation.** Focus moving to another element, caret/selection drift, target removal or hidden state, closing or navigating the owning tab, unexpected or physical typing, verification mismatch, timeout, and internal errors terminate the session immediately with a reason code from `src/shared/messages.ts`. Runtime aborts after lock end in phase `aborted`; capture or preflight rejection ends in phase `error` with zero edits. *(Amended 2026-12-25, Revision 3: switching tabs or windows, window blur, focusing browser UI, and page visibility changes do not abort; the session keeps typing in the original locked tab. Each tab tracks its own session. Closing or navigating the owning tab remains terminal.)*
4. **No automation recovery.** Typegait never auto-resumes into a new field, never auto-retargets, and never auto-retries after an abort. Re-arming is an explicit user action. *(Amended 2026-12-25: a safety-guard abort after lock may retain a recovery snapshot and offer one explicit, never-automatic user **Continue**; it re-verifies the exact same locked field — connected, visible, editable, focused, expected value, expected caret/selection — before resuming remaining ops, and refuses safely with no edit on any mismatch. User Stop, external/supervisor aborts, closing or navigating the owning tab, capture errors, and completion are never resumable. Optional keyboard-lock mode (default on) cancels stray trusted key presses inside the page during running phases without aborting, while keeping Stop/emergency shortcuts available; see [SAFETY.md](../SAFETY.md) and [CONTRACTS.md](../CONTRACTS.md).)*
5. **Verify, never force.** Every edit is read back synchronously and compared to the expected whole-field state: `prefix + typedSegment + suffix` plus caret for normal inputs, textareas, and `contenteditable`; whole value only for email inputs. Typed ops insert at the locked caret and only edit that segment, never the existing prefix or suffix. A mismatch aborts with `verification-failed` or `selection-moved`; Typegait does not overwrite or patch around rejections.
6. **Honest surface limits.** `contenteditable` is best-effort and single-line (through v0.3). Iframes, shadow-root fields, closed shadow roots, canvas editors, browser chrome, and other apps are unsupported.
7. **Partial text may remain on abort.** Stop & Release and other aborts stop all work and release the lock, but do not roll back edits already applied.

## Consequences

### Positive

- A completed session gives a strong, checkable guarantee: the typed segment equals the normalized pasted text at the locked caret, and the whole field equals the captured initial content with that text inserted; an empty field therefore equals the pasted text exactly. Existing prefix and suffix are preserved and verified.
- The most dangerous failure modes (wrong field, password field, silent field rewrite) end in rejection or abort rather than silent corruption.
- Safety behavior is testable as explicit guards and reason codes rather than best-effort heuristics.
- Users always retain a visible, immediate stop path through the side panel, HUD, and keyboard shortcut.

### Negative and accepted

- Some sites and editors will not work: canvas editors, complex rich editors, iframe-contained fields, shadow DOM fields, fields with masks or strict formatting, and fields that reject synthetic input.
- Users must re-arm after any abort or edit change; this is deliberate friction.
- Aborted sessions can leave partial or typo-containing text in the field, which the user must clear or fix.
- There is no fallback "just type anyway" option for power users.

## Limitations and rationale

- **Page scripts can still mutate the DOM after editing.** Typegait checks before and after every edit and at completion. It aborts on mismatch but cannot freeze the DOM or prevent changes after completion. Strict verification is the only honest guarantee an extension can make.
- **Focus and tab transitions are asynchronous.** In-page checks usually react first; the background supervisor adds a second layer but cannot provide zero-latency preemption. An in-flight edit may land before an abort arrives.
- **Password detection is type-based.** `input[type=password]` is always rejected. A site that collects secrets in a normal text field cannot be detected automatically; the usage disclaimer applies.
- **Existing content is preserved, never cleared.** Typing inserts at the locked caret so a non-empty field ends as existing prefix + pasted text + existing suffix. Exact replay starts from an empty typed segment; the whole field is verified against the captured snapshot plus the typed ops. Automatic clearing would itself be a destructive edit before verification.
- **Email inputs are value-only.** Chromium exposes no selection API for `<input type="email">`. Capture stores the full value with `UNKNOWN_CARET = -1`, verification compares the whole value only, and edits use native editing commands; the result must be exactly the previous value with one atom inserted or deleted, or the session aborts. Caret position is not independently verified.
- **No retries.** A transient framework re-render that reverts an edit triggers an abort. That is intentional: retrying would hide state divergence and could compound corruption.

## Alternatives considered

- **Any-field or unsafe mode.** Rejected. It would allow typing into password fields, non-editable targets, and unexpected elements, directly violating the product's safety promise.
- **Auto-retarget on focus loss.** Rejected. Focus loss is exactly when the user may have clicked elsewhere; switching targets silently could type into the wrong field.
- **Best-effort typing with retry/overwrite.** Rejected. It masks framework and page-script behavior, risks duplicating or corrupting characters, and breaks the exactness invariant.
- **Clear and retype automatically after abort.** Rejected. Additional edits after abort can destroy user data and remove the user's control over the field.
- **Clear non-empty fields and start from empty.** Rejected. Clearing would be a destructive edit before verification and could destroy user data. Instead, Typegait captures existing content, inserts at the locked caret, and verifies the whole field against prefix + typed segment + suffix.

## Follow-ups

- `CONTRACTS.md` now specifies existing-content handling (typed insertion at the locked caret, expected state `prefix + typedSegment + suffix`), the email value-only caret caveat (`UNKNOWN_CARET = -1`), and capture/preflight rejection in phase `error` with zero edits versus runtime aborts in phase `aborted`. Remaining clarifications are tracked in [PLAN.md section 14](../PLAN.md#14-open-contract-follow-ups).
- Every abort condition in this ADR is mapped to a kill-switch test in [SAFETY.md section 14](../SAFETY.md#14-kill-switch-test-checklist).
