# Typegait

**Private, local-only typing into one locked field — human-paced or Instant, verified character by character.**

Typegait is a Chromium (Manifest V3) extension. Paste text into the compact toolbar popup, choose a pace, click **Start**, then click the field you want typed into during the countdown. One field is locked and receives the exact text — with realistic rhythm, pauses, typos, backspaces, corrections, and rewinds when pacing normally, or at copy-paste speed with **Instant** — while every edit is read back and verified.

**Current release: v0.3.1** (engine 1.3.0) · locally verified · private repository, not published to a browser store. `npm run package` builds `release/typegait-0.3.1.zip`.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/panel.png" width="300" alt="Typegait editor: paste text, choose Instant or a human pace, review the plan, and Start"><br>
      <sub><b>Editor</b> — paste, pace (including Instant), Start. Opens as a compact toolbar popup; the side panel shows the same view.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/live-panel.png" width="300" alt="Typegait UI collapsed to one small live progress box while typing"><br>
      <sub><b>Live session</b> — the surface collapses to one progress box until the session ends.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/paused-page.png" width="320" alt="Paused warm-neutral Typegait HUD with Continue over a partially typed message field"><br>
      <sub><b>On the page</b> — pause/resume/stop from the compact HUD.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/completed-page.png" width="320" alt="Completed HUD after the exact message was typed into the field"><br>
      <sub><b>Completed</b> — exact text verified, field released.</sub>
    </td>
  </tr>
</table>

## What's new in v0.3.1

- **Compact toolbar popup.** Clicking the toolbar icon now opens a 380px popup instead of a full-height side panel. While a session is counting down, typing, or paused, the popup shrinks to the small live progress dock; terminal phases restore the full editor. The side panel remains available from Chrome's side panel picker with per-tab session targeting.
- **Instant preset.** Runs the full deterministic plan — mistakes, backspaces, corrections, rewinds, and pauses — at copy-paste speed. Every operation keeps its guards and read-back verification. Work is sliced into short batches that yield through `MessageChannel`, so browser timer throttling in background tabs does not pace it. The plan card shows **Instant copy-paste** instead of a WPM readout.
- **Sessions survive tab and window switches.** Each tab keeps its own session. Switching tabs or windows, focusing the side panel, or hiding the page no longer aborts typing in the original field. Closing or navigating the owning tab still ends it. Each tab's side panel reattaches to its own session (`sidepanel.html?tabId=…`).
- **Shorter panel that collapses once execution starts.** The plan readout moved into the transport dock; the full editor collapses to a single compact progress box during countdown, active typing, and pause, then returns when the session ends.
- **Release refresh.** Version `0.3.1` is aligned across the manifest, package metadata, zip, README, and documentation; the core engine/algorithm is frozen at `1.3.0`.

## Why Typegait

- **One exact field, fail closed.** A session locks exactly one DOM field. There is no any-field or unsafe mode. Focus moving to another element, caret drift, target loss, tab close or navigation, unexpected input, and verification mismatches stop the session. Nothing resumes automatically; **Continue** is offered only after a recoverable safety-guard abort, re-verifies the exact locked field first, and is never automatic.
- **Instant or human-paced.** Pick **Instant** for the full plan at zero delay, a preset from **Careful** (36 WPM) through **Lightspeed** (6,000 WPM), or any custom target from 10 to 10,000 WPM or a total duration. Seeded plans are deterministic: the same text, timing, seed, toggles, and pins produce the same operations.
- **Built to stay out of the way.** The toolbar popup is paste → pace → Start with secondary controls in quiet disclosures. During a live session it shrinks to one progress box with Pause/Continue, live speed trim, and Stop.
- **Local and private by construction.** No network requests, telemetry, remote code, or storage of pasted text or page content.

## Quick start

**Requirements:** Node.js 20+ and npm (versions pinned in `package-lock.json`); Chrome or Edge 116+.

```sh
npm ci
npm run build
```

1. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked** → `dist/`.
2. Pin Typegait and click its icon to open the compact popup. (The same UI is also available as an optional, per-tab Chrome side panel from the side panel picker.)
3. `npm run package` builds `release/typegait-0.3.1.zip` with the extension files at the archive root. `dist/`, `release/`, and test output are generated locally and not committed.

## Usage

1. **Paste text** into the popup (up to 50,000 characters). Character, word, and line counts update live; **Seed** is in a disclosure.
2. **Set the pace** with the profile selector, the WPM field/slider (10–10,000 WPM), or **Duration**. Choose **Instant** for copy-paste speed. **Block keys while running** is on by default; countdown, mistake/rewind rates, and pause scale live in **Randomness & pauses**; delay ranges live in **Advanced timing**.
3. **Review the plan.** The plan card in the dock shows ETA, active WPM or **Instant copy-paste**, mistakes, rewinds, characters, words, steps, and feasibility. **Timeline** lets you toggle events and pin pause delays.
4. **Click Start**, then click the target field during the countdown and leave focus there.
5. **Control the session.** At countdown zero the focused field is captured, validated, and locked. The panel collapses to its progress box and a compact HUD appears on the page. Use **Pause**/**Continue** and **Stop** in either, or:
   - **Alt+Shift+P** pauses or continues.
   - **Alt+Shift+X** stops immediately.
   - Rebinding is available at `chrome://extensions/shortcuts`; on macOS, Alt is Option.
6. **Completion and recovery.**
   - **Completed:** the typed segment equals the pasted text exactly at the locked caret; existing text before and after the caret is preserved and verified.
   - **Error:** capture or preflight rejection (password, non-editable, unsupported newline, `maxLength` overflow, non-collapsed selection, hidden target) ends in phase `error` with zero edits.
   - **Guard abort:** focus moved, caret drifted, input was detected with keyboard lock off, or verification failed. Partial edits stay. Panel and HUD offer **Continue** only when the abort is resumable. Restore the field to the typed prefix and focus/caret, then click **Continue**; Typegait re-checks the same locked field and either finishes or refuses safely with no further edits. **Continue is never automatic.**
   - **Not resumable:** user **Stop**, the emergency shortcut, tab close, navigation, capture errors, and completion. Start a new session after fixing the field.

### Sessions across tabs and windows

- Each tab runs its own session. Switching tabs or windows, focusing the side panel, or hiding the page does not stop typing in the owning tab; the original field keeps receiving verified edits.
- The background service worker tracks live sessions per tab in memory and persists only ids (`tabId`, `windowId`, `sessionId`) as a JSON array under `typegait.activeSession` in `chrome.storage.session`. Per-tab side panels point at `sidepanel.html?tabId=<id>` and rehydrate from the content script (or the background's cached terminal state).
- Closing or navigating the owning tab still hard-aborts that session and notifies extension pages. Other tabs' sessions are unaffected.
- Keyboard commands go to the active tab's session, or to the sole live session when only one exists.

### Field support at a glance

| Target | Support | Notes |
| --- | --- | --- |
| `<input>` types `text`, `search`, `email`, `url`, `tel`; `<textarea>` | Supported | Existing content is preserved around the locked collapsed caret. Email is verified by value only. Textarea supports LF newlines. |
| Plain inline `contenteditable` | Best-effort | Single-line plain inline editing host with a collapsed caret; strict text and caret verification. |
| Existing content in a supported field | Supported | Never cleared; the whole field is verified as `prefix + typed text + suffix`. |
| Password, disabled/read-only/`aria-disabled`, non-editable, unsupported input types | Rejected | Capture/preflight rejection: phase `error`, zero edits. |
| Non-collapsed selection, rich/multiline/nested `contenteditable`, newlines outside `<textarea>`, `maxLength` overflow | Rejected | Before the first edit, phase `error`. |
| Iframes, fields in shadow roots, canvas editors, browser chrome, `file://` pages | Unsupported | Out of reach or out of scope. |

Full matrix: [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md). Safety design and abort codes: [docs/SAFETY.md](docs/SAFETY.md).

## Safety model

- **Exactness is verified, never assumed.** Each edit is read back synchronously and compared with the expected whole field and caret. A mismatch aborts instead of overwriting or retrying.
- **Capture rejection differs from runtime abort.** Ineligible targets end in `error` with zero edits; violations after lock end in `aborted`.
- **Continue is narrow and explicit.** Only guard-originated aborts retain a recovery snapshot. **Continue** re-verifies the same element as connected, visible, editable, focused, with the exact expected value and caret/selection. Any mismatch clears the snapshot and stays `aborted` with no edit. User Stop, supervisor aborts, navigation, capture errors, and completion are never resumable.
- **Keyboard lock is page-level.** It cancels trusted `keydown` events delivered to the page while a live session has lock enabled. Browser/OS shortcuts, keys typed while browser UI has focus, page capture listeners registered earlier, and non-keyboard input (paste, drop, IME, scripted changes) are not blocked and remain guarded.

## Permissions and privacy

| Manifest entry | Why Typegait needs it |
| --- | --- |
| `action.default_popup` (`popup.html`) | The toolbar icon opens this compact 380px popup. It shrinks to the live dock while a session runs and closes naturally when you click the page. |
| `sidePanel` | Keeps the same UI available as an optional per-tab Chrome side panel (each tab's panel targets `sidepanel.html?tabId=<id>`). |
| `storage` | Stores only the ids-only session records (JSON array of `{ tabId, windowId, sessionId }`) under `typegait.activeSession` in `chrome.storage.session`, so the worker can route commands and restore supervision after suspension. No pasted text, page content, field values, plans, or URLs are stored. |
| `scripting` | Injects the content script on demand into the selected tab. There is no always-on content script. |
| `host_permissions` (`http://*/*`, `https://*/*`) | Allows on-demand injection and messaging on normal web pages. Browser pages and `file://` URLs are excluded. |
| `commands` | Declares the default Alt+Shift+P and Alt+Shift+X shortcuts. |

Pasted text, generated plans, and typed content live only in memory in the popup/side panel and content script; background tracking and cached latest state live only in worker memory. Typegait does not request the `tabs` permission, makes no network requests, uses no remote code, and has no analytics or accounts. See [ADR-0004](docs/ADR/0004-extension-permissions-and-privacy.md).

## Development and verification

The E2E suite needs a Playwright Chromium build: `npx playwright install chromium` (or set `CHROMIUM_EXECUTABLE`).

| Command | Purpose |
| --- | --- |
| `npm run build` | Bundle the popup/side-panel UI, content script, and background worker into `dist/`. |
| `npm run typecheck` | TypeScript compiler with `--noEmit`. |
| `npm test` | Vitest unit/integration suite. |
| `npm run test:e2e` | Build, then run the Playwright Chromium suite against the unpacked extension. |
| `npm run verify` | Typecheck, unit tests, then build. |
| `npm run package` | Build, then zip `dist/` into `release/typegait-<version>.zip`. |

Observed locally on 2026-12-25 for v0.3.1: `npm run verify` passed (strict typecheck, **384 Vitest tests in 18 files**, build); `npm run test:e2e` passed **25 Playwright tests in 5 spec files** (3.6 minutes); `npm run package` produced `release/typegait-0.3.1.zip` (72.4 KB). Design decisions and limits are documented as ADRs and current-state docs; observed coverage and remaining manual checks are in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md), with the chronological evidence record in [docs/DEVLOG.md](docs/DEVLOG.md).

| Path | Responsibility |
| --- | --- |
| `src/core/` | Pure deterministic engine (1.3.0): normalization, stats, presets, instant plan solving, human jitter, variance-preserving solver, replay/validation. No DOM, Chrome APIs, clocks, or randomness. |
| `src/content/` | Injected content script: bootstrap, open-shadow-root HUD, session controller (timed and Instant loops), keyboard lock, guards, resumable-abort snapshot, adapters, read-back verification. |
| `src/sidepanel/` | Preact + TypeScript popup/side-panel UI: paste-to-Start editor, disclosures, plan card in dock, live collapse, live speed trim, per-tab hydration and state sequencing. |
| `src/background/` | MV3 service worker: per-tab side panel options (optional sidebar), per-tab session map and ids-only persistence, tab close/navigation supervision, command routing, `TG_GET_STATE` cache. |
| `src/shared/` | Message protocol, session phases, abort reasons, and storage key. |
| `tests/` | Vitest suites (`core`, `content`, `background`, `sidepanel`) and Playwright E2E (`e2e`). |
| `docs/` | Plan, architecture, safety, compatibility, contracts, ADRs, log, requests, screenshots. |

## Documentation

- [docs/README.md](docs/README.md) — documentation index and release status.
- [docs/PLAN.md](docs/PLAN.md) — scope, milestones, acceptance criteria, roadmap.
- [docs/SAFETY.md](docs/SAFETY.md) — lock lifecycle, guards, abort codes, keyboard lock, Continue, limitations.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — modules, data flow, popup/sidepanel surfaces, Instant execution, multi-tab sessions, build.
- [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) — support matrix and observed verification coverage.
- [docs/CONTRACTS.md](docs/CONTRACTS.md) — frozen internal interfaces.
- [docs/DEVLOG.md](docs/DEVLOG.md) · [docs/REQUESTS.md](docs/REQUESTS.md) — chronological log and tracked change history.
- ADRs: [0001 name/scope](docs/ADR/0001-product-name-and-scope.md) · [0002 browser-first core](docs/ADR/0002-browser-first-typescript-core.md) · [0003 exact-field lock](docs/ADR/0003-exact-field-lock-safety-default.md) · [0004 permissions/privacy](docs/ADR/0004-extension-permissions-and-privacy.md).

## Limitations

- Chromium desktop only (Chrome and Edge). Cannot type into browser chrome, other applications, PDF viewers, the Web Store, iframes, fields inside shadow roots, or canvas editors.
- `contenteditable` and framework-controlled editors are best-effort; strict verification aborts on mismatch. Newlines are supported only in `<textarea>`. `<input type="email">` is tracked by value only.
- Typegait cannot stop page scripts from modifying the DOM asynchronously; it detects mismatches at guard points and aborts, but cannot prevent later changes after completion.
- Human pacing is browser-timer based, not hard real time. Near 10,000 WPM, key delays sit at the 1 ms floor where timer resolution dominates; short texts may not be feasible at extreme targets, and the plan card reports the range.
- **Instant** is not timer-paced: it slices work into short batches (bounded by 8 ms or 400 operations) and yields via `MessageChannel` (falling back to `setTimeout(0)`), so wall-clock duration depends on browser/CPU speed and field cost rather than a fixed ETA. Guards, read-back verification, pause/Continue, and Stop still run between or during batches. In background tabs, timers may still clamp; the content script's `MessageChannel` yield avoids timer pacing, but exact throughput depends on the browser.
- Keyboard lock cannot intercept browser/OS shortcuts, keys typed while browser UI has focus, earlier capture-phase page listeners, or non-keyboard input such as paste, drop, IME, and scripted changes.
- Automated E2E covers the fixture paths listed in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md); remaining matrix rows rely on unit/jsdom/mocked-background tests or manual checks.

## Disclaimer

Use Typegait only on systems, forms, and fields where automated input is permitted. Never use it on password fields, secure credential fields, banking or payment fields, or any field you are not authorized to automate. Typegait rejects password fields by design, but you are responsible for complying with the rules of any site or application you use it on.
