# Typegait

**Human-paced typing into one locked field — exact output, verified character by character, up to 10,000 WPM.**

Typegait is a private, local-only Chromium (Manifest V3) extension. Paste text, pick a pace, start the countdown, click one field, and watch it receive realistic typing: uneven human rhythm, pauses, typos, backspaces, corrections, and phrase rewinds. When the session finishes, the typed segment equals the pasted text exactly at the locked caret, and any existing content around it is preserved and verified.

**Current release: v0.2.0** (engine 1.2.0) · implemented and locally verified · private repository, not published to a browser store. `npm run package` builds the release zip at `release/typegait-0.2.0.zip`.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/panel.png" width="300" alt="Typegait side panel: paste text, choose speed, review the plan, and Start"><br>
      <sub><b>Side panel</b> — paste text, pick a pace, review the plan, Start.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/paused-page.png" width="320" alt="Paused warm-neutral Typegait HUD with Continue over a partially typed message field"><br>
      <sub><b>On the page</b> — the warm-neutral HUD while paused, with Continue and Stop.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/live-panel.png" width="300" alt="Typegait side panel collapsed to a small live progress box while paused"><br>
      <sub><b>Live session</b> — the panel collapses to one small progress box until the session ends.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/completed-page.png" width="320" alt="Completed HUD after the exact message was typed into the field"><br>
      <sub><b>Completed</b> — exact text verified, target field released.</sub>
    </td>
  </tr>
</table>

## What's new in v0.2.0

- **Faster ceiling and Lightspeed.** Target speed now spans **10–10,000 WPM**, with a new **Lightspeed** preset at 6,000 WPM and custom targets up to the 10,000 WPM ceiling.
- **Human rhythm that survives speed.** Per-keystroke delays are sampled from a skewed distribution with occasional micro-hesitations, and a water-filling solver preserves relative variance at high speeds instead of flattening every delay to the 1 ms floor.
- **Block keys while running.** On by default, keyboard lock cancels stray physical key presses inside the page during countdown, active typing, and pause without aborting. Extension shortcuts and HUD/panel controls keep working; turn it off to restore abort-on-typing.
- **Continue after safety-guard aborts.** After a focus, caret, input, verification, or similar guard abort, the panel and HUD offer **Continue**. It is never automatic: it re-verifies the exact same locked field and either finishes the remaining text or refuses safely with no edits.
- **Calmer control surface.** A compact warm-neutral palette, secondary controls in quiet disclosures, a live session that shrinks the panel to one small progress box, and a matching small in-page HUD.
- **Release and documentation refresh.** Extension version `0.2.0` is aligned across the manifest, package metadata, release zip, README, and documentation set.

## Why Typegait

- **One exact field, fail closed.** A session locks exactly one DOM field at the end of the countdown. There is no any-field mode and no unsafe mode. Focus loss, caret drift, target loss, tab or window changes, navigation, hidden pages, unexpected input, and verification mismatches stop the session immediately. Nothing resumes automatically.
- **Fast when you need it.** Choose a preset from Careful (36 WPM) through Warp (1,000) and Lightspeed (6,000), or enter any speed from 10 to 10,000 WPM with the numeric field or logarithmic slider. You can also plan by total duration instead of WPM. The plan card reports the feasible range before you start.
- **Human rhythm, not a metronome.** Per-keystroke delays are uneven by default and keep their relative spread at high speeds. Seed generation stays deterministic: the same text, timing, seed, toggles, and pins always produce the same plan.
- **Small, calm control surface.** The panel is built around paste → pace → Start. Seed, randomness and pause knobs, advanced timing, and the timeline live in compact disclosures. During a live session the panel collapses to a small progress box and returns in full when the session ends.
- **Local and private by construction.** No network requests, telemetry, remote code, or storage of pasted text or page content.

## Quick start

**Requirements:** Node.js 20 or newer and npm (dependency versions are pinned in `package-lock.json`); Chrome or Edge version 116 or newer.

From the repository root:

```sh
npm ci
npm run build
```

Then load the extension:

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select the generated `dist/` directory.
3. Pin Typegait to the toolbar and click its icon to open the side panel.

`npm run package` builds `release/typegait-0.2.0.zip`, with the built extension files at the archive root. `dist/`, `release/`, and test output are generated locally and are not committed.

## Usage

1. **Paste your text** into the side panel (up to 50,000 characters). Character, word, and line counts update live. Open **Seed** if you want a different deterministic seed.
2. **Set the pace** with a preset, the WPM field/slider (10–10,000 WPM), or **Duration** (`mm:ss` or seconds). Leave **Block keys while running** checked to keep stray keystrokes out of the page while Typegait runs. Open **Randomness & pauses** for countdown (0–15 seconds), mistake rate, rewind rate, and pause scale, or **Advanced timing** for delay ranges, variation, and other fundamentals.
3. **Review the plan.** The Plan card shows ETA including countdown, active WPM (`WPM active`), mistakes and rewinds, character/word/step counts, and feasibility. Warnings and blocking errors appear before you start. Expand **Timeline** to toggle individual mistake/rewind events or pin and reset individual pause durations.
4. **Click Start.** The countdown begins immediately. During the countdown, click the field you want typed into and leave focus there.
5. **Let it type, or take control.** At countdown zero the focused field is captured, validated, and locked. While a session is live, the side panel shows only its small progress box and the in-page HUD shows a small progress box in the corner. Use **Pause** / **Continue** and **Stop** in the panel box, in the HUD, or by shortcut:
   - **Alt+Shift+P** pauses or continues a live session.
   - **Alt+Shift+X** stops immediately.
   - Pausing during the countdown freezes the remaining countdown before any field is locked; **Continue** restarts it from the frozen remainder. Pausing while typing freezes the remaining wait over the locked field; **Continue** resumes from the same spot.
   - With **Block keys while running** enabled, physical key presses inside the page are cancelled during countdown, typing, and pause. Modifier keys and the Alt+Shift+P/X shortcuts pass through so emergency controls still work. Unchecking it restores abort-on-typing.
   - Rebind shortcuts at `chrome://extensions/shortcuts`. On macOS, Alt is the Option key.
6. **Completion, errors, and Continue.**
   - **Completed:** the typed segment equals the pasted text exactly at the locked caret, and the whole field equals its captured initial content with that text inserted (in an empty field, the field equals the pasted text exactly). The full panel returns.
   - **Capture or preflight error:** the session ends in phase `error` with zero edits and the HUD shows `Error: ...`.
   - **Safety-guard abort:** focus moved, caret drifted, input was detected with lock off, verification failed, or a similar guard stopped the session. Partial edits already applied stay in the field. The panel and HUD show **Continue** only for these recoverable aborts. Restore the field to its typed prefix (and focus/caret if needed), then click **Continue**. Typegait re-checks the same locked field and finishes the remaining operations, or refuses safely with the reason and no further edits. **Continue is never automatic.**
   - **Not resumable:** user **Stop**, the emergency shortcut, tab/window changes, navigation, hidden pages, capture errors, and completion. Fix or clear the field and start a new session.

### Field support at a glance

| Target | Support | Notes |
| --- | --- | --- |
| `<input>` types `text`, `search`, `email`, `url`, `tel` | Supported | Existing content allowed and preserved around the locked collapsed caret. Email is verified by whole value only because Chromium exposes no selection API for it. |
| `<textarea>` | Supported | Existing content preserved; LF newlines supported. |
| Plain inline `contenteditable` | Best-effort | Single-line plain inline editing host with a collapsed caret; strict whole-text and caret verification. |
| Existing content in any supported field | Supported | Never cleared. Typed text inserts at the locked caret; the whole field is verified as `prefix + typed text + suffix`. |
| Password fields, disabled/read-only/`aria-disabled` fields, non-editable elements, unsupported input types | Rejected | Capture/preflight rejections end in phase `error` with zero edits. |
| Non-collapsed selections, nested/rich/multiline `contenteditable`, newlines outside `<textarea>`, `maxLength` overflow | Rejected | Rejected before the first edit in phase `error`. |
| Iframes, fields inside shadow roots, closed shadow roots, canvas editors, browser chrome, `file://` pages | Unsupported | Outside the extension's reach or deliberately out of scope. |

Full matrix: [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md). Safety design and abort codes: [docs/SAFETY.md](docs/SAFETY.md).

## Safety model

- **Exactness is verified, never assumed.** Every edit is read back synchronously and compared with the expected whole field and caret. A mismatch aborts with `verification-failed` or `selection-moved`; Typegait does not overwrite, patch around, or retry a mismatch.
- **Capture rejection is separate from runtime abort.** Ineligible targets and preflight failures end in phase `error` with zero edits. Violations after lock end in phase `aborted`.
- **Continue is narrow and explicit.** Only guard-originated aborts retain a recovery snapshot. **Continue** re-verifies that the same element is connected, visible, editable, and focused, with the exact expected value and expected caret/selection. Any mismatch clears the snapshot, stays in `aborted`, shows the reason, and makes no edit. User Stop, emergency and supervisor aborts, navigation, hidden pages, capture errors, and completion are never resumable.
- **Keyboard lock is page-level only.** It cancels trusted `keydown` events delivered to the page while a running session has lock enabled. It cannot block browser- or operating-system-level shortcuts, keys typed while browser UI (side panel, address bar, another tab) has focus, page listeners registered earlier in the capture phase, or non-keyboard input such as paste, drop, IME, and scripted changes; the existing guards still abort on those.

## Permissions

See [ADR-0004](docs/ADR/0004-extension-permissions-and-privacy.md) for the rationale.

| Manifest entry | Why Typegait needs it |
| --- | --- |
| `sidePanel` | Hosts the main Typegait UI in the browser side panel. |
| `storage` | Stores only the active session record (tab id, window id, session id) in `chrome.storage.session` so the supervisor can handle tab/window changes and recover after service-worker suspension. No pasted text or page content is stored. |
| `scripting` | Injects the content script on demand into the selected tab. There is no always-on content script. |
| `host_permissions` (`http://*/*`, `https://*/*`) | Allows on-demand injection and messaging on normal web pages. Browser pages and `file://` URLs are excluded. |
| `commands` (manifest key, not a permission) | Declares the default shortcuts Alt+Shift+P (pause/continue) and Alt+Shift+X (abort). |

Typegait does not request the `tabs` permission, makes no network requests, uses no remote code, and has no analytics.

## Privacy

- Pasted text, generated plans, and typed content live only in memory in the side panel and content script. They are never stored or sent anywhere.
- Timeline event labels are short, generic descriptions and never contain page data.
- The only persisted value is `typegait.activeSession` in `chrome.storage.session`: a JSON-encoded `{ tabId, windowId, sessionId }` record used by the supervisor while a session is live. It holds no page content, text, or URLs.
- No network requests, remote scripts, analytics, accounts, or secrets.

## Development

The E2E suite needs a Playwright Chromium build; install it once with `npx playwright install chromium` (or point `CHROMIUM_EXECUTABLE` at a compatible Chromium executable).

| Command | Purpose |
| --- | --- |
| `npm run build` | Bundle the side panel, content script, and background service worker and copy static assets into `dist/`. |
| `npm run typecheck` | Run the TypeScript compiler with `--noEmit`. |
| `npm test` | Run the Vitest unit/integration suite. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run test:e2e` | Build, then run the Playwright end-to-end suite in Chromium. |
| `npm run verify` | Typecheck, unit tests, then build. |
| `npm run package` | Build, then zip `dist/` into `release/` as `typegait-<version>.zip`. |

Locally observed on 2026-12-25 for v0.2.0: `npm run verify` passed (strict typecheck, 351 Vitest tests in 16 files, build); `npm run test:e2e` passed 23 Playwright tests in 5 spec files against the built unpacked extension in Chromium; `npm run package` produced `release/typegait-0.2.0.zip` (69.2 KB). Observed coverage, scope limits, and remaining manual browser checks are listed in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md); the engineering record is in [docs/DEVLOG.md](docs/DEVLOG.md).

### Project layout

| Path | Responsibility |
| --- | --- |
| `src/core/` | Pure deterministic engine (1.2.0): normalization, stats, presets and timing rules, event generation, human jitter sampling, variance-preserving timing solver, replay and validation. No DOM, Chrome APIs, clocks, or randomness. |
| `src/content/` | Programmatically injected content script: bootstrap, compact HUD in an open shadow root, session controller, keyboard lock, guards, resumable-abort snapshot, DOM adapters, scheduler, read-back verification. |
| `src/sidepanel/` | Preact + TypeScript side panel: paste-to-Start layout, pace controls, plan card, warnings, timeline, transport dock that collapses to a live progress box, live speed trim, Continue after recoverable guard aborts, and incoming-state sequencing. |
| `src/background/` | MV3 service worker: opens the side panel from the toolbar action, routes keyboard commands to the active session tab, and supervises tab/window changes. |
| `src/shared/` | Message protocol (`TG_ARM`, `TG_TOGGLE_PAUSE`, `TG_RESUME`, `TG_ABORT`, `TG_SET_SPEED`, `TG_STATE`, `TG_EXTERNAL_ABORT`), session phases, abort reason codes, and storage keys. |
| `scripts/` | Build, packaging, and icon generation scripts. |
| `tests/` | Vitest unit/integration suites (`tests/core`, `tests/content`, `tests/background`, `tests/sidepanel`) and Playwright E2E (`tests/e2e`). |
| `docs/` | Contracts, plan, safety, architecture, compatibility, ADRs, engineering log, requested-change tracking, and screenshots. |

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Documentation

Start at the [documentation index](docs/README.md), or jump directly to:

- [docs/PLAN.md](docs/PLAN.md) — product and build plan, scope, milestones, acceptance criteria, roadmap.
- [docs/SAFETY.md](docs/SAFETY.md) — safety design, threat model, abort codes, keyboard lock and Continue guarantees, limitations.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — modules, data flow, message protocol, state machine, build.
- [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) — support matrix and observed verification coverage.
- [docs/CONTRACTS.md](docs/CONTRACTS.md) — frozen internal interfaces.
- [docs/DEVLOG.md](docs/DEVLOG.md) — chronological engineering log with verified results.
- [docs/REQUESTS.md](docs/REQUESTS.md) — tracked change requests, progress, and verification results.
- ADRs: [0001 product name and scope](docs/ADR/0001-product-name-and-scope.md), [0002 browser-first TypeScript core](docs/ADR/0002-browser-first-typescript-core.md), [0003 exact-field lock](docs/ADR/0003-exact-field-lock-safety-default.md), [0004 permissions and privacy](docs/ADR/0004-extension-permissions-and-privacy.md).

## Limitations

- Chromium desktop only (Chrome and Edge are the target browsers). Firefox, Safari, and mobile are not supported.
- Cannot type into browser chrome (address bar, extension pages), other applications, PDF viewers, or the Web Store.
- `contenteditable` and framework-controlled editors are best-effort; strict verification aborts on mismatch instead of forcing edits.
- `<input type="email">` is tracked by value only because Chromium exposes no selection API; caret position is not independently verified, and native editing commands must produce exactly one atom inserted or deleted.
- Canvas-based editors, closed shadow roots, iframes, and fields inside shadow roots are unsupported.
- Newlines are supported in `<textarea>` only.
- Typegait cannot stop page scripts from modifying the DOM asynchronously. It detects mismatches at guard points and aborts, but cannot prevent later page changes after completion.
- Timing is browser-timer based and not hard real time. At Warp, Lightspeed, and custom speeds near 10,000 WPM, individual key delays sit at or near the 1 ms floor where browser timer resolution dominates; very short texts may not be feasible at extreme targets, and the plan card reports the feasible range. Exactness verification is unaffected.
- Keyboard lock blocks trusted key presses delivered to the page while a session is live. It cannot intercept browser- or operating-system-level shortcuts, keys typed while browser UI has focus, page listeners registered earlier in the capture phase, or non-keyboard input channels such as paste, drop, IME, and scripted changes; those remain guarded by aborts.
- Automated browser verification covers the primary fixture paths (exact text in a text input clean, with mistakes/rewinds, around existing mid-field content, at Warp 1,000 WPM, custom 2,000 WPM, Lightspeed 6,000 WPM, and the 10,000 WPM ceiling; multiline textarea; plain contenteditable; HUD and side-panel Pause/Continue; countdown pause/Continue; keyboard lock on and off; Continue success and safe refusals after guard aborts; live minimal panel; live speed trim; focus-change, HUD Stop, and tab-switch aborts; capture rejections in phase `error` with zero edits and clean re-arm; and the smoke path). Other matrix rows are covered by unit/jsdom/mocked-background tests or remain manual checks; see [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) and [docs/DEVLOG.md](docs/DEVLOG.md).

## Disclaimer

Use Typegait only on systems, forms, and fields where automated input is permitted. Never use it on password fields, secure credential fields, banking or payment fields, or any field you are not authorized to automate. Typegait rejects password fields by design, but you are responsible for complying with the rules of any site or application you use it on.
