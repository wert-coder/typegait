# Typegait Compatibility Matrix

**Status date:** 2026-12-24
**Implementation status:** v0.1.0 is implemented and locally verified as recorded in [DEVLOG.md](DEVLOG.md). The Playwright Chromium run on 2026-12-24 against the built unpacked extension covers the fixture paths marked Verified below, including Warp (1,000 WPM) and 2,000 WPM exact completion, side-panel and HUD Pause/Continue, and countdown pause/Continue before any field is locked; other rows reflect implemented behavior checked by unit, jsdom, or mocked-background tests, or remain manual checks. Compatibility on arbitrary real sites remains best-effort and is not exhaustively verified.

## Status definitions

| Status | Meaning |
| --- | --- |
| **Target** | Primary v0.1 support scope. Exact verification applies; see "Verification status" for which paths were exercised in browser E2E versus unit/jsdom tests. |
| **Planned** | Designed for a later version or not supported in v0.1. |
| **Best-effort** | Eligible when the page exposes a plain supported adapter target and does not interfere with edits. Strict verification still applies; any mismatch aborts with `verification-failed`. No retries or framework-specific overrides. |
| **Unsupported** | Rejected at capture, blocked by the browser, or outside the extension's reach. No edits are attempted. |

## Fields and editors

| Target | Status (v0.1) | Behavior | Verification approach |
| --- | --- | --- | --- |
| `<input type="text">` | Target | Primary adapter. Selected at capture when focused, editable, visible, supported, and holding a collapsed caret; existing content is allowed and preserved. Typing inserts at the locked caret. | Native `value`, `selectionStart`, `selectionEnd` read back after every edit and compared to the expected whole field (`prefix + typed segment + suffix`) and caret. |
| `<input type="search">` | Target | Same adapter as text. | Same as text input. |
| `<input type="email">` | Target | Same input adapter, but Chromium exposes no selection API for email inputs. Existing content is allowed and preserved; edits use native editing commands only and the internal caret is browser-managed. Browser validation UI does not affect whole-value verification; any value change other than an exact single-atom insertion or deletion aborts. | Value-only capture and verification (`UNKNOWN_CARET = -1`); whole value read back after every edit and compared to the expected value. Caret position is not independently verifiable. |
| `<input type="url">` | Target | Same adapter as text. | Same as text input. |
| `<input type="tel">` | Target | Same adapter as text. Site-side phone formatting is best-effort only and usually causes an abort. | Same as text input. |
| `<textarea>` | Target | Supports newlines (LF after normalization of CR/CRLF). Existing content is allowed and preserved; typing inserts at the locked collapsed caret. | Native `value` and selection offsets read back after every edit and compared to the expected whole field (`prefix + typed segment + suffix`) and caret. |
| Plain `contenteditable` | Best-effort | Plain inline editing-host root with single-line text and a verifiable collapsed caret in v1; existing plain text is allowed and preserved. Any newline in the plan, rich/block markup, nested editable regions, or multiline content is rejected before the first edit. | Plain text content, DOM selection, and structural plainness checked after every edit; whole expected field (`prefix + typed segment + suffix`) and caret compared; mismatch aborts. |
| React / Vue and other controlled inputs or textareas | Best-effort | Adapter dispatches input events so framework state can observe edits. If the framework reverts, reformats, or defers the edit, the session aborts; nothing is forced or retried. Existing content is preserved. | Same native `value` and selection reads as the underlying element; full expected-string equality. |
| Framework editors backed by `contenteditable` | Best-effort | Only if the contenteditable host is plain inline, single-line, and has a verifiable collapsed caret. Multiline rich editors effectively fall outside v1. | Plain text content and DOM selection checks; abort on markup or caret mismatch. |
| Text fields with `maxlength` shorter than the resulting text | Unsupported | Rejected before any edit during adapter preflight (`unsupported-target`, phase `error`) when the existing value length plus the net characters added by the plan exceeds `maxLength`. | Preflight length check; existing content counts toward the limit. |
| `pattern`, masks, or auto-formatting page scripts | Best-effort | Constraints and scripts are never bypassed. Reformatting, rejection, or caret shifts trigger an abort. | Full read-back mismatch produces `verification-failed` or `selection-moved`. |
| `<input type="password">` and secure credential fields | Unsupported | Always rejected at capture with `unsupported-target` and phase `error` (zero edits). Never adapted, even if focused during countdown. | Eligibility check rejects before any edit. |
| Other input types (`number`, `date`, `checkbox`, `radio`, `file`, `range`, `color`, `hidden`, etc.) | Unsupported | Rejected at capture with `unsupported-target` (phase `error`, zero edits). | Eligibility check. |
| `<select>`, buttons, links, media elements, generic non-editable elements | Unsupported | Rejected at capture as non-editable (`unsupported-target`, phase `error`, zero edits). | Eligibility check. |
| Disabled, read-only, or `aria-disabled` targets | Unsupported | Rejected at capture with `target-readonly` (phase `error`, zero edits). If the state changes mid-session, abort with `target-readonly` (phase `aborted`). | Property and ARIA checks at capture, after waits, and after edits. |
| Existing content in any supported adapter | Target | Allowed and preserved; never cleared. Capture snapshots the full content and, where available, the locked caret (email: value only, `UNKNOWN_CARET = -1`); typing inserts at that caret, so the typed segment equals the pasted text and the whole field ends as existing prefix + pasted text + existing suffix. In an empty field the final field equals the pasted text exactly. | Whole-field verification against `prefix + typedSegment + suffix` and expected caret after every edit (email: whole value only). Non-collapsed selections are rejected with `selection-moved` (phase `error`). |
| Hidden or unrendered fields (`display:none`, `visibility:hidden`, `hidden`, detached) | Unsupported | Rejected at capture (phase `error`, zero edits). If hidden mid-session, abort with `visibility-hidden` or `target-gone` (phase `aborted`). | Visibility and connectivity checks. |

## Frames, shadow DOM, and custom editors

| Target | Status (v0.1) | Behavior | Notes |
| --- | --- | --- | --- |
| Top-level document fields | Target | The content script is injected into the top frame of the target tab. | Normal path. |
| Fields inside iframes (same-origin or cross-origin) | Unsupported in v0.1; planned future for same-origin | Not injected into frames in v0.1. `document.activeElement` in the top document would be the iframe element, which is not an editable adapter target. | Would require frame-targeted injection and capture logic. Cross-origin frames remain out of scope. |
| Fields inside open shadow roots | Unsupported in v0.1; planned future | `document.activeElement` resolves to the shadow host, not the inner input, so the target is rejected. Typegait's own HUD uses an open shadow root and does not use this path. | `composedPath`/shadow-root adapter work is future. |
| Fields inside closed shadow roots | Unsupported | Not accessible to content scripts. | No planned support. |
| Canvas-based editors and custom-rendered editors (for example canvas text areas, web-based design or code canvases) | Unsupported | No DOM field value or selection exists to verify. | Out of scope for the browser extension. |
| Complex rich-text editors (docs-style or structured editors) | Unsupported in v0.1 | Multiline, markup-driven, or custom selection models do not meet v1 plain single-line contenteditable rules. | Multiline contenteditable is deferred. |
| Browser autofill or password managers writing into the field | Not controlled | Any non-Typegait mutation of the field during a session triggers `input-detected` or `verification-failed` and aborts. | Disable autofill intervention on test fields or expect an abort. |

## Browsers and environments

| Environment | Status (v0.1) | Notes |
| --- | --- | --- |
| Google Chrome desktop | Target | Version 116 or newer (manifest `minimum_chrome_version` is `116`), Manifest V3, side panel API, `chrome.scripting`, `chrome.storage.session`, `chrome.commands`. Playwright Chromium E2E passed against unpacked `dist/`; branded Google Chrome was not separately run. |
| Microsoft Edge desktop (Chromium) | Target | Version 116 or newer expected; same extension APIs. Not separately E2E verified. |
| Other Chromium desktop browsers (Brave, Opera, Vivaldi, etc.) | Planned | Expected to work if MV3 side panel APIs match; unverified. |
| Firefox | Planned (future) | Not implemented or tested. Would need WebExtension shell changes (for example `sidebarAction`). The TypeScript core is reusable. |
| Safari | Unsupported | Out of scope. |
| Chromium mobile | Unsupported | Desktop extension only. |
| Native desktop app (Tauri/Rust) | Planned (future, separate deliverable) | Does not exist. Deferred per [ADR-0002](ADR/0002-browser-first-typescript-core.md). |
| `http://` and `https://` pages | Target | Covered by `host_permissions`. |
| `file://` local pages | Unsupported | Not in `host_permissions`. |
| `chrome://`, `edge://`, extension pages, browser Web Store pages | Unsupported | Restricted by the browser; content scripts cannot be injected. |
| Built-in PDF viewer | Unsupported | Browser-internal viewer, not a normal editable DOM page. |
| Browser chrome (address bar, bookmarks bar, tab strip, browser side panels) | Unsupported | Extensions cannot type into browser UI. |
| Other applications and operating-system windows | Unsupported | Outside the browser extension. |

## Verification approach by adapter

- **Input and textarea targets.** Eligibility requires the element to be the focused, visible, editable target with a verifiable collapsed caret (`selectionStart === selectionEnd`). `<input type="email">` has no selection API in Chromium and is captured and verified by value only (`UNKNOWN_CARET = -1`). Existing content is allowed and preserved. After each append or backspace, the adapter tries a native editing command (`execCommand('insertText')` / `execCommand('delete')`) and, only if the field stayed unchanged, a `setRangeText` + `InputEvent` fallback (normal inputs and textareas; textarea line-break typing skips the native command and uses the fallback directly; email uses native editing commands only). After every attempt it reads native `value` and selection offsets where available and compares the full value with the expected state `prefix + typedSegment + suffix` and the expected caret. The final check compares the whole field with the expected state built from the initial snapshot and applied ops (email: whole value only); the core's `validatePlan` already proved the typed segment equals `plan.text` before arming. Any difference aborts.
- **Contenteditable targets.** Eligibility requires a plain inline editing-host root, focused, with single-line text and a verifiable collapsed caret inside the root. Existing single-line content is allowed and preserved. After each edit, the adapter reads `textContent` and DOM selection offsets, preferring a native editing command and falling back to a `Range` insertion/deletion plus `InputEvent` only if the DOM stayed unchanged. Any structural, textual, or caret mismatch aborts. This is best-effort by design.
- **Framework-controlled fields.** Edits fire the input events a real edit would produce and then read the DOM synchronously. If framework state reconciliation changes the value or caret, the read-back differs and the session aborts. No framework internals are poked beyond standard DOM events.
- **Rejected targets.** Capture validation rejects password, unsupported, disabled/read-only, non-collapsed-selection, rich/nested/multiline contenteditable, and newline-incompatible targets before any edit. Capture or preflight rejection ends in phase `error` with zero edits and HUD `Error: ...`, with codes `unsupported-target`, `target-readonly`, or `selection-moved` (`error` for an unexpected capture exception). Existing content is never a rejection reason.
- **Runtime hazards.** Focus, selection, DOM identity, editability, visibility, page visibility, navigation, physical input, and tab/window changes are guarded as described in [SAFETY.md](SAFETY.md). Runtime aborts after lock use phase `aborted`; successful completion uses `completed`.

## Expected failure modes on real sites

Even for Target adapters, a session aborts instead of forcing a result when:

- a page script rewrites, masks, or validates the value differently from the expected text;
- the field is inside a custom component that reverts DOM edits or keeps its own state out of sync;
- autofill, a password manager, or another extension writes to the field during the session;
- `maxlength` truncates the text or the browser sanitizes characters;
- the page hides, disables, detaches, or re-renders the field mid-session;
- the page navigates (including some single-page route changes) or the tab loses focus.

These are safety aborts, not corruption. The user fixes the field and starts a new session if appropriate.

## Verification status and observed coverage

Local verification on 2026-12-24: `npm run verify` passed (strict typecheck, 316 Vitest tests in 12 files, build); `npm run test:e2e` passed 17 Playwright tests in Chromium against the built unpacked extension; `npm run package` produced `release/typegait-0.1.0.zip`. The browser E2E scope is the fixture page's text input (clean, with mistakes/rewinds, existing content at a mid-field caret, Warp 1,000 WPM, and the 2,000 WPM ceiling), multiline textarea, plain contenteditable, HUD Pause/Continue and Stop, side-panel Pause/Continue while active (with the panel tab in the background), countdown Pause/Continue before lock, live speed trim, focus-change and tab-switch aborts, capture/preflight rejections in phase `error` (password, number input, non-editable element, newline plan on a single-line input) with zero edits and clean re-arm, and smoke checks. The table below separates those observed browser results from unit/jsdom coverage and remaining manual checks.

| Fixture / check | Expected result | Status |
| --- | --- | --- |
| Empty `input[type=text]` | Completed session leaves exact text; clean and with mistakes/rewinds resolved | Verified in Playwright E2E |
| Empty `input[type=search]`, `email`, `url`, `tel` | Completed session leaves exact normalized text; email uses value-only tracking (`UNKNOWN_CARET = -1`) | Adapter behavior covered by Vitest/jsdom; browser E2E pending |
| Empty `textarea` with multiline text | Completed with exact LF-normalized text and selection | Verified in Playwright E2E |
| Non-empty `input[type=text]` with collapsed caret (including mid-field) | Completed with typed segment equal to pasted text, existing prefix and suffix preserved, and whole field verified as prefix + pasted text + suffix | Verified in Playwright E2E (mid-field caret insertion) |
| Non-empty `textarea` and plain contenteditable with collapsed caret | Completed with typed segment equal to pasted text, existing prefix and suffix preserved, and whole field verified as prefix + pasted text + suffix | Covered by Vitest/jsdom; browser E2E pending |
| Non-empty `input[type=email]` | Completed with value-only tracking (`UNKNOWN_CARET = -1`) and native editing commands; whole value verified; caret not independently checked | Covered by Vitest/jsdom; browser E2E pending |
| Plain single-line `contenteditable` | Completes when plain; aborts with `verification-failed` or lock loss if the page mutates or structures content | Plain completion verified in Playwright E2E; mutation/abort paths covered by Vitest/jsdom |
| Controlled-input fixture that accepts or reverts dispatched input events | Completes in accepting case; aborts in reverting case | Verification behavior covered by Vitest/jsdom; browser E2E pending |
| Focused password field | Capture rejected in phase `error`; existing value untouched; zero edits; clean re-arm afterwards | Verified in Playwright E2E |
| Non-editable element and `number` input | Capture rejected in phase `error`; zero edits | Verified in Playwright E2E |
| Non-collapsed selection, rich/nested/multiline contenteditable, disabled/read-only/aria-disabled fields | Capture rejected in phase `error`; zero edits | Covered by Vitest/jsdom; browser E2E pending |
| Newlines with single-line input | Rejected before any edit with phase `error`; zero edits | Verified in Playwright E2E |
| Newlines with contenteditable | Rejected before any edit with phase `error` | Covered by Vitest/jsdom; browser E2E pending |
| `maxlength` too small for existing content + plan | Rejected in preflight with phase `error`, `unsupported-target`; zero edits | Covered by Vitest/jsdom; browser E2E pending |
| Formatting page script or runtime truncation | Aborts with `verification-failed` (phase `aborted`); no retry | Covered by Vitest/jsdom; browser E2E pending |
| Focus change | Aborts with `focus-change` and phase `aborted`; partial prefix locked, other field untouched | Verified in Playwright E2E |
| Caret move, target removal, target hidden, target disabled | Aborts with matching reason code and phase `aborted`; no further edits | Covered by Vitest/jsdom; browser E2E pending |
| Active tab switch during a session | Aborts in phase `aborted`; side panel notified; partial text locked, no edits in other fields | Verified in Playwright E2E |
| Tab close, window blur/focus change, navigation, page hidden | Aborts in phase `aborted`; side panel notified; no edits in other fields | Covered by Vitest/jsdom and mocked-background tests; browser E2E pending |
| Live speed trim while active | Remaining unpinned delays scale; HUD and side panel reflect the factor; exact text still completes; factor resets after completion | Verified in Playwright E2E (unpinned run; pinned-wait semantics covered by Vitest) |
| Physical typing or page script inserting text mid-session | Aborts with `input-detected` or `verification-failed` | Covered by Vitest/jsdom; browser E2E pending |
| Field inside iframe and field inside open shadow root | Not selectable; capture rejects ineligible top-level `activeElement` in phase `error` | Eligibility logic covered by Vitest/jsdom; browser E2E pending |
| Canvas editor | Not selectable; capture rejects in phase `error` | Eligibility logic covered by Vitest/jsdom; browser E2E pending |
| `file://` page and `chrome://` page | Content script cannot be injected; no session starts | Not injectable by permission design; manual browser check pending |
| HUD Stop button | Aborts session, locks partial text, other field untouched | Verified in Playwright E2E |
| Fast pacing: Warp preset (1,000 WPM) and custom 2,000 WPM ceiling | Plan is feasible and reports the target WPM; typing completes exactly in the locked field with no edits elsewhere | Verified in Playwright E2E (Warp preset and 2,000 WPM ceiling); Turbo (350 WPM) and fast-target feasibility at 350/1,000/2,000 WPM covered by Vitest core tests |
| HUD Pause/Continue | Freezes typing while paused; the paused HUD control reads **Continue**; continuing completes exact text | Verified in Playwright E2E |
| Side-panel Pause/Continue while typing | Panel dock reads **Continue** while paused (panel tab in the background so focus stays on the target field); continuing completes exact text; live speed trim stays available | Verified in Playwright E2E |
| Countdown pause/Continue before lock | Freezes the remaining countdown with no field captured or locked; **Continue** restarts the frozen remainder, then capture and typing complete exactly | Verified in Playwright E2E |
| Keyboard shortcut routing (Alt+Shift+P / Alt+Shift+X) | Commands reach the registered active-session tab when one exists, falling back to the active tab | Command routing covered by mocked-background Vitest tests; real browser shortcut dispatch and rebinding are manual checks |
| Extension smoke path | Service worker loads, side panel renders manifest name and live plan summary | Verified in Playwright E2E |

Manual checks still pending or partial: unpacked load in branded Chrome and Edge, browser-chrome refusal, live keyboard shortcuts and shortcut rebinding at `chrome://extensions/shortcuts`, inspecting storage contents during and after a session, and real-site hardening beyond the fixture page (including email and non-input existing-content behavior in a browser). Automated checks observed locally are recorded in [DEVLOG.md](DEVLOG.md).

When compatibility findings are recorded later, summarize test fixture behavior in this document. Do not commit raw logs, terminal captures, HAR files, or screenshots containing personal, account, or device data.
