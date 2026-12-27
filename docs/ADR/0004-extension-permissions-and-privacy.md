# ADR-0004: Extension Permissions and Privacy

- **Status:** Accepted
- **Date:** 2026-12-24
- **Version note:** Written for the initial browser release; the current extension release is v0.3.1 with unreleased Phase 1 changes on a feature branch. The permission set is unchanged; Revision 3 amended the session storage shape, Revision 4 briefly moved the toolbar action to a manifest popup, and **Revision 5** (current) restores the side panel as the default toolbar surface and adds panel settings in `chrome.storage.local` plus the draft text in `chrome.storage.session` (see "Revision 5 amendment" below).
- **Related:** [SAFETY.md](../SAFETY.md), [ARCHITECTURE.md](../ARCHITECTURE.md), [PLAN.md](../PLAN.md), [ADR-0003](0003-exact-field-lock-safety-default.md)

## Context

Typegait needs to:

- show a side panel opened from the toolbar action to arm a session while the user clicks a field in a web page;
- inject a content script only when a session is armed, not on every page view;
- run a background supervisor that tracks each tab's session and aborts it if its owning tab closes or navigates;
- receive pause/resume and abort keyboard shortcuts;
- remain fully local and offline, storing no page content and keeping pasted text out of persistent storage.

Manifest V3 permission choices affect user trust, the install warning, and store review. In particular, `activeTab` versus broad `http`/`https` host permissions is a real tradeoff.

## Decision

### Permissions and manifest entries

1. `permissions`:
   - `sidePanel` - host the browser side panel and open it from the toolbar action via `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`.
   - `storage` - read and write the ids-only session records under `typegait.activeSession` in `chrome.storage.session` (a JSON array of `{ tabId, windowId, sessionId }`; legacy single-record values are still accepted on restore), the panel settings under `typegait.settings` in `chrome.storage.local`, and the panel's draft text under `typegait.draftText` in `chrome.storage.session`.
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
5. The extension action click opens the Chrome side panel: the manifest declares no `action.default_popup`, and on load, install, and startup the background worker calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` (failures swallowed). Per-tab `chrome.sidePanel.setOptions({ tabId, path, enabled })` points `http`/`https` tabs at `sidepanel.html?tabId=<id>`; a panel without a tab id targets the active `http`/`https` tab. Session state is never persisted in the panel: it rehydrates from the content script's authoritative `TG_GET_STATE` response, with the background's memory-only cached terminal state as fallback.
6. Manifest constraints that back these choices:
   - `minimum_chrome_version`: `"116"`, baseline for the Chromium extension APIs used (`sidePanel.setPanelBehavior` and per-tab side panel options, `storage.session`, `scripting`, `commands`).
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
- Plans, typed content, field values, URLs, and page content are never written to storage, logs, URLs, or the network.
- Three keys are stored, and nothing else:
  - `typegait.settings` in `chrome.storage.local`: `{ version, profileId, timingDraft, seedInput, disabledEventIds, pins }`. No pasted text, page content, field values, or URLs. Reads sanitize every field and fall back to defaults on bad or missing data; writes swallow failures.
  - `typegait.draftText` in `chrome.storage.session`: the pasted draft text from the side-panel text box, saved with a 150 ms debounce plus a `pagehide` flush and removed when the text is cleared. Session storage is memory-only and cleared at browser restart, so the draft survives closing and reopening the panel but is not persisted to disk.
  - `typegait.activeSession` in `chrome.storage.session`: a JSON-encoded array of `{ tabId, windowId, sessionId }` records, one per live tab, written when `TG_STATE` reports `countdown`, `active`, or `paused` and removed for that tab on terminal phases and owning-tab close/navigation aborts (legacy single-record values are still accepted on restore). Identifiers only.
- The background worker's session map, latest-state cache, and pace-timer deadlines are memory-only. Content scripts arm pace deadlines over a `chrome.runtime.connect({ name: 'typegait-ticker' })` port; ticker messages carry only numeric timer ids and absolute deadlines, never text, plans, field values, or URLs.
- Timeline labels and `SessionState.targetLabel` contain generic descriptions, never page data.
- No secrets or credentials are part of the extension.

## Why

- **`sidePanel`.** The side panel is the default surface: it stays open while the user clicks the target field in the page and follows live status, and the in-page HUD still supplies Pause/Continue and Stop if the panel is closed. Opening it from the toolbar action with `setPanelBehavior` needs no popup document and no extra permission. Per-tab `sidePanel.setOptions` keeps panel-based sessions isolated per tab, and a panel without a tab id targets the active `http`/`https` tab.
- **`storage`.** The background supervisor needs shared, worker-restart-safe per-tab records of which tabs own live sessions (`typegait.activeSession`). The panel needs settings that survive closing the panel and restarting the browser (`typegait.settings` in `chrome.storage.local`), and a draft that survives closing and reopening the panel during the browser session without being persisted to disk (`typegait.draftText` in `chrome.storage.session`). `chrome.storage.session` is memory-only and cleared at browser restart. The background worker writes session records when `TG_STATE` reports an active phase and removes a tab's record on terminal phases or owning-tab close/navigation aborts.
- **`scripting` + `http`/`https` host permissions.** Programmatic injection requires host access for the target tab. The user can arm from the popup or side panel, inject on demand, re-inject after the content script is missing (including after the popup closes on page click), and use keyboard commands routed by the background worker without depending on a fresh gesture grant. Limiting host permissions to `http` and `https` excludes `file://`, `chrome://`, `edge://`, extension pages, and other schemes.
- **No `tabs` permission.** Tab ids, window ids, and tab/window lifecycle events do not require `tabs`. Typegait does not need tab titles, favicons, or browsing history. Host permissions still technically grant URL access on matching pages; Typegait does not read, log, or store URLs beyond targeting the armed tab.
- **`commands` key.** The two keyboard commands are declared so the background worker receives them and the user can remap them in the browser's shortcut settings.

## Tradeoff: `activeTab` versus `host_permissions`

`activeTab` would avoid the "read and change all your data on all websites" install warning. It grants temporary host access to the active tab, typically after a user gesture such as clicking the action or invoking a command.

It is a poor fit for Typegait's flow:

- A session spans focus changes, countdown, pause, resume, and closing or reopening the side panel; the content script must remain addressable for the whole session, including after the initial gesture is spent.
- The background worker routes keyboard commands without a new action click, and the session may need re-injection after navigation or content-script loss, which a one-time grant does not cover well.
- The supervisor and timeout handling benefit from a stable host permission model rather than gesture-scoped grants.

Host permissions cost a broader install warning and closer store review. That cost is mitigated by on-demand injection (no always-on content scripts), no network, no persistent pasted-text storage (draft text lives only in memory-backed session storage), no analytics, and a documented minimal permission set.

## Consequences

### Positive

- Injection footprint is zero until the user arms a session.
- No page content, field values, plans, URLs, or typed output is persisted or transmitted; pasted draft text is kept only in memory-backed `chrome.storage.session`. The privacy claim is structural, not just policy.
- No `tabs`, web request, cookie, clipboard, or download permissions.
- Works on ordinary `http` and `https` pages, including local test fixture servers, without special scheme access.

### Negative and accepted

- The install prompt warns that Typegait can read and change data on `http`/`https` sites. Some users and reviewers will scrutinize that.
- `file://` pages, browser internal pages, the Chrome Web Store, and other restricted pages are unsupported.
- Adding any permission later (for example `optional_host_permissions` for `file://`) requires updating this ADR, the README, and tests. Optional permissions are deferred.

## Alternatives considered

- **`activeTab` only.** Rejected as fragile for the side-panel session flow, supervisor aborts, command routing, and re-injection; see the tradeoff section.
- **Declarative `content_scripts` on all `http`/`https` pages.** Rejected. It injects code into every page view even when the user never uses Typegait, increasing attack surface and violating the on-demand design.
- **`<all_urls>` host permission.** Rejected. It includes schemes Typegait does not support; `http` and `https` are sufficient.
- **`tabs` permission.** Rejected as unnecessary for ids and lifecycle events and broader than needed.
- **Optional host permissions.** Deferred. It would add a per-origin consent flow and complicate the arm/inject path; can be revisited after v0.3.

## Revision 5 amendment (Phase 1, unreleased)

- **Side panel is the toolbar default again.** `action.default_popup` and `popup.html` were removed; the worker calls `sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on load, install, and startup so the toolbar action opens the side panel. This reverses the Revision 4 popup surface without adding permissions. Screenshots and general UI documentation describing the popup as the primary surface are historical until the Phase 2 UI redesign and Phase 5 documentation sweep.
- **Settings and draft persistence.** `src/sidepanel/lib/persistence.ts` owns all panel storage access:
  - `chrome.storage.local["typegait.settings"]`: versioned object with `profileId`, `timingDraft`, `seedInput`, `disabledEventIds`, and `pins`. Loaded once on mount before any save, sanitized field by field, and saved with a 150 ms debounce plus a `pagehide` flush.
  - `chrome.storage.session["typegait.draftText"]`: the pasted draft text only. Saved with a 150 ms debounce plus a `pagehide` flush, and removed when the draft is empty. Hydration restores form state only, never a session.
  - Pause pin drafts stay ephemeral and are not stored. Every storage call catches failures so storage can never block the UI or typing; a missing `storage` API just disables persistence.
- **Background pace ticker.** Content scripts connect a `typegait-ticker` port to the worker and arm `{ id, dueAt }` deadlines; the worker replies with `{ id }` ticks from its own timers and cancels on `TICKER_CLEAR` or port disconnect. The worker keeps no stored state for this, and the messages contain only numeric ids and deadlines.
