# Typegait

**Private, local-only typing into one locked field — human-paced or Instant, verified character by character.**

Typegait is a Manifest V3 extension for Chromium browsers. Open the side panel from the toolbar, paste text, choose a pace, click **Start**, then click the target field during the countdown. Typegait locks that one field, types the text with realistic rhythm, pauses, typos, backspaces, corrections, and rewinds — or at copy-paste speed with **Instant** — and verifies every edit by reading the field back.

**Release:** v0.3.1 (engine 1.3.0) · locally verified on 2026-12-25 · private repository, not published to a browser store. `npm run package` produces `release/typegait-0.3.1.zip`.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/panel.png" width="300" alt="Typegait editor: paste text, choose Instant or a human pace, review the plan, and Start"><br>
      <sub><b>Editor</b> — the side panel, opened from the toolbar action; Instant is in the preset list and the plan card sits in the dock.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/live-panel.png" width="300" alt="Typegait editor collapsed to one compact live progress box while typing"><br>
      <sub><b>Live session</b> — the editor collapses to one progress box until the session ends.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/paused-page.png" width="320" alt="Paused Typegait HUD with Continue over a partially typed message field"><br>
      <sub><b>In-page HUD</b> — Pause, Continue, and Stop stay available on the page while a session is live.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/completed-page.png" width="320" alt="Completed HUD after the exact message was typed into the field"><br>
      <sub><b>Completed</b> — exact text verified; the field is released.</sub>
    </td>
  </tr>
</table>

All screenshots use a local synthetic fixture page and invented sample text; no real sites, accounts, or personal data are shown.

## Key properties

- **One exact field, fail-closed.** A session locks exactly one DOM field; there is no any-field or unsafe mode. Focus drift, caret movement, target loss, unexpected input, owning-tab close or navigation, and verification mismatches stop the session. **Continue** is offered only after a recoverable safety-guard abort, re-verifies the same locked field, and never runs automatically.
- **Human-paced or Instant.** Choose **Instant** to run the complete deterministic plan at zero delay, a preset from **Careful** (36 WPM) through **Lightspeed** (6,000 WPM), or a custom target from 10 to 10,000 WPM or a total duration. Seeded plans are deterministic: the same text, timing, seed, toggles, and pins produce the same operations.
- **Side-panel surface.** The toolbar action opens the Chrome side panel, which stays open while you pick a field and collapses to a single progress dock while a session is live. A per-tab panel targets its own tab; a shared panel targets the active `http`/`https` tab.
- **Per-tab sessions.** Switching tabs or windows, focusing the extension UI, or hiding the page does not stop typing in the owning tab. Closing or navigating the owning tab remains a hard abort for that tab only.
- **Local and private by design.** No network requests, telemetry, or remote code. Panel settings persist in local extension storage; pasted draft text is kept only in session storage and cleared when the browser session ends.

## Release notes

### v0.3.1

- **Toolbar popup surface.** Clicking the toolbar icon opens the manifest-declared `popup.html` instead of a full-height side panel. During countdown, active typing, and pause, the popup collapses to the live dock (under 320px); terminal phases restore the 580px editor.
- **Instant preset in the popup.** The pace selector includes **Instant** (`Instant · copy-paste speed`), with an explanatory hint and an **Instant copy-paste** plan chip instead of a WPM readout.
- **Release alignment.** Extension version `0.3.1` is synchronized across `package.json`, `package-lock.json`, `public/manifest.json`, the packaged zip, README, and documentation. Engine and algorithm remain `1.3.0`.

### Included from v0.3.0

- **Instant execution.** Runs the full deterministic plan at zero delay in batches bounded by 8 ms or 400 operations, yielding through `MessageChannel` (fallback `setTimeout(0)`), with per-operation guards and read-back verification.
- **Per-tab session persistence.** Sessions survive tab and window switches and page visibility changes. Only ids (`tabId`, `windowId`, `sessionId`) are persisted in `chrome.storage.session`; latest states remain in worker memory.
- **Live-session dock.** Top bar, workspace, and plan readout collapse into one compact progress/transport box during running phases.

## Quick start

**Requirements:** Node.js 20+ and npm (versions pinned in `package-lock.json`); Chrome or Edge 116+.

```sh
npm ci
npm run build
```

1. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked** → `dist/`.
2. Pin Typegait and click its icon to open the side panel. The panel stays open while you click the target field in the page.
3. Rebuild and reload the unpacked extension at `chrome://extensions` after local changes.

To build a distributable archive:

```sh
npm run package
```

This creates `release/typegait-0.3.1.zip` with the extension files at the archive root. `dist/`, `release/`, and test output are generated locally and not committed.

## Usage

### Basic workflow

1. **Paste text** into the side panel (up to 50,000 characters). Character, word, and line counts update live; **Seed** is in a disclosure. The draft survives closing and reopening the panel for the browser session; settings persist across restarts.
2. **Set the pace** with the profile selector, the WPM field or slider (10–10,000 WPM), or **Duration**. Choose **Instant** for copy-paste speed. **Block keys while running** is on by default; countdown, mistake and rewind rates, and pause scale live in **Randomness & pauses**; delay ranges live in **Advanced timing**.
3. **Review the plan.** The plan card in the dock shows ETA, active WPM or **Instant copy-paste**, mistakes, rewinds, characters, words, steps, and feasibility. **Timeline** lets you toggle events and pin pause delays.
4. **Click Start**, then click the target field during the countdown and leave focus there.
5. **Control the session.** At countdown zero, the focused field is captured, validated, and locked. The editor collapses to its progress dock and an in-page HUD appears. Use **Pause**/**Continue** and **Stop** from the side panel or HUD; the HUD and keyboard shortcuts remain available even if the panel is closed, and reopening the panel restores the current session state.
   - **Alt+Shift+P** pauses or continues.
   - **Alt+Shift+X** stops immediately.
   - Shortcuts can be rebound at `chrome://extensions/shortcuts`; on macOS, Alt is Option.

### Completion, errors, and recovery

- **Completed.** The typed segment equals the pasted text exactly at the locked caret. Existing text before and after the caret is preserved and verified; the field is released.
- **Error.** Capture or preflight rejection (password field, non-editable target, unsupported newline, `maxLength` overflow, non-collapsed selection, hidden target) ends in phase `error` with zero edits.
- **Guard abort.** Focus moved, caret drifted, unexpected input was detected with keyboard lock off, or verification failed. Partial edits stay. The side panel and HUD offer **Continue** only when the abort is resumable. Restore the field to the typed prefix and focus or caret, then click **Continue**; Typegait re-checks the same locked field and either finishes the remaining operations or refuses safely with no further edits. **Continue is never automatic.**
- **Not resumable.** User **Stop**, the emergency shortcut, owning-tab close or navigation, capture errors, and completion are terminal. Fix or clear the field and start a new session.

### Sessions across tabs and windows

- Each tab maintains its own session state. Switching tabs or windows, focusing the side panel, or hiding the page does not stop typing in the owning tab; the original field continues to receive verified edits. Paced typing keeps its target speed while the tab is hidden because pace deadlines are driven by the background worker.
- The background service worker tracks live sessions per tab in memory and persists only ids (`tabId`, `windowId`, `sessionId`) as a JSON array under `typegait.activeSession` in `chrome.storage.session`.
- Each tab's per-tab panel targets and hydrates its own tab (`sidepanel.html?tabId=<id>`). A panel without a tab id targets the active `http`/`https` tab and rehydrates through the content script, with the worker's memory-only cached terminal state as fallback.
- Closing or navigating the owning tab hard-aborts that session and notifies extension pages. Other tabs' sessions are unaffected.
- Keyboard commands go to the sole live session when exactly one exists; otherwise they go to the active tab.

### Field support

| Target | Support | Notes |
| --- | --- | --- |
| `<input>` types `text`, `search`, `email`, `url`, `tel`; `<textarea>` | Supported | Existing content is preserved around the locked collapsed caret. Email is verified by value only. Textarea supports LF newlines. |
| Plain inline `contenteditable` | Best-effort | Single-line plain inline editing host with a collapsed caret; strict text and caret verification. |
| Existing content in a supported field | Supported | Never cleared; the whole field is verified as `prefix + typed text + suffix`. |
| Password, disabled/read-only/`aria-disabled`, non-editable, unsupported input types | Rejected | Capture or preflight rejection: phase `error`, zero edits. |
| Non-collapsed selection, rich/multiline/nested `contenteditable`, newlines outside `<textarea>`, `maxLength` overflow | Rejected | Before the first edit, phase `error`. |
| Iframes, fields in shadow roots, canvas editors, browser chrome, `file://` pages | Unsupported | Out of reach or out of scope. |

See [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) for the full support matrix and [docs/SAFETY.md](docs/SAFETY.md) for the safety design and abort codes.

## Safety model

- **Exactness is verified, never assumed.** Each edit is read back synchronously and compared with the expected whole field and caret. A mismatch aborts instead of overwriting, retrying, or moving to another field.
- **Capture rejection differs from runtime abort.** Ineligible targets end in `error` with zero edits; violations after lock end in `aborted`.
- **Continue is narrow and explicit.** Only guard-originated aborts retain a recovery snapshot. **Continue** re-verifies that the same element is connected, visible, editable, focused, and at the expected value and caret/selection. Any mismatch clears the snapshot and stays `aborted` with no edit. User Stop, supervisor aborts, navigation, capture errors, and completion are never resumable.
- **Keyboard lock is page-level.** When enabled, trusted `keydown` events delivered to the page are cancelled during countdown, active typing, and pause. Browser and OS shortcuts, keys typed while browser UI has focus, earlier page capture listeners, and non-keyboard input (paste, drop, IME, scripted changes) are outside this boundary and remain guarded by aborts.
- **Instant shares the safety path.** Every Instant operation still runs the same field guards and read-back verification as timed typing; only pacing changes.

## Permissions and privacy

| Manifest entry | Purpose |
| --- | --- |
| Toolbar action (`sidePanel.setPanelBehavior`) | The toolbar icon opens the Chrome side panel with the Typegait UI. There is no manifest popup and no extra permission is involved. |
| `sidePanel` | Hosts the side-panel UI and points each `http`/`https` tab's panel at `sidepanel.html?tabId=<id>`. |
| `storage` | Saves panel settings (`typegait.settings`: profile, timing draft, seed, event toggles, pause pins) in `chrome.storage.local`; saves the pasted draft text under `typegait.draftText` in `chrome.storage.session` only (removed when the text is cleared); and stores ids-only live-session records (`typegait.activeSession`: a JSON array of `{ tabId, windowId, sessionId }`) in `chrome.storage.session` so the worker can route commands and restore supervision after suspension. |
| `scripting` | Injects the content script on demand into the selected tab. There is no always-on content script. |
| `host_permissions` (`http://*/*`, `https://*/*`) | Allows on-demand injection and messaging on normal web pages. Browser pages and `file://` URLs are excluded. |
| `commands` (manifest key, not a permission) | Declares the default Alt+Shift+P and Alt+Shift+X shortcuts. |

Panel settings persist across browser restarts in `chrome.storage.local`. Pasted draft text is written only to `chrome.storage.session`, which lives in memory and is cleared when the browser session ends; it is never written to disk, logs, URLs, or the network. Generated plans and typed content live only in memory in the side panel and the content script; background tracking, cached latest state, and background-worker pace timers live only in worker memory (ticker messages carry only timer ids and deadlines). Typegait does not request the `tabs` permission, makes no network requests, uses no remote code, and has no analytics or accounts. See [ADR-0004](docs/ADR/0004-extension-permissions-and-privacy.md).

## Development

The end-to-end suite requires a Playwright Chromium build: run `npx playwright install chromium` (or set `CHROMIUM_EXECUTABLE`).

| Command | Purpose |
| --- | --- |
| `npm run build` | Bundle the side-panel UI, content script, and background worker into `dist/`, and copy static assets. |
| `npm run typecheck` | Run the TypeScript compiler with `--noEmit`. |
| `npm test` | Run the Vitest unit and integration suite. |
| `npm run test:e2e` | Build, then run the Playwright Chromium suite against the unpacked extension. |
| `npm run verify` | Run typecheck, unit tests, then build. |
| `npm run package` | Build, then zip `dist/` into `release/typegait-<version>.zip`. |

Observed locally on 2026-12-25 for v0.3.1: `npm run verify` passed (strict typecheck, **384 Vitest tests in 18 files**, build); `npm run test:e2e` passed **25 Playwright tests in 5 spec files** (3.6 minutes); `npm run package` produced `release/typegait-0.3.1.zip` (72.4 KB, 12 archive entries). Observed coverage and remaining manual checks are listed in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md); the chronological evidence record is in [docs/DEVLOG.md](docs/DEVLOG.md).

### Architecture

Typegait has four runtime pieces:

1. **Side-panel UI** (`src/sidepanel`, Preact + TypeScript) hosts the Timing Studio, persists panel settings and the session draft, generates and validates plans, and sends session commands.
2. **Background service worker** (`src/background`) opens the side panel from the toolbar action, tracks per-tab sessions, sets per-tab side panel targets, drives pace-timer deadlines for hidden tabs, routes keyboard commands, supervises owning-tab close/navigation, and answers state queries.
3. **Content script** (`src/content`) is injected on demand, locks the field, owns the timed scheduler or Instant loop, guards, DOM adapters, keyboard lock, resume snapshot, verification, and in-page HUD.
4. **Core engine** (`src/core`) is pure and deterministic: normalization, timing validation, presets, event generation, jitter, solver, replay, and validation. It has no DOM, Chrome APIs, clocks, or randomness.

Plans are generated and validated in the UI, sent in `TG_ARM`, and executed by the content script. Only the content script edits page DOM; the background worker never touches page DOM. Details are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Project layout

| Path | Responsibility |
| --- | --- |
| `src/core/` | Pure deterministic engine (`1.3.0`): normalization, stats, presets, Instant plan solving, human jitter, variance-preserving solver, replay, validation. |
| `src/content/` | Injected content script: bootstrap, open-shadow-root HUD, session controller (timed and Instant loops), keyboard lock, guards, resumable-abort snapshot, adapters, read-back verification. |
| `src/sidepanel/` | Preact + TypeScript side-panel UI: paste-to-Start editor, disclosures, plan card in the dock, live collapse, live speed trim, per-tab hydration, state sequencing, local settings and session draft persistence. |
| `src/background/` | MV3 service worker: toolbar-opens-panel behavior, per-tab side panel options, per-tab session map, ids-only session persistence, background pace-timer ticker, owning-tab supervision, command routing, `TG_GET_STATE` cache. |
| `src/shared/` | Message protocol, ticker port protocol, session phases, abort reasons, and storage keys. |
| `tests/` | Vitest suites (`core`, `content`, `background`, `sidepanel`) and Playwright E2E (`e2e`). |
| `docs/` | Plan, architecture, safety, compatibility, contracts, ADRs, engineering log, requests, and screenshots. |

## Documentation

- [docs/README.md](docs/README.md) — documentation index and release status.
- [docs/PLAN.md](docs/PLAN.md) — scope, milestones, acceptance criteria, and roadmap.
- [docs/SAFETY.md](docs/SAFETY.md) — lock lifecycle, guards, abort codes, keyboard lock, Continue, and limitations.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — modules, data flow, popup and side-panel surfaces, Instant execution, multi-tab sessions, and build.
- [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) — support matrix and observed verification coverage.
- [docs/CONTRACTS.md](docs/CONTRACTS.md) — frozen internal interfaces.
- [docs/DEVLOG.md](docs/DEVLOG.md) · [docs/REQUESTS.md](docs/REQUESTS.md) — chronological engineering log and tracked change history.
- ADRs: [0001 name and scope](docs/ADR/0001-product-name-and-scope.md) · [0002 browser-first core](docs/ADR/0002-browser-first-typescript-core.md) · [0003 exact-field lock](docs/ADR/0003-exact-field-lock-safety-default.md) · [0004 permissions and privacy](docs/ADR/0004-extension-permissions-and-privacy.md).

## Limitations

- Chromium desktop only (Chrome and Edge). Cannot type into browser chrome, other applications, PDF viewers, the Web Store, iframes, fields inside shadow roots, or canvas editors.
- `contenteditable` and framework-controlled editors are best-effort; strict verification aborts on mismatch. Newlines are supported only in `<textarea>`. `<input type="email">` is tracked by value only.
- Typegait cannot stop page scripts from modifying the DOM asynchronously; it detects mismatches at guard points and aborts, but cannot prevent later changes after completion.
- Human pacing is browser-timer based, not hard real time. Pace deadlines are scheduled against absolute wall-clock times and driven by the background worker while the typed tab is hidden, so switching tabs does not stall pacing; actual key delivery still depends on the browser's timer resolution. Near 10,000 WPM, key delays sit at the 1 ms floor where timer resolution dominates; short texts may not be feasible at extreme targets, and the plan card reports the feasible range. Reported active WPM measures delay time only; elapsed wall time also includes countdown, initial settle, and pauses.
- **Instant** is not timer-paced. Wall-clock duration depends on browser, CPU, and field cost rather than a fixed ETA; guards, read-back verification, pause/Continue, and Stop still run between or during batches. In background tabs, timers may still clamp; the `MessageChannel` yield avoids timer pacing, but exact throughput depends on the browser.
- Keyboard lock cannot intercept browser or OS shortcuts, keys typed while browser UI has focus, earlier capture-phase page listeners, or non-keyboard input such as paste, drop, IME, and scripted changes.
- Automated E2E covers the fixture paths listed in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md). Remaining matrix rows rely on unit, jsdom, or mocked-background tests, or manual checks.

## Disclaimer

Use Typegait only on systems, forms, and fields where automated input is permitted. Never use it on password fields, secure credential fields, banking or payment fields, or any field you are not authorized to automate. Typegait rejects password fields by design, but you are responsible for complying with the rules of any site or application you use it on.
