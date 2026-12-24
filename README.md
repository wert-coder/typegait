# Typegait

Typegait is a Chromium (Manifest V3) extension that types pasted text into one locked field with human-paced timing: pauses, typos, backspaces, corrections, and phrase rewinds. A completed session always leaves the field equal to the pasted text exactly. Everything runs locally and offline.

**Status: v0.1.0 - implementation in progress.** The product plan, safety model, architecture, and internal contracts are in place. The core engine, content script, side panel, background supervisor, and build/test infrastructure are being implemented in parallel. Nothing in this repository is released or verified in a real browser yet. See [docs/PLAN.md](docs/PLAN.md) for the milestone checklist and [docs/DEVLOG.md](docs/DEVLOG.md) for the current log.

## Features (v0.1 scope)

- **Deterministic timing engine.** Pure TypeScript with seeded randomness, stable event ids, exact replay validation, and feasible-range solving in WPM and duration modes.
- **Timing Studio.** Editable WPM or total duration (`mm:ss` with feasible min/max), countdown, mistake rate, rewind rate, pause scale, advanced pause and rhythm fields, per-pause pins with reset, event toggles, deterministic seed, and live speed trim (0.5x-2.0x) while a session runs.
- **Exact-field lock.** The target field is captured at the end of an editable countdown and locked before the first edit. Password fields, non-editable elements, unsupported targets, and fields that cannot satisfy exact replay are rejected.
- **Hard aborts.** Focus loss, caret drift, target removal, tab or window changes, page navigation, hidden page, physical typing, or any verification mismatch stop the session immediately. Nothing auto-resumes or retries.
- **Clear controls.** Side panel with Stop & Release, an in-page HUD in an open shadow root, and keyboard shortcuts (Alt+Shift+P pause/resume, Alt+Shift+X abort).
- **Local and private.** No network requests, no telemetry, no remote code, and no persistence of pasted text or typed content.

## Safety model in brief

- Exact DOM field lock is mandatory. There is no any-field or unsafe mode.
- At the end of the countdown, the focused editable field is captured. It must be a supported, eligible, empty field.
- Every operation is guarded before and after its wait, applied through a DOM adapter, and read back immediately. Any mismatch is a hard abort.
- After an abort, the session is over. You must clear or fix the field and Arm & Start again.

Read [docs/SAFETY.md](docs/SAFETY.md) for the full threat model, eligibility rules, abort reason codes, and limitations.

## Install (load unpacked, developer build)

Requirements: Node.js and npm (a current LTS release is recommended; tool versions are declared in `package.json`) and Chromium-based Chrome or Edge, version 116 or newer (`minimum_chrome_version` in the manifest).

From the repository root (`~/typegait`):

```sh
npm install
npm run build
```

Then:

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select the `dist/` directory produced by the build.
4. Pin Typegait to the toolbar.
5. Click the Typegait icon to open the side panel.

The build scripts and manifest are under active implementation as of this writing; the steps above describe the intended v0.1 workflow. `npm run package` is planned to produce a zip under `release/` from `dist/`.

## Usage

1. Click the pinned Typegait icon to open the side panel.
2. Paste the text to type (up to 50,000 characters per the engine contract) and choose a profile or edit timing directly. In WPM mode the target speed drives active typing time; in duration mode the total schedule targets `mm:ss` within the displayed feasible range. Review warnings and the plan summary.
3. Optionally inspect the timeline, toggle events, pin individual pause durations, and set a deterministic seed.
4. Click **Arm & Start**. A countdown begins.
5. During the countdown, click the field that should receive the text and leave focus there. At the end of the countdown the focused field is captured and locked.
6. The HUD shows progress. Use **Pause** or **Stop & Release** from the HUD or side panel, or press **Alt+Shift+P** to pause/resume and **Alt+Shift+X** to abort. Both shortcuts can be changed at `chrome://extensions/shortcuts`.
7. On success the field contains the pasted text exactly. On abort the session ends; partial edits already applied stay in the field, so fix or clear it and arm a new session.

Field rules at a glance:

- Supported: `<input>` of type `text`, `search`, `email`, `url`, or `tel`; `<textarea>`; plain `contenteditable` elements.
- Newlines are supported in `<textarea>` only. They are rejected before any edit on single-line inputs and on `contenteditable` in v1.
- Password fields, non-editable elements, unsupported input types, and fields that are not empty are rejected.
- `contenteditable` and framework-controlled editors are best-effort and rely on strict verification. Canvas editors, iframes, and target fields inside shadow roots are unsupported in v0.1. See [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Permissions

The planned Manifest V3 permission set is intentionally small. See [ADR-0004](docs/ADR/0004-extension-permissions-and-privacy.md) for the full rationale.

| Manifest entry | Why Typegait needs it |
| --- | --- |
| `sidePanel` | Hosts the main Typegait UI in the browser side panel. |
| `storage` | The background worker stores only the active session record (tab id, window id, session id, JSON-encoded) in `chrome.storage.session` so it can supervise tab and window changes and restore the record after service-worker suspension. No pasted text or page content is stored. |
| `scripting` | Injects the content script on demand into the selected tab with `chrome.scripting.executeScript`. There is no always-on content script. |
| `host_permissions` (`http://*/*`, `https://*/*`) | Allows on-demand injection and messaging on normal web pages. Browser pages, the Web Store, and `file://` URLs are not included. |
| `commands` (manifest key, not a permission) | Declares the default keyboard shortcuts Alt+Shift+P (pause/resume) and Alt+Shift+X (abort). Users can rebind them at `chrome://extensions/shortcuts`. |

Typegait does not request the `tabs` permission, makes no network requests, uses no remote code, and uses no analytics.

## Development commands

These scripts are declared in `package.json`. The verification and E2E layers are still being built, so do not assume they pass yet.

| Command | Purpose |
| --- | --- |
| `npm run build` | Bundle the side panel, content script, and background service worker and copy static assets into `dist/`. |
| `npm run typecheck` | Run the TypeScript compiler with `--noEmit`. |
| `npm test` | Run the Vitest unit and integration suite. |
| `npm run test:watch` | Run Vitest in watch mode. |
| `npm run test:e2e` | Build, then run the Playwright end-to-end suite. Pending. |
| `npm run verify` | `typecheck`, unit tests, then `build`. |
| `npm run package` | Build, then zip `dist/` into `release/`. |

## Architecture map

The planned source layout (implementation in progress; only the shared contract files are guaranteed to exist at this stage):

| Path | Responsibility |
| --- | --- |
| `src/core/` | Pure deterministic engine: input normalization, text stats, plan generation, event/timing solving, replay, validation. No DOM, Chrome APIs, clocks, or randomness. |
| `src/content/` | Programmatically injected content script: idempotent bootstrap, HUD in an open shadow root, countdown and capture, exact-field lock, guards, DOM adapters, scheduler/controller, read-back verification. |
| `src/sidepanel/` | Preact + TypeScript side panel: text input, Timing Studio, preview and warnings, timeline, transport controls, live speed trim. Bundled to `dist/sidepanel.js`. |
| `src/background/` | MV3 service worker: opens the side panel from the action, routes keyboard commands, and supervises the active session for tab/window changes. |
| `src/shared/` | Shared message protocol, session phases, abort reason codes, and storage keys. |
| `scripts/` | Build (`scripts/build.mjs`) and packaging (`scripts/package.mjs`) scripts. |
| `tests/` | Vitest unit/integration tests and Playwright end-to-end tests. |
| `docs/` | Contracts, plan, safety, architecture, compatibility matrix, ADRs, and engineering log. |

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Documentation

- [docs/PLAN.md](docs/PLAN.md) - product and build plan, scope, milestones, acceptance criteria, risks, roadmap.
- [docs/SAFETY.md](docs/SAFETY.md) - safety design, threat model, abort codes, limitations.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) - modules, data flow, message protocol, state machine, build.
- [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) - expected support matrix per field type and environment.
- [docs/CONTRACTS.md](docs/CONTRACTS.md) - frozen internal interfaces.
- [docs/DEVLOG.md](docs/DEVLOG.md) - chronological engineering log.
- ADRs: [0001 product name and scope](docs/ADR/0001-product-name-and-scope.md), [0002 browser-first TypeScript core](docs/ADR/0002-browser-first-typescript-core.md), [0003 exact-field lock](docs/ADR/0003-exact-field-lock-safety-default.md), [0004 permissions and privacy](docs/ADR/0004-extension-permissions-and-privacy.md).

## Privacy

- Pasted text, generated plans, and typed content stay in memory in the side panel and content script. They are never stored or sent anywhere.
- Timeline event labels are short, human-readable descriptions (for example, a mistake count) and never contain page data.
- The only persisted record is `typegait.activeSession` in `chrome.storage.session`, containing `{ tabId, windowId, sessionId }` so the supervisor can abort on tab or window changes. It holds no page content.
- No network requests, no remote scripts, no analytics, no accounts, and no secrets.

## Limitations (v0.1)

- Chromium only (Chrome and Edge as target browsers). Firefox is not supported yet.
- Cannot type into browser chrome (address bar, other extension pages), other applications, PDF viewers, or the Web Store.
- `contenteditable` and complex framework editors are best-effort; strict verification aborts on mismatch instead of forcing edits.
- Canvas-based editors, closed shadow roots, iframes, and target fields inside shadow roots are unsupported.
- Newlines are not supported outside `<textarea>` in v1.
- Typegait cannot stop page scripts from modifying the DOM asynchronously. It detects mismatches at guard points and aborts, but it cannot prevent later page changes after a session completes.
- Timing is browser-timer based and not hard real-time.
- Real-browser E2E verification is pending as of this writing.

## Disclaimer

Use Typegait only on systems, forms, and fields where automated input is permitted. Never use it on password fields, secure credential fields, banking or payment fields, or any field you are not authorized to automate. Typegait rejects password fields by design, but you are responsible for complying with the rules of any site or application you use it on.
