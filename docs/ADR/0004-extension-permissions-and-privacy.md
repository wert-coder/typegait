# ADR-0004: Extension Permissions and Privacy

- **Status:** Accepted
- **Date:** 2026-12-24
- **Version note:** Written for the initial browser release; the current extension release is v0.3.1. The permission and privacy decisions below remain in effect; Revision 3 amended the session storage shape, and Revision 4 moved the toolbar action to the manifest-declared `popup.html` surface while keeping the side panel optional.
- **Related:** [SAFETY.md](../SAFETY.md), [ARCHITECTURE.md](../ARCHITECTURE.md), [PLAN.md](../PLAN.md), [ADR-0003](0003-exact-field-lock-safety-default.md)

## Context

Typegait needs to:

- show a compact toolbar popup to arm a session and optionally a persistent side panel while the user clicks a field in a web page;
- inject a content script only when a session is armed, not on every page view;
- run a background supervisor that tracks each tab's session and aborts it if its owning tab closes or navigates;
- receive pause/resume and abort keyboard shortcuts;
- remain fully local and offline, storing no pasted text or page content.

Manifest V3 permission choices affect user trust, the install warning, and store review. In particular, `activeTab` versus broad `http`/`https` host permissions is a real tradeoff.

## Decision

### Permissions and manifest entries

1. `permissions`:
   - `sidePanel` - host the optional per-tab browser side panel (the toolbar action opens the manifest-declared `popup.html`, which needs no separate permission).
   - `storage` - read and write the ids-only session records under `typegait.activeSession` in `chrome.storage.session` (a JSON array of `{ tabId, windowId, sessionId }`; legacy single-record values are still accepted on restore).
   - `scripting` - inject the content script on demand with `chrome.scripting.executeScript`.
2. `host_permissions`:
   - `http://*/*`
   - `https://*/*`
   These permit on-demand injection and messaging on normal web pages. No other schemes or origins are included.
3. `commands` (a manifest key, not a permission):
   - `toggle-pause` with suggested default `Alt+Shift+P`.
   - `abort-session` with suggested default `Alt+Shift+X`.
   Users can rebind both at `chrome://extensions/shortcuts`.
4. Do **not** request `tabs`, `activeTab`, `<all_urls>`, `webRequest`, `cookies`, `downloads`, or clipboard permissions.
5. The extension action click opens the manifest-declared compact popup (`action.default_popup: "popup.html"`). The popup holds no durable state: it rehydrates from the content script's authoritative `TG_GET_STATE` response, with the background's memory-only cached terminal state as fallback. The side panel remains available as an optional surface with per-tab `sidePanel.setOptions({ tabId, path, enabled })`; the worker does not call `setPanelBehavior`.
6. Manifest constraints that back these choices:
   - `minimum_chrome_version`: `"116"`, baseline for the Chromium extension APIs used (action popup, per-tab side panel options, `storage.session`, `scripting`, `commands`).
   - `background.service_worker`: `"background.js"`, a classic service worker bundled as an IIFE (not an ES module worker).
   - `content_security_policy.extension_pages`: `"script-src 'self'; object-src 'self'"`.
   - No declarative `content_scripts` key and no `web_accessible_resources`.

### Injection model

- There are no declarative `content_scripts` in the manifest. Nothing is injected into a page until the user arms a session.
- Before injecting, the extension pings the tab (`TG_PING`). If no content script responds, it injects the content script programmatically via `chrome.scripting.executeScript` and pings again.
- The content script initializes idempotently and loads the HUD only for sessions.

### Privacy rules

- No network requests from any extension context. No analytics, telemetry, accounts, or remote configuration.
- No remote code. All scripts are bundled into `dist/`; the MV3 content security policy forbids remote script loading.
- Pasted text, plans, and typed content stay in memory. They are never written to storage, logs, URLs, or the network.
- The only stored value is `typegait.activeSession` in `chrome.storage.session`: a JSON-encoded array of `{ tabId, windowId, sessionId }` records, one per live tab, written when `TG_STATE` reports `countdown`, `active`, or `paused` and removed for that tab on terminal phases and owning-tab close/navigation aborts (legacy single-record values are still accepted on restore). It contains identifiers only and is cleared at browser restart.
- Timeline labels and `SessionState.targetLabel` contain generic descriptions, never page data.
- No secrets or credentials are part of the extension.

## Why

- **`sidePanel`.** The side panel stays available as an optional persistent surface that can remain open while the user clicks the target field and follows live status. The primary toolbar popup is compact and closes when the user clicks the page, so the in-page HUD supplies Pause/Continue and Stop during live typing and a reopened popup rehydrates via `TG_GET_STATE`. Per-tab `sidePanel.setOptions` keeps panel-based sessions isolated per tab.
- **`storage`.** The background supervisor needs shared, worker-restart-safe per-tab records of which tabs own live sessions. `chrome.storage.session` keeps those records in memory for the browser session and avoids persisting anything across restarts. The background worker writes them when `TG_STATE` reports an active phase and removes a tab's record on terminal phases or owning-tab close/navigation aborts.
- **`scripting` + `http`/`https` host permissions.** Programmatic injection requires host access for the target tab. The user can arm from the popup or side panel, inject on demand, re-inject after the content script is missing (including after the popup closes on page click), and use keyboard commands routed by the background worker without depending on a fresh gesture grant. Limiting host permissions to `http` and `https` excludes `file://`, `chrome://`, `edge://`, extension pages, and other schemes.
- **No `tabs` permission.** Tab ids, window ids, and tab/window lifecycle events do not require `tabs`. Typegait does not need tab titles, favicons, or browsing history. Host permissions still technically grant URL access on matching pages; Typegait does not read, log, or store URLs beyond targeting the armed tab.
- **`commands` key.** The two keyboard commands are declared so the background worker receives them and the user can remap them in the browser's shortcut settings.

## Tradeoff: `activeTab` versus `host_permissions`

`activeTab` would avoid the "read and change all your data on all websites" install warning. It grants temporary host access to the active tab, typically after a user gesture such as clicking the action or invoking a command.

It is a poor fit for Typegait's flow:

- A session spans focus changes, countdown, pause, resume, and the popup closing when the user clicks the page; the content script must remain addressable for the whole session, including after the initial gesture is spent. The optional side panel can also stay open throughout.
- The background worker routes keyboard commands without a new action click, and the session may need re-injection after navigation or content-script loss, which a one-time grant does not cover well.
- The supervisor and timeout handling benefit from a stable host permission model rather than gesture-scoped grants.

Host permissions cost a broader install warning and closer store review. That cost is mitigated by on-demand injection (no always-on content scripts), no network, no text persistence, no analytics, and a documented minimal permission set.

## Consequences

### Positive

- Injection footprint is zero until the user arms a session.
- No page content is persisted or transmitted; the privacy claim is structural, not just policy.
- No `tabs`, web request, cookie, clipboard, or download permissions.
- Works on ordinary `http` and `https` pages, including local test fixture servers, without special scheme access.

### Negative and accepted

- The install prompt warns that Typegait can read and change data on `http`/`https` sites. Some users and reviewers will scrutinize that.
- `file://` pages, browser internal pages, the Chrome Web Store, and other restricted pages are unsupported.
- Adding any permission later (for example `optional_host_permissions` for `file://`) requires updating this ADR, the README, and tests. Optional permissions are deferred.

## Alternatives considered

- **`activeTab` only.** Rejected as fragile for the popup/side-panel session flow, supervisor aborts, command routing, and re-injection; see the tradeoff section.
- **Declarative `content_scripts` on all `http`/`https` pages.** Rejected. It injects code into every page view even when the user never uses Typegait, increasing attack surface and violating the on-demand design.
- **`<all_urls>` host permission.** Rejected. It includes schemes Typegait does not support; `http` and `https` are sufficient.
- **`tabs` permission.** Rejected as unnecessary for ids and lifecycle events and broader than needed.
- **Optional host permissions.** Deferred. It would add a per-origin consent flow and complicate the arm/inject path; can be revisited after v0.3.
