# Typegait

**Private, local-only typing into one locked field — human-paced or Instant, verified character by character.**

Typegait is a Manifest V3 extension for Chromium browsers. Open the side panel from the toolbar, paste text, choose a pace, click **Pick field & type**, then click the target field on the page. Typegait locks that one field, types the text with realistic rhythm, pauses, typos, backspaces, corrections, and rewinds — or at copy-paste speed with **Instant** — and verifies every edit by reading the field back.

**Release:** v0.3.1 (engine 1.3.0) plus unreleased Phase 1–2 changes · private repository, not published to a browser store. `npm run package` produces `release/typegait-0.3.1.zip`.

<table>
  <tr>
    <th align="left" width="50%">Light</th>
    <th align="left" width="50%">Dark</th>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/media/idle-light.png" width="240" alt="Typegait side panel in light theme: text box, word count and estimate, Natural/Fast/Instant pace, speed slider, typos presets, and Pick field & type button"><br>
      <sub><b>Idle</b> — paste text, choose a pace and typos level, then pick a field.</sub>
    </td>
    <td valign="top">
      <img src="docs/media/idle-dark.png" width="240" alt="Typegait side panel in dark theme with the same idle controls"><br>
      <sub><b>Idle (dark)</b> — the same screen with the dark theme.</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/media/picking-light.png" width="100%" alt="In-page field picker highlighting a valid message field in green on a light page, with the side panel asking the user to pick a field"><br>
      <sub><b>Picking (light)</b> — valid fields highlight green; clicking one starts the countdown.</sub>
    </td>
    <td valign="top">
      <img src="docs/media/picking-dark.png" width="100%" alt="In-page field picker highlighting a valid message field in green on a dark page, with the dark side panel picking view"><br>
      <sub><b>Picking (dark)</b> — invalid fields highlight red and explain why before anything starts.</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/media/running-light.png" width="100%" alt="Light running view in the side panel showing progress bar, 22 percent, time left, Pause and Stop, with the in-page typing HUD over the message field"><br>
      <sub><b>Running (light)</b> — only progress, time left, Pause, and Stop.</sub>
    </td>
    <td valign="top">
      <img src="docs/media/running-dark.png" width="100%" alt="Dark running view with the same progress, time left, Pause and Stop controls and dark in-page HUD"><br>
      <sub><b>Running (dark)</b> — the HUD matches the panel theme.</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/media/aborted-light.png" width="100%" alt="Light stopped view explaining that focus moved away from the locked field, with Continue and Back buttons, and the HUD showing Continue"><br>
      <sub><b>Aborted (light)</b> — a plain-language reason, with Continue only when the abort is resumable.</sub>
    </td>
    <td valign="top">
      <img src="docs/media/aborted-dark.png" width="100%" alt="Dark stopped view showing the same plain-language focus-change reason with Continue and Back"><br>
      <sub><b>Aborted (dark)</b> — Continue re-checks the same field before typing again.</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="docs/media/completed-light.png" width="100%" alt="Light completed view reporting the typed character count and elapsed time with a Done button, and the completed HUD over the finished message"><br>
      <sub><b>Completed (light)</b> — exact text verified; the field is released.</sub>
    </td>
    <td valign="top">
      <img src="docs/media/completed-dark.png" width="100%" alt="Dark completed view with the same completion summary and Done button"><br>
      <sub><b>Completed (dark)</b> — Done dismisses the HUD and returns to the main screen.</sub>
    </td>
  </tr>
</table>

All screenshots use a local synthetic fixture page and invented sample text; no real sites, accounts, or personal data are shown. Picking, running, aborted, and completed images place the page (left) and side panel (right) side by side; idle images show the side panel alone.

## Key properties

- **One exact field, fail-closed.** A session locks exactly one DOM field; there is no any-field or unsafe mode. Focus drift, caret movement, target loss, unexpected input, owning-tab close or navigation, and verification mismatches stop the session. **Continue** is offered only after a recoverable safety-guard abort, re-verifies the same locked field, and never runs automatically.
- **Pick before you type.** **Pick field & type** opens an in-page picker. Hovering a valid field highlights it green; hovering an invalid one highlights it red and explains why (for example, password fields are not supported). Clicking a valid field starts the countdown; **Esc** or **Cancel** stops picking without editing anything.
- **Natural, Fast, or Instant.** Choose **Natural** (62 WPM), **Fast** (140 WPM), or **Instant** (copy-paste speed), or drag the speed slider anywhere from 10 to 10,000 WPM. **Typos** sets Off, Few, or Lots. Plans are deterministic; seeded generation and detailed rates stay in the engine.
- **Minimal while running.** During countdown, typing, and pause the panel shows only progress, time left, **Pause**/**Continue**, and **Stop**. Completion and stops use plain-language views; **Continue** appears only when the abort is resumable.
- **Side-panel surface.** The toolbar action opens the Chrome side panel. A per-tab panel targets its own tab; a shared panel targets the active `http`/`https` tab.
- **Per-tab sessions.** Switching tabs or windows, focusing the extension UI, or hiding the page does not stop typing in the owning tab. Closing or navigating the owning tab remains a hard abort for that tab only.
- **Local and private by design.** No network requests, telemetry, or remote code. Panel settings persist in local extension storage; pasted draft text is kept only in session storage and cleared when the browser session ends.

## Release notes

### Unreleased: Phase 1–2 (on top of v0.3.1)

- **Redesigned main screen.** Header with settings, text box with word count, estimate, and character count, three pace modes (**Natural**, **Fast**, **Instant**) with a slider hidden for Instant, **Typos** presets, and one primary **Pick field & type** button.
- **In-page field picker.** Shadow-DOM overlay highlights valid fields green and invalid fields red with a plain reason before any countdown or edit. Session phase `picking` is active for supervision and cancels cleanly on Esc, **Cancel**, or tab close.
- **Focused session views.** Running shows only progress, time left, Pause/Continue, and Stop. Aborted/error explains the reason with Continue only when resumable. Completed shows what was typed with a Done button.
- **Settings and themes.** System/Light/Dark theme, countdown, keyboard lock, detailed mistake/rewrite and pause controls, advanced delay ranges, and reset. Light/dark themes apply to both the panel and the in-page picker and HUD; body text is at least 13 px with visible keyboard focus.
- **Side panel default and persistence.** The toolbar action opens the side panel; settings (`version: 2`: theme, mode, timing draft) live in `chrome.storage.local` and draft text in `chrome.storage.session`. Top speed remains 10,000 WPM, with background-worker deadlines and peak-length `maxLength` preflight.

### v0.3.1 baseline

- Version `0.3.1` is synchronized across `package.json`, `package-lock.json`, and `public/manifest.json`; engine and algorithm remain `1.3.0`. Earlier history lives in [docs/DEVLOG.md](docs/DEVLOG.md).

## Quick start

**Requirements:** Node.js 20+ and npm (versions pinned in `package-lock.json`); Chrome or Edge 116+.

```sh
npm ci
npm run build
```

1. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked** → `dist/`.
2. Pin Typegait and click its icon to open the side panel. The panel stays open while you pick the target field in the page.
3. Rebuild and reload the unpacked extension at `chrome://extensions` after local changes.

To build a distributable archive:

```sh
npm run package
```

This creates `release/typegait-0.3.1.zip` with the extension files at the archive root. `dist/`, `release/`, and test output are generated locally and not committed.

## Usage

### Basic workflow

1. **Paste text** into the side panel (up to 50,000 characters). Word count, estimated time, and character count update live. The draft survives closing and reopening the panel for the browser session; settings persist across restarts.
2. **Choose a pace.** **Natural** (62 WPM), **Fast** (140 WPM), or **Instant** (copy-paste speed; hides the slider and types the whole plan with no delays). In Natural or Fast, drag the slider between 10 and 10,000 WPM — the readout shows the current WPM. **Typos** sets Off, Few, or Lots. If detailed rates in Settings match no preset, the main screen says **Custom rates in Settings**.
3. **Open Settings** with the gear button for theme (System/Light/Dark), countdown seconds, **Block keys while running** (keyboard lock, on by default), mistake and rewrite rates, pause scale, rhythm variation, punctuation slowdown, distraction and immediate-correction rates, advanced delay ranges, and **Reset typing defaults**.
4. **Pick the field.** Click **Pick field & type**. The panel switches to **Pick a field on the page** and the page picker appears. Hover a text field: green means it can be used, red explains why it cannot (password fields, unsupported input types, newlines in a single-line field, read-only or hidden fields, and so on). Click a valid field to select it; it is re-checked when the countdown ends. Press **Esc** on the page or **Cancel** in the panel to stop picking.
5. **Countdown and typing.** After a valid pick a short countdown starts (3 seconds by default, configurable in Settings). When it reaches zero, the selected field's focus, caret, value, and plan preflight are verified and the field is locked. The panel switches to the running view with only progress, time left, **Pause**, and **Stop**, and the in-page HUD appears.
6. **Control the session.** Use **Pause**/**Continue** and **Stop** from the panel or HUD, or the keyboard shortcuts:
   - **Alt+Shift+P** pauses or continues.
   - **Alt+Shift+X** stops immediately.
   - Shortcuts can be rebound at `chrome://extensions/shortcuts`; on macOS, Alt is Option.
   - With **Block keys while running** on, physical key presses inside the page are cancelled during countdown, typing, and pause. With it off, a physical keystroke during typing or pause aborts with `input-detected`.

### Completion, errors, and recovery

- **Completed.** The typed segment equals the pasted text exactly at the locked caret. Existing text before and after the caret is preserved and verified; the field is released. The panel and HUD show completion; **Done**/Dismiss returns to the main screen.
- **Picker rejection.** Invalid targets are explained in the picker before any countdown starts and while the panel stays in **picking**; nothing is edited.
- **Error.** A field that becomes invalid after selection (removed, focus moved away during the countdown, non-collapsed selection or unsupported markup at lock, or a preflight failure at lock) ends in phase `error` with zero edits and a plain-language reason.
- **Guard abort.** Focus moved, caret drifted, unexpected input was detected with keyboard lock off, or verification failed. Partial edits stay. The panel and HUD offer **Continue** only when the abort is resumable. Restore the field to the typed prefix and focus or caret, then click **Continue**; Typegait re-checks the same locked field and either finishes the remaining operations or refuses safely with no further edits. **Continue is never automatic.**
- **Not resumable.** User **Stop**, the emergency shortcut, owning-tab close or navigation, capture errors, and completion are terminal. Fix or clear the field and start a new session.

### Sessions across tabs and windows

- Each tab maintains its own session state. Switching tabs or windows, focusing the side panel, or hiding the page does not stop typing in the owning tab; the original field continues to receive verified edits. Paced typing keeps its target speed while the tab is hidden because pace deadlines are driven by the background worker.
- The background service worker tracks active sessions per tab in memory and persists only ids (`tabId`, `windowId`, `sessionId`) as a JSON array under `typegait.activeSession` in `chrome.storage.session`. Picking counts as active so closing or navigating the tab cancels the picker.
- Each tab's per-tab panel targets and hydrates its own tab (`sidepanel.html?tabId=<id>`). A panel without a tab id targets the active `http`/`https` tab and rehydrates through the content script, with the worker's memory-only cached terminal state as fallback.
- Closing or navigating the owning tab hard-aborts that session (or cancels its picker) and notifies extension pages. Other tabs' sessions are unaffected.
- Keyboard commands go to the sole live session when exactly one exists; otherwise they go to the active tab.

### Field support

| Target | Support | Notes |
| --- | --- | --- |
| `<input>` types `text`, `search`, `email`, `url`, `tel`; `<textarea>` | Supported | Existing content is preserved around the locked collapsed caret. Email is verified by value only. Textarea supports LF newlines. |
| Plain inline `contenteditable` | Best-effort | Single-line plain inline editing host with a collapsed caret; strict text and caret verification. |
| Existing content in a supported field | Supported | Never cleared; the whole field is verified as `prefix + typed text + suffix`. |
| Password, disabled/read-only/`aria-disabled`, non-editable, unsupported input types | Rejected in the picker | Red highlight and plain reason before any countdown; zero edits. |
| Non-collapsed selection, rich/multiline/nested `contenteditable`, newlines outside `<textarea>`, `maxLength` overflow | Rejected by preflight | Explained in the picker (single-line newline) or at lock; zero edits before the first edit. |
| Iframes, fields in shadow roots, canvas editors, browser chrome, `file://` pages | Unsupported | Out of reach or out of scope. |

See [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) for the full support matrix and [docs/SAFETY.md](docs/SAFETY.md) for the safety design and abort codes.

## Safety model

- **Exactness is verified, never assumed.** Each edit is read back synchronously and compared with the expected whole field and caret. A mismatch aborts instead of overwriting, retrying, or moving to another field.
- **The picker never edits.** Hovering and clicking only validate; invalid targets are explained and ignored, and the countdown starts only after a valid pick passes focus and preflight checks.
- **Capture rejection differs from runtime abort.** Ineligible targets end in `error` with zero edits; violations after lock end in `aborted`.
- **Continue is narrow and explicit.** Only guard-originated aborts retain a recovery snapshot. **Continue** re-verifies that the same element is connected, visible, editable, focused, and at the expected value and caret/selection. Any mismatch clears the snapshot and stays `aborted` with no edit. User Stop, supervisor aborts, navigation, capture errors, and completion are never resumable.
- **Keyboard lock is page-level.** When enabled, trusted `keydown` events delivered to the page are cancelled during countdown, active typing, and pause. Browser and OS shortcuts, keys typed while browser UI has focus, earlier page capture listeners, and non-keyboard input (paste, drop, IME, scripted changes) are outside this boundary and remain guarded by aborts.
- **Instant shares the safety path.** Every Instant operation still runs the same field guards and read-back verification as timed typing; only pacing changes.

## Permissions and privacy

| Manifest entry | Purpose |
| --- | --- |
| Toolbar action (`sidePanel.setPanelBehavior`) | The toolbar icon opens the Chrome side panel with the Typegait UI. There is no manifest popup and no extra permission is involved. |
| `sidePanel` | Hosts the side-panel UI and points each `http`/`https` tab's panel at `sidepanel.html?tabId=<id>`. |
| `storage` | Saves panel settings (`typegait.settings`, version 2: theme, pace mode, timing draft) in `chrome.storage.local`; saves the pasted draft text under `typegait.draftText` in `chrome.storage.session` only (removed when the text is cleared); and stores ids-only live-session records (`typegait.activeSession`: a JSON array of `{ tabId, windowId, sessionId }`) in `chrome.storage.session` so the worker can route commands and restore supervision after suspension. |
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

Observed locally on 2026-12-30 for the Phase 2 changes: `npm run verify` passed (strict typecheck, **451 Vitest tests in 22 files**, build); `npm run test:e2e` passed **26 Playwright tests in 6 spec files** (3.4 minutes). Observed coverage and remaining manual checks are listed in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md); the chronological evidence record is in [docs/DEVLOG.md](docs/DEVLOG.md).

### Architecture

Typegait has four runtime pieces:

1. **Side-panel UI** (`src/sidepanel`, Preact + TypeScript) hosts the main screen, settings, session views, theme, and field picker message handling; it persists panel settings and the session draft, generates and validates plans, and sends session commands.
2. **Background service worker** (`src/background`) opens the side panel from the toolbar action, tracks per-tab sessions (including picking), sets per-tab side panel targets, drives pace-timer deadlines for hidden tabs, routes keyboard commands, supervises owning-tab close/navigation, and answers state queries.
3. **Content script** (`src/content`) is injected on demand, shows the in-page picker and HUD, locks the field after a valid pick and countdown, owns the timed scheduler or Instant loop, guards, DOM adapters, keyboard lock, resume snapshot, verification, and in-page HUD.
4. **Core engine** (`src/core`) is pure and deterministic: normalization, timing validation, presets, event generation, jitter, solver, replay, and validation. It has no DOM, Chrome APIs, clocks, or randomness.

Plans are generated and validated in the UI, sent in `TG_PICK`, and executed by the content script after a valid pick and countdown. Only the content script edits page DOM; the background worker never touches page DOM. Details are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Project layout

| Path | Responsibility |
| --- | --- |
| `src/core/` | Pure deterministic engine (`1.3.0`): normalization, stats, presets, Instant plan solving, human jitter, variance-preserving solver, replay, validation. |
| `src/content/` | Injected content script: bootstrap, in-page field picker, open-shadow-root HUD, session controller (timed and Instant loops), keyboard lock, guards, resumable-abort snapshot, adapters, read-back verification. |
| `src/sidepanel/` | Preact + TypeScript side-panel UI: main screen (text, pace, typos, pick), picking/running/stopped/completed views, settings, light/dark themes, per-tab hydration, state sequencing, local settings and session draft persistence. |
| `src/background/` | MV3 service worker: toolbar-opens-panel behavior, per-tab side panel options, per-tab session map, ids-only session persistence, background pace-timer ticker, picker cancellation, owning-tab supervision, command routing, `TG_GET_STATE` cache. |
| `src/shared/` | Message protocol, ticker port protocol, session phases, abort reasons, and storage keys. |
| `tests/` | Vitest suites (`core`, `content`, `background`, `sidepanel`) and Playwright E2E (`e2e`). |
| `docs/` | Plan, architecture, safety, compatibility, contracts, ADRs, engineering log, requests, and screenshots. |

## Documentation

- [docs/README.md](docs/README.md) — documentation index and release status.
- [docs/PLAN.md](docs/PLAN.md) — scope, milestones, acceptance criteria, and roadmap.
- [docs/SAFETY.md](docs/SAFETY.md) — lock lifecycle, picker, guards, abort codes, keyboard lock, Continue, and limitations.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — modules, data flow, side-panel UI, picker and HUD, Instant execution, multi-tab sessions, and build.
- [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) — support matrix and observed verification coverage.
- [docs/CONTRACTS.md](docs/CONTRACTS.md) — frozen internal interfaces.
- [docs/DEVLOG.md](docs/DEVLOG.md) · [docs/REQUESTS.md](docs/REQUESTS.md) — chronological engineering log and tracked change history.
- ADRs: [0001 name and scope](docs/ADR/0001-product-name-and-scope.md) · [0002 browser-first core](docs/ADR/0002-browser-first-typescript-core.md) · [0003 exact-field lock](docs/ADR/0003-exact-field-lock-safety-default.md) · [0004 permissions and privacy](docs/ADR/0004-extension-permissions-and-privacy.md).

## Limitations

- Chromium desktop only (Chrome and Edge). Cannot type into browser chrome, other applications, PDF viewers, the Web Store, iframes, fields inside shadow roots, or canvas editors.
- `contenteditable` and framework-controlled editors are best-effort; strict verification aborts on mismatch. Newlines are supported only in `<textarea>`. `<input type="email">` is tracked by value only.
- Typegait cannot stop page scripts from modifying the DOM asynchronously; it detects mismatches at guard points and aborts, but cannot prevent later changes after completion.
- Human pacing is browser-timer based, not hard real time. Pace deadlines are scheduled against absolute wall-clock times and driven by the background worker while the typed tab is hidden, so switching tabs does not stall pacing; actual key delivery still depends on the browser's timer resolution. Near 10,000 WPM, key delays sit at the 1 ms floor where timer resolution dominates; short texts may not be feasible at extreme targets, and the plan summary reports only word count, estimate, and characters.
- **Instant** is not timer-paced. Wall-clock duration depends on browser, CPU, and field cost rather than a fixed ETA; guards, read-back verification, pause/Continue, and Stop still run between or during batches. In background tabs, timers may still clamp; the `MessageChannel` yield avoids timer pacing, but exact throughput depends on the browser.
- Keyboard lock cannot intercept browser or OS shortcuts, keys typed while browser UI has focus, earlier capture-phase page listeners, or non-keyboard input such as paste, drop, IME, and scripted changes.
- Automated E2E covers the fixture paths listed in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md). Remaining matrix rows rely on unit, jsdom, or mocked-background tests, or manual checks (including real browser side-panel chrome and branded Chrome).

## Disclaimer

Use Typegait only on systems, forms, and fields where automated input is permitted. Never use it on password fields, secure credential fields, banking or payment fields, or any field you are not authorized to automate. Typegait rejects password fields by design, but you are responsible for complying with the rules of any site or application you use it on.
