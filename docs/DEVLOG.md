# Typegait Engineering Log

Chronological record of decisions and verified milestones. Entries state what changed, what was decided, and how it was verified. Unverified work is labeled in progress or pending. Do not record test results until the commands have actually been run and observed. Never include raw terminal logs, screenshots, usernames, email addresses, local absolute paths, remote URLs, tokens, session ids, IP addresses, or device and build identifiers.

## 2026-12-24 - Planning

- **Product plan.** Defined Typegait as a Chromium Manifest V3 extension first: paste text, choose timing and speed, Arm & Start, click the target field during an editable countdown, and have one locked field receive human-paced typing with pauses, typos, backspaces, corrections, and phrase rewinds. A completed session must leave the field equal to the pasted text exactly. The product is fully local and offline.
- **Naming.** Renamed the working name HumanType to Typegait. Typewright and several other candidate names are already used by typing tools. Typegait passed a preliminary collision check with only an unrelated ASN.1 symbol found. This is not legal or trademark clearance; re-check before public distribution.
- **Native-to-browser pivot.** Deferred the earlier native desktop app plan (Tauri/Rust). The environment has no Rust toolchain, so v0.1 targets the Chromium extension and implements the core as pure deterministic TypeScript with no DOM, Chrome APIs, clocks, randomness, or network. Native desktop and a Rust/WASM core remain future options; parity test vectors are planned for any future port. No native app, Firefox extension, or Rust/WASM core exists.
- **Safety default resolved.** Exact DOM field lock is mandatory; there is no any-field or unsafe mode. At countdown end the focused editable field is captured; password fields, non-editable targets, and unsupported targets are rejected. Focus loss, selection or caret drift, target removal or hidden state, tab or window switch, navigation, hidden page, physical typing, verification failure, and similar hazards trigger a hard abort. There is no auto-resume, no auto-retarget, and no auto-retry; re-arm is required. `input` (text, search, email, url, tel), `textarea`, and plain `contenteditable` are supported; newlines are rejected on single-line inputs and contenteditable in v1, while textarea supports newlines. Contenteditable and complex framework editors are best-effort with strict verification and abort.
- **Timing Studio design.** Editable WPM (speed mode) and total duration `mm:ss` (duration mode with feasible min/max), countdown, mistake rate, rewind rate, pause scale, advanced numeric fields and ranges (key-delay bounds, backspace, detection, comma, sentence, paragraph, and distraction pauses, rhythm variation, punctuation slowdown, immediate-correction ratio, distraction rate), per-pause pin overrides with reset, event toggles, live speed trim from 0.5x to 2.0x affecting remaining unpinned ops only, and a deterministic seed. Profile presets: casual, average, fast, careful, distracted, custom.
- **Extension shape.** MV3 Chromium extension with a Preact side panel, programmatic content-script injection via `chrome.scripting` with `http`/`https` host permissions, typed messaging among side panel, background service worker, and content script, and an in-page HUD in an open shadow root on `#typegait-hud-host`. Planned permissions: `sidePanel`, `storage`, `scripting`, plus `http`/`https` host permissions and the two keyboard commands; no `tabs` permission. Default commands: Alt+Shift+P (pause/resume) and Alt+Shift+X (abort), configurable at `chrome://extensions/shortcuts`.
- **Privacy and storage.** No network access, no remote code, no persistence or transmission of pasted text or page content. The only planned stored value is `typegait.activeSession` in `chrome.storage.session` (`{ tabId, windowId, sessionId }`).
- **Contracts and docs.** Froze internal contracts in `docs/CONTRACTS.md` (core API and engine rules, side panel test ids and messages, content script behavior, background service worker, build and package scripts). Wrote the documentation set: README, plan, safety, architecture, compatibility matrix, ADR-0001 through ADR-0004, and this log. Contract follow-ups are tracked in `docs/PLAN.md` section 14.
- **Implementation swarm started.** Parallel implementation work began across the core engine, content script and safety adapters, side panel UI, and background supervisor plus build/package/test infrastructure. At the time of this entry those workstreams are **in progress** and not verified; docs and implementation are being produced concurrently.
- **Repository.** Initialized locally on `main` with a neutral repo-local author. A private remote is planned. No test, build, or browser verification results are recorded for this date.
- **Implementation sync (same day; design notes only, not verification).** As implementation files landed, the docs were checked against them and corrected where the contract left details open:
  - Manifest declares MV3, Typegait `0.1.0`, `minimum_chrome_version` 116, permissions `sidePanel`, `storage`, `scripting`, host permissions `http://*/*` and `https://*/*`, commands `toggle-pause` (Alt+Shift+P) and `abort-session` (Alt+Shift+X), and a self-only extension CSP. No `tabs`, `activeTab`, or declarative content scripts.
  - Build script bundles IIFE outputs `dist/sidepanel.js`, `dist/content.js`, and `dist/background.js`, and copies `manifest.json`, `sidepanel.html`, optional `sidepanel.css`, and icons; no source maps.
  - Background worker registers the active session from `TG_STATE` phases `countdown`/`active`/`paused` as a JSON-encoded `{ tabId, windowId, sessionId }` under `typegait.activeSession` in `chrome.storage.session`, restores it after worker restart, and clears it on terminal phases, supervisor aborts, and tab removal. Supervisor aborts message the locked tab with `TG_ABORT` (`external: true`, reason string) where reachable and broadcast `TG_EXTERNAL_ABORT`. Commands forward `TG_TOGGLE_PAUSE` or `TG_ABORT` (reason string) to the active tab.
  - Content adapters reject password, unsupported, unverifiable, and newline-incompatible targets with `unsupported-target`; disabled/read-only targets with `target-readonly`; non-collapsed or unverifiable selections with `selection-moved`. Preflight rejects `maxLength` values too short for the plan. Edits try a native editing command first and fall back to `setRangeText`/`Range` plus an `InputEvent`, reading back value/text and selection after each attempt.
  - Scheduler clamps speed trim to 0.5x-2.0x, scales the un-elapsed remainder of the current unpinned wait and later waits, and keeps pinned waits in real time. `notice` pauses sample `detectionDelayMs`.
  - Remaining open contract items: adapter `capture()` reads a non-empty field without rejecting it, so the controller/capture gate must enforce the empty-target rule for exact replay; `TG_DISMISS_HUD` is not in the contract's side-panel send list; countdown pausing and the reason-string-to-code mapping are not frozen. See `docs/PLAN.md` section 14.

## Next / running

Append results under these sections only when they are actually observed.

### Core engine

- **Status:** in progress.
- **To record when verified:** implemented modules, `npm run typecheck` outcome, `npm test` scope and pass/fail counts, determinism and replay findings, any contract follow-ups resolved.

### Content script and safety

- **Status:** in progress.
- **To record when verified:** adapter coverage (input, textarea, contenteditable), capture/eligibility behavior, guard and abort-code coverage from unit/jsdom/fake-timer tests, pause/resume and speed-trim semantics, cleanup, and any limitations found.

### Side panel and Timing Studio

- **Status:** in progress.
- **To record when verified:** editable controls, required `data-testid` coverage, preview and feasibility display, timeline pins/toggles, live speed trim, message handling, and side panel test results.

### Background supervisor and build infrastructure

- **Status:** in progress.
- **To record when verified:** action click opening the side panel, command routing, tab/window watcher aborts and `TG_EXTERNAL_ABORT`, session record lifecycle, build output in `dist/`, `npm run verify` and `npm run package` outcomes.

### End-to-end verification

- **Status:** pending. No real-browser run has been recorded.
- **To record when verified:** Chromium launch with unpacked `dist/`, fixture coverage from `docs/COMPATIBILITY.md`, exactness checks, kill-switch checks, storage and network observations, pass/fail counts, and uncovered cases. Do not paste raw logs, screenshots, or traces.

### Packaging and private publish

- **Status:** pending.
- **To record when verified:** package artifact produced under `release/`, unpacked-load and zip contents check, commit summary on `main`, private remote push result recorded without including the remote URL or credentials.

### Entry template for later work

```md
## YYYY-MM-DD - <topic>

- **Changed:**
- **Decisions:**
- **Verification:** <commands run, scope, pass/fail, date observed> or "not yet verified"
- **Open items:**
```
