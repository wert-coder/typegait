# ADR-0003: Exact-Field Lock as the Mandatory Safety Default

- **Status:** Accepted
- **Date:** 2026-12-24
- **Related:** [SAFETY.md](../SAFETY.md), [PLAN.md](../PLAN.md), [COMPATIBILITY.md](../COMPATIBILITY.md), [CONTRACTS.md](../CONTRACTS.md)

## Context

An earlier draft left open whether Typegait should offer a permissive "any-field" mode that keeps typing wherever focus lands, alongside a strict locked mode. The question mattered because strictness reduces the number of sites where Typegait works, while permissiveness risks typing into the wrong field, a password field, or a field the user cannot edit.

Additional constraints:

- Browsers let page scripts mutate focus, DOM structure, and field values asynchronously.
- Frameworks and rich editors may accept, reformat, or reject programmatic edits.
- Typegait's promise is that a completed session leaves the field equal to the pasted text exactly.

## Decision

1. **Exact DOM field lock is mandatory.** Every session captures `document.activeElement` at the end of the countdown and locks that exact element. There is no any-field mode and no unsafe mode.
2. **Eligibility is strict.** Only empty, supported, editable, visible, non-password fields are captured: `input` types `text`, `search`, `email`, `url`, `tel`, `<textarea>`, and plain `contenteditable`. Password fields, non-editable targets, unsupported types, non-empty fields, and newline-incompatible text are rejected before any edit.
3. **Hard abort on any violation.** Focus loss, caret/selection drift, target removal or hidden state, tab or window change, navigation, hidden page, unexpected or physical typing, verification mismatch, timeout, and internal errors terminate the session immediately with a reason code from `src/shared/messages.ts`.
4. **No automation recovery.** Typegait never auto-resumes into a new field, never auto-retargets, and never auto-retries after an abort. Re-arming is an explicit user action.
5. **Verify, never force.** Every edit is read back synchronously and compared to the expected replay state. A mismatch aborts with `verification-failed`; Typegait does not overwrite or patch around rejections.
6. **Honest surface limits.** `contenteditable` is best-effort and single-line in v1. Iframes, shadow-root fields, closed shadow roots, canvas editors, browser chrome, and other apps are unsupported.
7. **Partial text may remain on abort.** Stop & Release and other aborts stop all work and release the lock, but do not roll back edits already applied.

## Consequences

### Positive

- A completed session gives a strong, checkable guarantee: field content equals the normalized pasted text exactly.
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
- **Empty-field rule.** Exact replay starts from empty, so non-empty fields are rejected rather than cleared. Clearing would itself be a destructive edit before verification.
- **No retries.** A transient framework re-render that reverts an edit triggers an abort. That is intentional: retrying would hide state divergence and could compound corruption.

## Alternatives considered

- **Any-field or unsafe mode.** Rejected. It would allow typing into password fields, non-editable targets, and unexpected elements, directly violating the product's safety promise.
- **Auto-retarget on focus loss.** Rejected. Focus loss is exactly when the user may have clicked elsewhere; switching targets silently could type into the wrong field.
- **Best-effort typing with retry/overwrite.** Rejected. It masks framework and page-script behavior, risks duplicating or corrupting characters, and breaks the exactness invariant.
- **Clear and retype automatically after abort.** Rejected. Additional edits after abort can destroy user data and remove the user's control over the field.
- **Allow non-empty fields by appending.** Rejected. Appending cannot produce a field equal to the pasted text, so completion would become a false claim.

## Follow-ups

- `CONTRACTS.md` should explicitly freeze the empty-target rule and clarify capture rejection codes/phase; see [PLAN.md section 14](../PLAN.md#14-open-contract-follow-ups).
- Every abort condition in this ADR is mapped to a kill-switch test in [SAFETY.md section 14](../SAFETY.md#14-kill-switch-test-checklist).
