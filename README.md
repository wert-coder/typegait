# Typegait

**Human-paced typing into one locked field — exact output, verified character by character, at up to 10,000 WPM.**

Typegait is a private, local-only Chromium (Manifest V3) extension. Paste text, pick a pace, start the countdown, click one field, and watch it receive realistic typing: uneven human rhythm, pauses, typos, backspaces, corrections, and phrase rewinds. When the session finishes, the typed segment equals the pasted text exactly at the locked caret, and existing content around it is preserved and verified.

<p>
  <img src="docs/media/panel.png" width="250" alt="Typegait side panel: paste text, choose speed, review the plan, and Start" />
  <img src="docs/media/live-panel.png" width="280" alt="Typegait side panel collapsed to a small live progress box while paused" />
  <img src="docs/media/paused-page.png" width="360" alt="Paused warm-neutral in-page HUD with Continue over a partially typed message field" />
  <img src="docs/media/completed-page.png" width="360" alt="Completed in-page HUD after the exact message was typed into the field" />
</p>

**Status: v0.1.0, implemented and locally verified (private repository, not on the Chrome Web Store).** On 2026-12-25, `npm run verify` passed (strict typecheck, 351 Vitest tests in 16 files, build), `npm run test:e2e` passed 23 Playwright tests against the unpacked build in Chromium, and `npm run package` produced the release zip. Details and scope: [docs/DEVLOG.md](docs/DEVLOG.md) and [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Why Typegait

- **One exact field, fail closed.** A session locks exactly one DOM field at the end of the countdown. There is no any-field mode and no unsafe mode. Focus loss, caret drift, target loss, tab or window changes, navigation, hidden pages, unexpected input, and verification mismatches abort immediately. Nothing auto-resumes.
- **Fast when you need it.** Target speed spans **10 to 10,000 WPM** with a logarithmic slider and numeric input. Presets run slowest to fastest: Careful (36), Distracted (42), Casual (48), Average (62), Fast (140), Turbo (350), Warp (1,000), and **Lightspeed (6,000 WPM)**. You can also plan by total duration instead of WPM. Very fast targets stay feasible on typical text via 1 ms delay floors; the plan card reports the feasible range before you start.
- **Human rhythm, not a metronome.** Per-keystroke delays are sampled from a skewed distribution with occasional micro-hesitations. The solver preserves relative random variance at high speeds instead of flattening every delay to the floor, so fast typing still feels uneven. Seeded generation keeps the same text, timing, seed, toggles, and pins deterministic.
- **Block stray keys while running.** **Block keys while running** is on by default. During the countdown, active typing, and pause, physical key presses in the page are cancelled before reaching the page or the locked field instead of corrupting text or aborting the run. Extension shortcuts, HUD buttons, and panel buttons still work. Turn it off to restore the old behavior where a physical keystroke aborts the session.
- **Pause, Continue, and explicit Continue after a guard abort.** Pause/Continue works during countdown and active typing across the panel, HUD, and **Alt+Shift+P**. If a safety guard stops a session after lock (for example focus moved or a key slipped past when lock is off), the panel and HUD offer **Continue**. It never runs automatically: Continue first re-verifies the exact same field, visibility, editability, focus, expected value, and caret, then finishes the remaining operations. If anything changed, it refuses safely and clears the recovery snapshot.
- **Small, calm control surface.** The side panel is organized around paste → pace → Start in a warm-neutral light palette with one accent. Seed, randomness/pause knobs, advanced timing, and the timeline live in compact disclosures. During a live session the whole panel collapses to one small progress box with status, progress, live speed trim, Pause/Continue, and Stop; the full panel returns when the session ends.
- **Local and private by construction.** No network requests, telemetry, remote code, or persistence of pasted text or page content.

## Quick start

**Requirements:** Node.js 20 or newer (a current LTS release is recommended) and npm; dependency versions are pinned in `package-lock.json`. You also need Chromium-based Chrome or Edge version 116 or newer.

From the repository root:

```sh
npm ci
npm run build
```

Then load the extension:

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select the generated `dist/` directory.
3. Pin Typegait to the toolbar and click its icon to open the side panel.

The unpacked `dist/` directory and packaged `release/` zip are generated locally and are not committed.

## Usage

1. **Paste your text** into the side panel (up to 50,000 characters). Character, word, and line counts update live. Open **Seed** if you want a different deterministic seed.
2. **Set the pace** by choosing a preset or editing speed directly with the WPM field/slider (10–10,000 WPM), or switch to **Duration** and enter a target `mm:ss`. Leave **Block keys while running** checked to keep stray keystrokes out of the page while Typegait runs. Open **Randomness & pauses** for countdown (0–15 seconds), mistake rate, rewind rate, and pause scale, or **Advanced timing** for delay ranges, pause bounds, variation, and other fundamentals.
3. **Review the plan.** The Plan card shows ETA including countdown, active WPM (`WPM active`), mistakes/rewinds, character/word/step counts, and feasibility. Warnings and blocking errors appear before you start. Expand **Timeline** to toggle individual mistake/rewind events or pin and reset individual pause durations.
4. **Click Start.** The countdown begins immediately. During it, click the field you want typed into and leave focus there.
5. **Let it type, or take control.** At countdown zero the focused field is captured, validated, and locked. While a session is live, the side panel shows only its small progress box and the in-page HUD shows a small progress box in the corner. Use **Pause** / **Continue** and **Stop** in the panel box, in the HUD, or by shortcut:
   - **Alt+Shift+P** pauses or continues a live session.
   - **Alt+Shift+X** aborts immediately.
   - Pausing during the countdown freezes the remaining countdown before any field is locked; **Continue** restarts it from the frozen remainder. Pausing while typing freezes the remaining wait over the locked field; **Continue** resumes typing from the same spot.
   - With **Block keys while running** enabled, physical key presses inside the page are swallowed during countdown, typing, and pause. Modifier keys and the Alt+Shift+P/X shortcuts pass so emergency controls still work. Unchecking it restores abort-on-typing.
   - Rebind shortcuts at `chrome://extensions/shortcuts`. On macOS, Alt is the Option key.
6. **Completion, errors, and Continue.** On success the typed segment equals the pasted text exactly at the locked caret, and the whole field equals its captured initial content with that text inserted (in an empty field, the field equals the pasted text exactly). If capture or preflight rejects the field, the session ends in phase `error` with zero edits and the HUD shows `Error: ...`.
   - After a runtime guard abort (focus moved, caret drifted, value changed, typing detected, verification mismatch, and similar), the field is released and partial edits already applied stay in the field. The panel and HUD show **Continue** only for these recoverable aborts. Restore the field to its typed prefix (and focus/caret if needed), then click **Continue**. Typegait re-checks the same locked field and finishes the remaining operations, or refuses safely with the reason and no further edits. **Continue** is never automatic.
   - User **Stop**, emergency shortcut, tab/window changes, navigation, hidden page, capture errors, and completion are not resumable; fix or clear the field and start a new session.

### Field support at a glance

| Target | Support | Notes |
| --- | --- | --- |
| `<input>` types `text`, `search`, `email`, `url`, `tel` | Supported | Existing content allowed and preserved around the locked collapsed caret. Email is verified by whole value only because Chromium exposes no selection API for it. |
| `<textarea>` | Supported | Existing content preserved; LF newlines supported. |
| Plain inline `contenteditable` | Best-effort | Single-line plain inline editing host with a collapsed caret; strict whole-text and caret verification. |
| Existing content in any supported field | Supported | Never cleared. Typed text inserts at the locked caret; the whole field is verified as `prefix + typed text + suffix`. |
| Password fields, disabled/read-only/`aria-disabled` fields, non-editable elements, unsupported input types | Rejected | Capture/preflight rejections end in phase `error` with zero edits. |
| Non-collapsed selections, nested/rich/multiline `contenteditable`, newlines outside `<textarea>`, `maxLength` overflow | Rejected | Rejected before the first edit in phase `error`. |
| Iframes, fields inside shadow roots, canvas editors, browser chrome, `file://` pages | Unsupported | Outside the extension's reach or deliberately out of scope. |

Full matrix: [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md). Threat model and abort codes: [docs/SAFETY.md](docs/SAFETY.md).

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
| `npm run package` | Build, then zip `dist/` into `release/`. |

### Architecture map

| Path | Responsibility |
| --- | --- |
| `src/core/` | Pure deterministic engine: normalization, stats, presets and timing rules, event generation, human jitter sampling, variance-preserving timing solver, replay and validation. No DOM, Chrome APIs, clocks, or randomness. |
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
- [docs/REQUESTS.md](docs/REQUESTS.md) — tracked 2026-12-25 change requests, progress, and verification results.
- ADRs: [0001 product name and scope](docs/ADR/0001-product-name-and-scope.md), [0002 browser-first TypeScript core](docs/ADR/0002-browser-first-typescript-core.md), [0003 exact-field lock](docs/ADR/0003-exact-field-lock-safety-default.md), [0004 permissions and privacy](docs/ADR/0004-extension-permissions-and-privacy.md).

## Privacy

- Pasted text, generated plans, and typed content live only in memory in the side panel and content script. They are never stored or sent anywhere.
- Timeline event labels are short, generic descriptions and never contain page data.
- The only persisted value is `typegait.activeSession` in `chrome.storage.session`: a JSON-encoded `{ tabId, windowId, sessionId }` record used by the supervisor while a session is live. It holds no page content, text, or URLs.
- No network requests, remote scripts, analytics, accounts, or secrets.

## Limitations

- Chromium desktop only (Chrome and Edge are the target browsers). Firefox, Safari, and mobile are not supported.
- Cannot type into browser chrome (address bar, extension pages), other applications, PDF viewers, or the Web Store.
- `contenteditable` and framework-controlled editors are best-effort; strict verification aborts on mismatch instead of forcing edits.
- `<input type="email">` is tracked by value only because Chromium exposes no selection API; caret position is not independently verified, and native editing commands must produce exactly one atom inserted or deleted.
- Canvas-based editors, closed shadow roots, iframes, and fields inside shadow roots are unsupported.
- Newlines are supported in `<textarea>` only.
- Typegait cannot stop page scripts from modifying the DOM asynchronously. It detects mismatches at guard points and aborts, but cannot prevent later page changes after completion.
- Timing is browser-timer based and not hard real time. At Warp, Lightspeed, and custom speeds near 10,000 WPM, individual key delays sit at or near the 1 ms floor where browser timer resolution dominates; very short texts may not be feasible at extreme targets, and the plan card reports the feasible range. Exactness verification is unaffected.
- Keyboard lock blocks trusted key presses delivered to the page while a session is live. It cannot intercept browser- or operating-system-level shortcuts, keys typed while browser UI (side panel, address bar, another tab) has focus, page listeners registered earlier in the capture phase that observe events before Typegait, or non-keyboard input channels such as paste, drop, IME, and scripted changes; those remain guarded by aborts.
- Automated browser verification covers the primary fixture paths (exact text in a text input clean, with mistakes/rewinds, around existing mid-field content, at Warp 1,000 WPM, custom 2,000 WPM, Lightspeed 6,000 WPM, and the 10,000 WPM ceiling; multiline textarea; plain contenteditable; HUD and side-panel Pause/Continue; countdown pause/Continue; keyboard lock on and off; Continue success and safe refusals after guard aborts; live minimal panel; live speed trim; focus-change, HUD Stop, and tab-switch aborts; capture rejections in phase `error` with zero edits and clean re-arm; and the smoke path). Other matrix rows are covered by unit/jsdom/mocked-background tests or remain manual checks; see [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) and [docs/DEVLOG.md](docs/DEVLOG.md).

## Disclaimer

Use Typegait only on systems, forms, and fields where automated input is permitted. Never use it on password fields, secure credential fields, banking or payment fields, or any field you are not authorized to automate. Typegait rejects password fields by design, but you are responsible for complying with the rules of any site or application you use it on.
