# Typegait Compatibility Matrix

**Status date:** 2026-12-24
**Implementation status:** v0.1.0 is in progress. Real-browser end-to-end verification is pending as this document is written. The statuses and behaviors below are design intent from [CONTRACTS.md](CONTRACTS.md), [SAFETY.md](SAFETY.md), and [PLAN.md](PLAN.md); they are not verified compatibility results.

## Status definitions

| Status | Meaning |
| --- | --- |
| **Target** | Primary v0.1 support scope. The target is intended to work with exact verification. E2E verification pending. |
| **Planned** | Designed for a later version or dependent on pending implementation. Not supported in v0.1, or not yet verifiable. |
| **Best-effort** | Eligible when the page exposes a plain supported adapter target and does not interfere with edits. Strict verification still applies; any mismatch aborts with `verification-failed`. No retries or framework-specific overrides. |
| **Unsupported** | Rejected at capture, blocked by the browser, or outside the extension's reach. No edits are attempted. |

## Fields and editors

| Target | Status (v0.1) | Behavior | Verification approach |
| --- | --- | --- | --- |
| `<input type="text">` | Target | Primary adapter. Selected at capture if empty, editable, visible, and focused. | Native `value`, `selectionStart`, `selectionEnd` read back after every edit and compared to the expected replay prefix. |
| `<input type="search">` | Target | Same adapter as text. | Same as text input. |
| `<input type="email">` | Target | Same adapter as text. Browser validation UI does not affect value verification; if the browser or page normalizes or strips input, abort. | Same as text input. |
| `<input type="url">` | Target | Same adapter as text. | Same as text input. |
| `<input type="tel">` | Target | Same adapter as text. Site-side phone formatting is best-effort only and usually causes an abort. | Same as text input. |
| `<textarea>` | Target | Supports newlines (LF after normalization of CR/CRLF). | Native `value` and selection offsets read back and compared to expected state. |
| Plain `contenteditable` | Best-effort | Single-line text only in v1; any newline in the text is rejected before the first edit. Plain hosts only. | Plain text content, DOM selection, and structural plainness checked after every edit; mismatch aborts. |
| React / Vue and other controlled inputs or textareas | Best-effort | Adapter dispatches input events so framework state can observe edits. If the framework reverts, reformats, or defers the edit, the session aborts; nothing is forced or retried. | Same native `value` and selection reads as the underlying element; full expected-string equality. |
| Framework editors backed by `contenteditable` | Best-effort | Only if the contenteditable host is plain and the text is single-line. Multiline rich editors effectively fall outside v1. | Plain text content and DOM selection checks; abort on markup or caret mismatch. |
| Text fields with `maxlength` shorter than the text | Unsupported | Rejected before any edit during adapter preflight (`unsupported-target`) when the final plan length exceeds `maxLength`. | Preflight length check. |
| `pattern`, masks, or auto-formatting page scripts | Best-effort | Constraints and scripts are never bypassed. Reformatting, rejection, or caret shifts trigger an abort. | Full read-back mismatch produces `verification-failed` or `selection-moved`. |
| `<input type="password">` and secure credential fields | Unsupported | Always rejected at capture with `unsupported-target`. Never adapted, even if focused during countdown. | Eligibility check rejects before any edit. |
| Other input types (`number`, `date`, `checkbox`, `radio`, `file`, `range`, `color`, `hidden`, etc.) | Unsupported | Rejected at capture with `unsupported-target`. | Eligibility check. |
| `<select>`, buttons, links, media elements, generic non-editable elements | Unsupported | Rejected at capture as non-editable (`unsupported-target`). | Eligibility check. |
| Disabled, read-only, or `aria-disabled` targets | Unsupported | Rejected at capture with `target-readonly` for disabled/read-only. If the state changes mid-session, abort with `target-readonly`. | Property checks at capture, after waits, and after edits. |
| Non-empty fields (any supported adapter) | Unsupported | Must be rejected at capture before locking; v0.1 does not clear fields because exact replay starts from empty. Adapters' `capture()` currently reads the existing value; the controller emptiness gate must enforce rejection. | Emptiness check at capture required. See [PLAN.md section 14](PLAN.md#14-open-contract-follow-ups). |
| Hidden or unrendered fields (`display:none`, `visibility:hidden`, `hidden`, detached) | Unsupported | Rejected at capture. If hidden mid-session, abort with `visibility-hidden` or `target-gone`. | Visibility and connectivity checks. |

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
| Google Chrome desktop | Target | Version 116 or newer (manifest `minimum_chrome_version` is `116`), Manifest V3, side panel API, `chrome.scripting`, `chrome.storage.session`, `chrome.commands`. E2E verification pending. |
| Microsoft Edge desktop (Chromium) | Target | Version 116 or newer expected; same extension APIs. Not separately E2E verified yet. |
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

- **Input and textarea targets.** Eligibility requires the element to be the focused, empty, visible, editable target. After each append or backspace, the adapter tries a native editing command (`execCommand('insertText')` / `execCommand('delete')`) and, only if the field stayed unchanged, a `setRangeText` + `InputEvent` fallback. After every attempt it reads native `value` and selection offsets and compares the full value with the expected replay string and expected caret position. The final check compares the full value with `plan.text`. Any difference aborts. The controller/capture gate must reject a non-empty field before locking; adapters alone do not.
- **Contenteditable targets.** Eligibility requires an editable editing-host, focused, plain host with single-line text. After each edit, the adapter reads `textContent` and DOM selection offsets, preferring a native editing command and falling back to a `Range` insertion/deletion plus `InputEvent` only if the DOM stayed unchanged. Any structural, textual, or caret mismatch aborts. This is best-effort by design.
- **Framework-controlled fields.** Edits fire the input events a real edit would produce and then read the DOM synchronously. If framework state reconciliation changes the value or caret, the read-back differs and the session aborts. No framework internals are poked beyond standard DOM events.
- **Rejected targets.** Capture validation rejects password, unsupported, non-collapsed-selection, disabled/read-only, and newline-incompatible targets before any edit (codes `unsupported-target`, `target-readonly`, `selection-moved`). A non-empty target must also be rejected before locking; this gate belongs to the session controller.
- **Runtime hazards.** Focus, selection, DOM identity, editability, visibility, page visibility, navigation, physical input, and tab/window changes are guarded as described in [SAFETY.md](SAFETY.md).

## Expected failure modes on real sites

Even for Target adapters, a session aborts instead of forcing a result when:

- a page script rewrites, masks, or validates the value differently from the expected text;
- the field is inside a custom component that reverts DOM edits or keeps its own state out of sync;
- autofill, a password manager, or another extension writes to the field during the session;
- `maxlength` truncates the text or the browser sanitizes characters;
- the page hides, disables, detaches, or re-renders the field mid-session;
- the page navigates (including some single-page route changes) or the tab loses focus.

These are safety aborts, not corruption. The user fixes the field and re-arms if appropriate.

## Verification status and planned coverage

Real browser E2E verification is pending as docs are being written. A fixture page and Playwright specs are being added under `tests/`, but no browser run is recorded yet and nothing in this matrix is backed by a published browser test run. The statuses below remain design intent until verified.

Planned Playwright fixtures and checks (to be implemented with the E2E suite):

| Fixture / check | Expected result | Status |
| --- | --- | --- |
| Fixture page with empty `input[type=text]`, `search`, `email`, `url`, `tel` | Completed session leaves exact text; typos and corrections resolved | Pending |
| Empty `textarea` with multi-paragraph text | Completed with exact LF-normalized text | Pending |
| Plain single-line `contenteditable` | Completes when plain, aborts with `verification-failed` if the page mutates or structures content | Pending |
| Controlled-input fixture that accepts or reverts dispatched input events | Completes in accepting case; aborts in reverting case | Pending |
| Focused password field, non-editable element, `number` input, non-empty field | Capture rejected; zero edits | Pending |
| Newlines with single-line input and contenteditable | Rejected before any edit | Pending |
| `maxlength` or formatting page script | Aborts with `verification-failed`; no retry | Pending |
| Focus change, caret move, target removal, target hidden, target disabled | Aborts with matching reason code; no further edits | Pending |
| Tab switch, tab close, window blur, navigation, page hidden | Aborts; side panel notified; no edits in other fields | Pending |
| Physical typing or page script inserting text mid-session | Aborts with `input-detected` or `verification-failed` | Pending |
| Field inside iframe and field inside open shadow root | Not selectable; capture rejects ineligible top-level `activeElement` | Pending |
| Canvas editor | Not selectable; capture rejects | Pending |
| `file://` page and `chrome://` page | Content script cannot be injected; no session starts | Pending |

Manual checks after the build is loadable: unpacked load in Chrome and Edge, password rejection, browser-chrome refusal, shortcut rebinding at `chrome://extensions/shortcuts`, and inspection that storage contains only `typegait.activeSession` with no text.

When compatibility findings are recorded later, summarize test fixture behavior in this document. Do not commit raw logs, terminal captures, HAR files, or screenshots containing personal, account, or device data.
