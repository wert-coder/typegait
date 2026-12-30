# Typegait — Requested Changes & Progress

This file is the persistent, tracked checklist of every requested change. Entries are grouped by revision and updated step by step as work lands and is verified. Never include raw logs, local absolute paths, account names, or device data here.

**Current status:** Phase 1 (side-panel default, settings/draft persistence, absolute-deadline scheduling, background-worker ticker, 10,000 WPM ceiling retained, peak-length `maxLength` preflight) is merged to `main` and locally verified. Phase 2 (main-screen redesign, in-page field picker, picking/running/stopped/completed views, settings v2, Light/Dark themes, themed picker and HUD) is complete on branch `feat/phase-2-ui-redesign`, locally verified on 2026-12-30, and awaits explicit approval before merging to `main`. Revisions 1–5 are historical records of changes already merged into the v0.3.1 baseline. Phases 3–5 (session-module split, multiline contenteditable, cleanup/release) remain to be done; the version stays `0.3.1` until Phase 5. Nothing is published to a browser store.

## Revision 1 — Faster pacing, human jitter, keyboard lock, explicit Continue, and calm UI (2026-12-25)

**Revision status: complete and locally verified (2026-12-25).** All requested changes in sections 1–7 were implemented, documented, and checked by the commands recorded under [Observed verification (Revision 1)](#observed-verification-revision-1). The version bump and release packaging for these changes landed in Revision 2 as v0.2.0.

### 1. Much faster typing mode
- [x] Raise the validated WPM ceiling well above 2,000 WPM (10,000 WPM ceiling).
- [x] Add a built-in ultra-fast preset above Warp (Lightspeed, 6,000 WPM).
- [x] Keep exact active-WPM targeting, feasibility reporting, pins, and replay validation at every speed.
- [x] Update slider/input limits, preset ordering, docs, and tests.
  - `ENGINE_VERSION = ALGORITHM_VERSION = '1.2.0'`; `WPM_MIN = 10`, `WPM_MAX = 10_000`.
  - `lightspeed` preset (`Lightspeed`, 6,000 WPM, pause scale 0.25, rhythm variation 0.38) declared above `distracted`; profiles are listed slowest→fastest with `Lightspeed · 6,000 WPM` last before `Custom`.
  - Active delay minimum 1 ms and backspace interval minimum 1 ms keep minute-scale plans feasible; the solver water-fills active budgets so pinned delays and caps are exact.
  - Playwright E2E verified exact completion at the Lightspeed preset (6,000 WPM) and a custom 10,000 WPM target; Warp 1,000 WPM and custom 2,000 WPM remain covered. Core tests cover 350/1,000/2,000/6,000/10,000 WPM feasibility and validation bounds.

### 2. Human-like random speed (not robotic)
- [x] Make per-keystroke timing visibly inconsistent by default, with random jitter and occasional hesitations instead of a uniform delay.
- [x] Preserve relative random variance at high speeds and against delay floors (redesign the solver so variance is not flattened to the 1 ms minimum).
- [x] Keep seeded determinism: same text, timing, toggles, pins, and seed always produce the same plan.
- [x] Add statistical tests proving high-speed plans keep random variance and distinct delays.
  - `sampleTypeDelayMs` uses a lognormal spread `sigma = 0.14 + 0.46 * rhythmVariation`, clamped `0.25–4`, plus a hesitation branch (`chance = 0.06 + 0.16 * rhythmVariation`, extra `1.25–1.95×` factor).
  - `solver.ts` replaces single-factor scaling with `allocate(entries, budget)`: water-filling distributes the budget above each entry's lower bound in proportion to sampled raw delays, honoring per-entry caps. Relative spread survives at high speed instead of every delay collapsing to the floor.
  - `tests/core/plan.test.ts` adds determinism-inclusive statistical checks at 1,000, 2,000, 6,000, and 10,000 WPM (distinct per-keystroke delays and variance above the floor).

### 3. Keyboard-lock mode while running
- [x] Add a validated `lockKeyboard` timing option (default on) exposed as a visible toggle in the side panel.
- [x] During countdown, active typing, and paused states, intercept trusted physical keydowns in the capture phase and block them (`preventDefault` + stop propagation) instead of letting them reach the page or abort the run.
- [x] Keep explicit extension shortcuts (Alt+Shift+P pause/continue, Alt+Shift+X emergency stop) working, and keep HUD controls usable.
- [x] Keep the old abort-on-typing behavior when lock mode is off.
- [x] Reflect keyboard-lock state in the HUD detail/attribute and document browser-level shortcut limits.
  - `lockKeyboard: boolean` is validated (must be boolean), cloned, present in every preset and `DEFAULT_TIMING`; side panel toggle `lock-keyboard-input` labelled **Block keys while running**.
  - `controller.onKeyDown` (window capture) ignores untrusted/HUD-originated events and `isExtensionCommandCombo` (Alt+Shift+P/X), passes pure modifier keys, and under active lock cancels other trusted keydowns without aborting. When lock is off, the legacy `isLockedPhase()` + `isAbortingKeydown` path calls `abortWithRecovery('input-detected', 'Keyboard input detected')` during `active`/`paused` after lock; countdown ignores keys.
  - `SessionState.keyboardLocked` reflects running phases with lock enabled; HUD exposes `data-keyboard-lock="on|off"` plus a ` · keys locked` status suffix and lock-aware detail copy.
  - Limitation documented: page-level capture listeners cannot intercept browser/OS-level shortcuts (Alt+Shift+P/X still work by design) or non-keyboard input; paste/drop, IME, scripted changes, and keys landing while browser UI has focus remain guarded by aborts. Lock blocks typed keys reaching the page/field, not browser chrome.

### 4. Continue after a safety-guard abort
- [x] Keep a recovery snapshot only for safety-guard aborts (`focus-change`, `selection-moved`, `input-detected`, `verification-failed`, `target-readonly`, `lock-lost`); never for user Stop, external/tab/window aborts, capture errors, or completion.
- [x] Add `TG_RESUME` and `SessionState.resumable`; Continue is shown in the side panel and HUD only when the aborted session is resumable.
- [x] On Continue, re-verify the exact locked field: connected, visible, focused, editable, exact expected value, and expected caret/selection before resuming remaining ops from `currentOpIndex`.
- [x] If verification fails, refuse safely: stay aborted, clear the recovery snapshot, emit a clear reason, and never make an edit.
- [x] Emit fresh active state on resume so background registration and live speed reset behave correctly.
  - `controller.abortWithRecovery()` marks guard aborts resumable; `terminate()` captures `ResumeSnapshot` only when `resumable && phase === 'aborted'`. `resumeSession()` rejects when running (`A session is already running.`) or without a snapshot (`Nothing to continue.`), restores refs and re-runs `guardLock()` (connection, visibility, editability, focus, expected value, caret/selection).
  - On failure: snapshot, plan, target refs are cleared; phase stays `aborted`; `reasonCode`/`message` update; HUD/`TG_STATE` emit; panel drops the Continue affordance. On success: fresh `TimingScheduler` at the preserved `speedFactor`, `generation += 1`, phase `active`, listeners reattached, remaining ops run from `currentOpIndex`.
  - `SessionState` adds `resumable`, `keyboardLocked`, and monotonic per-controller `stateSeq`; `chrome.ts` parses them; `sessionGuard.ts` accepts strictly newer sequenced HUD-initiated Continue/refusal states after a resumable abort and rejects stale/equal-seq or foreign-session states.
  - Panel dock shows `resume-button` (**Continue**) only for `phase === 'aborted' && sessionState.resumable === true`; HUD shows `hud-resume` under the same condition. `resumeBusy` guards double clicks. HUD-initiated Continue/refusal reaches the panel through sequenced `TG_STATE` updates.

### 5. Simpler, smaller, calmer UI/UX
- [x] Reframe the side panel around paste → speed → Start with shorter copy and fewer visible controls.
- [x] Move secondary controls (seed, timing/realism knobs, advanced timing, timeline) into compact disclosures while keeping every required `data-testid` reachable.
- [x] Replace the dark slate/teal palette with a warm-neutral light palette and one accent across side panel and HUD.
- [x] Keep required contract test ids, labels (**Continue** when paused), and status semantics intact.
  - Side panel: warm page `#f4efe7`, surface `#fffdf9`, ink `#2b2622`, single terracotta accent `#bc4f2b`, green `#3f6f54`, amber `#c1872a`, danger `#b5453a`. Slim topbar (logo, Typegait, `Local only` chip). Cards: Text (seed in disclosure), Pace (preset + WPM/Duration segmented control, log slider, visible lock toggle; `Randomness & pauses` and `Advanced timing` in disclosures), Plan, Timeline in a disclosure, sticky dock.
  - Seed row moved into `<details data-testid="seed-section">`; `tuning-section` and `advanced-section` disclosures hold knobs and advanced delay ranges plus `data-testid` controls; `timeline-section` is a disclosure. All required ids remain reachable/editable (tests open ancestors).
  - HUD restyled to the same warm-neutral palette with a 252px progress box.

### 6. Live-session minimal mode (small progress box only)
- [x] During countdown/active/paused, collapse the side panel to only its compact progress/transport card (hide header, script, settings, plan, timeline).
- [x] Redesign the in-page HUD into a small progress box (status, progress, countdown/pause/stop/Continue as needed) with the same warm palette.
- [x] Restore the full panel when the session ends; keep HUD Pause/Continue/Stop/Dismiss working in live and terminal phases.
  - `App.tsx` renders `<form class="app" data-live={live ? 'true' : 'false'}>`. CSS `app[data-live="true"]` hides `.topbar` and `.workspace`, leaves `.dock` as a standalone rounded 12px-padded progress box. Live phases are `countdown`, `active`, `paused`; terminal phases restore the full panel.
  - Dock shows status pill, target/lock chips, countdown or progress, pause/Continue, Start (disabled live), resume (aborted+resumable), Stop, and live speed trim only while live; progress bar shows while live or completed.
  - HUD (`#typegait-hud-host`, open shadow root): status, thin progress line, detail line, `hud-pause` (Continue while paused), `hud-resume` (hidden unless aborted+resumable), `hud-stop`, `hud-dismiss` (hidden until terminal). Panel attributes `data-phase`, `data-keyboard-lock`, `data-reason-code`.
  - Playwright E2E verified collapse in active and paused states, box height under 320px, and full restoration after stop.

### 7. Tracking and documentation
- [x] Create and maintain this file at every step.
- [x] Update README, docs/README, PLAN, ARCHITECTURE, CONTRACTS, SAFETY, COMPATIBILITY, DEVLOG, manifest/package metadata, and screenshots.
- [x] Run typecheck, unit tests, build, Playwright E2E, packaging, and privacy/stale-doc scans; record observed results.
  - `public/manifest.json` and `package.json` descriptions updated for up to 10,000 WPM (further refined in Revision 2).
  - `docs/media/` recaptured with the warm-neutral panel/HUD: `panel.png` (380×860 idle panel), `live-panel.png` (380×190 minimal paused live box), `paused-page.png` and `completed-page.png` (720×520 warm HUD). Removed obsolete `paused-panel.png`. All screenshots use a synthetic fixture page and invented sample text; reviewed for personal/device data. `panel.png` was recaptured again in Revision 2 after a lock-hint copy update.

### Step-by-step progress log (Revision 1)

- [x] **Step 1 — Created this persistent requests/progress file.** Tracked as the revision checklist and kept current with every later step.
- [x] **Step 2 — Core engine: faster ceiling/preset, human jitter, variance-preserving solver.** `ENGINE_VERSION`/`ALGORITHM_VERSION` bumped to `1.2.0`; `WPM_MAX = 10_000`; `lightspeed` preset (6,000 WPM); log-normal jitter + hesitations in `sampling.ts`; water-filling `allocate()` solver in `solver.ts`; `lockKeyboard` config validation/cloning. Verified by `npm run typecheck` and core Vitest suites.
- [x] **Step 3 — Keyboard lock and content script safety.** Added keyboard-lock interception in `controller.ts` (`isExtensionCommandCombo`, `isModifierKey`, `onKeyDown` capture), HUD `data-keyboard-lock`/lock detail copy, and preserved abort-on-typing for lock-off mode. Added content tests.
- [x] **Step 4 — Resumable guard aborts, `TG_RESUME`, panel/HUD Continue.** Added `ResumeSnapshot`, `resumeSession()`, `TG_RESUME` message handling, `resumable`/`keyboardLocked`/`stateSeq` on `SessionState`, defensive parsing in `chrome.ts`, post-terminal state sequencing in `sessionGuard.ts`, `useSession` resume/resumeBusy, `resume-button` in the panel dock and `hud-resume` in the HUD. Unit/jsdom tests cover resume success, refusals, sequencing, and parsing.
- [x] **Step 5 — Compact warm-neutral UI + live minimal mode + HUD progress box.** Rewrote `styles.css` palette/layout, slim topbar, compact cards, disclosures for seed/tuning/advanced/timeline, lock toggle, live `data-live` collapse, progress bar visibility, and HUD styles/copy/resume button in `hud.ts`. Verified by typecheck/unit tests and Playwright.
- [x] **Step 6 — Unit, jsdom, and Playwright coverage.** Added/updated tests across core, content, side panel, and E2E: `tests/content/controller.resume.test.ts`, `tests/sidepanel/{chrome,sessionGuard,timingDraft}.test.ts`, `tests/e2e/controls.spec.ts`; updated existing fixtures/helpers/tests. Latest full runs observed below.
- [x] **Step 7 — Docs, screenshots, verification, packaging, and commit.** Updated metadata, all docs, and E2E coverage; recaptured sanitized screenshots; ran `npm run verify`, `npm run test:e2e`, `npm run package`; scanned staged tree for private/stale data; committed and pushed to the private remote. Observed results are recorded below and in `docs/DEVLOG.md`.

### Observed verification (Revision 1)

Last run on 2026-12-25 before the Revision 1 commit, at extension version `0.1.0` (superseded for the current v0.2.0 package by [Observed verification (Revision 2)](#observed-verification-revision-2-v020)):

- `npx tsc --noEmit` — exit 0.
- `npm run verify` — exit 0: strict typecheck clean, **351 Vitest tests passed in 16 files**, build succeeded (`dist/background.js` 8.7 KB, `dist/content.js` 76.9 KB, `dist/sidepanel.js` 184.7 KB, `dist/sidepanel.css` 26.6 KB, `dist/manifest.json` 1.3 KB, icons, `dist/sidepanel.html`).
  - Test distribution: core 117 (plan 51, text 50, replay 13, purity 3); content 192 (controller.safety 60, controller.session 39, controller.resume 10, adapters 52, hud 12, scheduler 14, bootstrap 5); side panel 19 (sessionGuard 8, sessionText 5, chrome 3, timingDraft 3); background 23.
- `npm run test:e2e` — exit 0: **23 Playwright tests passed** in Chromium against the built unpacked extension, across 5 spec files: `smoke.spec.ts` (1), `typing.spec.ts` (8), `capture-and-live.spec.ts` (6), `safety.spec.ts` (2), `controls.spec.ts` (6). Run time observed: about 2.8 minutes with one worker.
- `npm run package` — exit 0: produced `release/typegait-0.1.0.zip` (69.2 KB, 11 files at archive root in the listing including the `icons/` directory entry, no source maps).
- Privacy/stale-doc scans — run on the staged tree before commit (see `docs/DEVLOG.md` entry for the sanitized result); screenshots reviewed as synthetic fixture content only.

## Revision 2 — v0.2.0 version, release, README, documentation, and public-facing polish (2026-12-25)

**Revision status: complete and locally verified (2026-12-25).** All requested changes below were implemented, documented, and checked by the commands recorded under [Observed verification (Revision 2)](#observed-verification-revision-2-v020).

### Requested changes (Revision 2)

#### 1. Version and release update
- [x] Bump the extension version from `0.1.0` to `0.2.0` in `package.json`, `package-lock.json` (top-level and `packages[""]`), and `public/manifest.json`; keep engine/algorithm `1.2.0` separate.
- [x] Declare `engines.node >= 20` in `package.json` and refine the package/manifest descriptions around private, local-only typing into one locked field with human-like timing, pauses, and corrections up to 10,000 WPM.
- [x] Rebuild and package `release/typegait-0.2.0.zip`; remove the stale `release/typegait-0.1.0.zip` local build artifact. `scripts/package.mjs` derives the archive name from the built manifest version automatically.

#### 2. README rewrite and public-facing polish
- [x] Lead with the value proposition, current v0.2.0 release status and zip name, a four-screenshot grid, what's new in v0.2.0, why Typegait, quick start, usage, field support, safety model, permissions, privacy, development commands, project layout, documentation links, limitations, and disclaimer.
- [x] Fix the stale "Nothing auto-resumes." wording to "Nothing resumes automatically." and describe the narrow explicit **Continue** exception consistently throughout.
- [x] Cross-check feature, count, command, permission, and support claims against code and observed verification; keep all screenshot alt text and doc links accurate.

#### 3. Documentation sweep and consistency
- [x] Update `docs/README.md`: index intro for v0.2.0, release section with version alignment and zip details, contributing notes, and media captions.
- [x] Update `docs/PLAN.md`: version/status v0.2.0, 3.1/3.2 current-release scope wording, corrected "backspace interval minimum 2 ms" → 1 ms, keyboard-lock hint copy, manifest description, roadmap, packaging zip, and build/release acceptance criteria (version alignment, Node >=20).
- [x] Update `docs/ARCHITECTURE.md`: v0.2.0 status, manifest version/description, storage wording, packaging/Node engines note, and observed verification/zip name.
- [x] Update `docs/COMPATIBILITY.md`: v0.2.0 status, v0.2 status labels/wording, contenteditable v0.2 wording, zip name, and observed verification.
- [x] Update `docs/CONTRACTS.md` and `docs/SAFETY.md`: v0.2 current-release wording, status, and zip/observed verification.
- [x] Add dated version notes to ADR-0001 through ADR-0004 while preserving their decisions (ADR-0003 already carries its 2026-12-25 amendment); update historical v0.1/v1 wording in those ADRs where it described the current release.
- [x] Add a DEVLOG intro note that entries are historical and add a 2026-12-25 entry for the v0.2.0 version/release/README/docs refresh.
- [x] Keep `docs/REQUESTS.md` current with both revisions, step logs, and observed verification.

#### 4. Copy polish kept in sync with docs
- [x] Side panel lock hint: **Keys blocked while running · Alt+Shift+X stops** when enabled; **Typing after countdown stops the session** when disabled.
- [x] HUD active lock detail: "Locked to this field. Keyboard input is blocked while running; Stop ends the session."
- [x] Paused-before-start Continue copy simplified to "Paused before start — click Continue to resume." when no countdown time remains.
- [x] Recaptured `docs/media/panel.png` (380×860) from the local fixture with synthetic text so the visible lock hint matches; reviewed for personal/device data.

#### 5. Verification and release hygiene
- [x] Run stale-doc, privacy, and link scans; `npm run verify`; `npm run test:e2e`; `npm run package`.
- [x] Review the staged diff for identifiers/secrets; commit on `main` with neutral identity; push to the private remote; verify clean synced tree.

### Step-by-step progress log (Revision 2)

- [x] **Step 1 — Survey.** Read README, all docs/ADRs, metadata, scripts, tests, and screenshots; identified stale `0.1.0`/`v0.1`/`v1` current-behavior wording, the 2 ms backspace claim, old zip references, the README auto-resume line, and the visible lock-hint copy in `panel.png`.
- [x] **Step 2 — Version bump.** Bumped `package.json`, `package-lock.json`, and `public/manifest.json` to `0.2.0`; added `engines.node >= 20`; refined package/manifest descriptions; confirmed engine/algorithm stay `1.2.0` and build/package scripts need no version edits. Verified packaging creates `release/typegait-0.2.0.zip` (69.2 KB) and removed the stale 0.1.0 zip from the local ignored `release/` directory.
- [x] **Step 3 — README and docs index rewrite.** Rewrote `README.md` and `docs/README.md` for v0.2.0; fixed auto-resume wording; aligned features, usage, fields, safety, permissions, privacy, development, layout, docs, limitations, and disclaimer. Updated small UI/HUD/status copy and recaptured `docs/media/panel.png`.
- [x] **Step 4 — Full documentation sweep.** Updated PLAN, ARCHITECTURE, COMPATIBILITY, CONTRACTS, SAFETY, ADR-0001–0004, and DEVLOG for version, zip, timing bounds, copy, and v0.2 current-release wording; kept historical entries clearly labeled.
- [x] **Step 5 — Verification, packaging, scans.** Ran the final verify, Playwright, package, stale/privacy/link scans, and screenshot review; recorded observed results below.
- [x] **Step 6 — Commit and push.** Staged only source/docs changes, reviewed the staged diff for identifiers, committed on `main` with the neutral repo identity, pushed, and confirmed a clean synced tree.

### Observed verification (Revision 2, v0.2.0)

Last run on 2026-12-25 before commit:

- `npm run verify` — exit 0: strict typecheck clean, **351 Vitest tests passed in 16 files**, build succeeded (`dist/background.js` 8.7 KB, `dist/content.js` 76.9 KB, `dist/sidepanel.js` 184.7 KB, `dist/sidepanel.css` 26.6 KB, `dist/manifest.json` 1.3 KB, `dist/sidepanel.html`, icons; no source maps). Build `dist/manifest.json` reports version `0.2.0` and the updated description.
- `npm run test:e2e` — exit 0: **23 Playwright tests passed** in Chromium against the built unpacked extension, across 5 spec files: `smoke.spec.ts` (1), `typing.spec.ts` (8), `capture-and-live.spec.ts` (6), `safety.spec.ts` (2), `controls.spec.ts` (6). Run time observed: **2.8 minutes** with one worker.
- `npm run package` — exit 0: produced `release/typegait-0.2.0.zip` (70,870 B = **69.2 KB**, **11 archive entries** including the `icons/` directory entry; `sidepanel.js` 189,106 B, `content.js` 78,734 B, `background.js` 8,957 B, `sidepanel.css` 27,266 B, `manifest.json` 1,306 B, `sidepanel.html` 395 B, icons 374/624/705/1,393 B; no source maps). The stale `release/typegait-0.1.0.zip` was removed from the ignored local `release/` directory.
- Documentation link scan — 13 markdown files (README, docs, ADRs), 136 relative links checked, 0 broken, all anchors resolved.
- Stale-doc scan — current-state docs (README, docs/README, PLAN, ARCHITECTURE, CONTRACTS, SAFETY, COMPATIBILITY) contain no current-behavior `0.1.0`/`v0.1`/`v1` wording, no old `typegait-0.1.0.zip` reference, no old lock-hint copy, and no "backspace interval minimum 2 ms" claim. Remaining older-version mentions are dated historical entries in DEVLOG/REQUESTS, ADR version notes, and this revision\'s own change log.
- Privacy scan — no project-authored local absolute paths, MAC addresses, private IPs, personal email addresses, tokens, or non-placeholder remote URLs in tracked text files. Matches are limited to documented manifest host-permission placeholders (`http://*/*`, `https://*/*`) and third-party npm registry URLs in `package-lock.json`. Screenshots use the synthetic fixture page and invented sample text; `docs/media/panel.png` was reviewed after recapture and the other three screenshots were confirmed unaffected by the copy changes.


## Revision 3 — Instant copy-paste mode, per-tab persistence, shorter collapsing panel, and v0.3.0 (2026-12-25)

**Revision status: complete and locally verified (2026-12-25).** All requested changes below were implemented, documented, and checked by the commands recorded under [Observed verification (Revision 3)](#observed-verification-revision-3-v030). Ships as the private, local-only v0.3.0 build (engine/algorithm 1.3.0); Revision 1 and Revision 2 remain as historical records above.

### Requested changes (Revision 3)

#### 1. Shorter, simpler side panel that collapses when execution starts
- [x] Shorten the default side panel: move the plan readout into the transport dock (`.dock__plan`), keep Text → Pace → Timeline → dock up front, and keep secondary controls in disclosures while preserving every required `data-testid`.
- [x] Collapse the panel once execution starts: during `countdown`, `active`, and `paused`, `data-live="true"` hides the top bar, workspace, and dock plan readout so only the compact progress/transport dock remains (height kept under 320px); terminal phases restore the full panel.
- [x] Preserve Start, Pause/Continue, and Stop controls and all prior contracts; keep the live dock under 320px.

#### 2. Per-tab session persistence across tab/window/page switches
- [x] Stop aborting on tab activation, window focus/loss, window blur/focusing the side panel, and page visibility changes; keep typing in the original locked field to exact completion.
- [x] Keep original-tab safety semantics: exact one-field lock, no password fields, capture/preflight rejection → phase `error` with zero edits, runtime guard violations → `aborted` (explicit Continue only for recoverable guard aborts), owning-tab close/navigation still terminal, no auto-resume.
- [x] Track live sessions per tab in a background `Map` plus a memory-only latest-state cache; persist only ids (`tabId`, `windowId`, `sessionId`) as a JSON array under `typegait.activeSession` in `chrome.storage.session` (legacy single-record restore accepted); route commands to the sole live session tab, otherwise the active tab; call `chrome.sidePanel.setOptions({ tabId, path, enabled: true })` per http(s) tab (`sidepanel.html?tabId=<id>`); answer `TG_GET_STATE` asynchronously `{ ok: true, session, state }`.
- [x] Side panel: `readPanelTabId`, `resolveStartTab`, `hydrateFromTab` on mount/visibility (content `TG_GET_STATE`, fallback to background cached terminal state only), commands target `targetTabIdRef`, and `TG_STATE` filtered by session id and sender tab.
- [x] Background tests mock `sidePanel.setOptions` and cover per-tab isolation, ids-only storage, command routing, owning-tab close/loading aborts, and activation not aborting; content/controller tests cover page visibility, window blur, and `TG_GET_STATE`; side-panel tests cover per-tab helpers and hydration.

#### 3. Instant copy-paste-speed mode
- [x] Add optional `TimingConfig.instant?: boolean` (validated boolean) and `instant` in `ProfileId`/`PROFILE_PRESETS`; the preset keeps `mode: 'wpm'`, `targetWpm: 10_000`, `targetDurationMs: 500`, `countdownSec: 3`, `lockKeyboard: true`, `instant: true`, and is listed last among presets before Custom.
- [x] Solver branch `solveInstant(rawOps)` keeps every emitted op (mistakes, backspaces, corrections, rewinds, pauses, pins) with `delayMs: 0`, ignores pins, returns `feasible: true` with `feasibleMinMs = feasibleMaxMs = 0`; `generatePlan` reports `activeWpm = wallWpm = 0`; event selection and op ids are identical with and without Instant. Engine/algorithm advanced to `1.3.0`.
- [x] Content execution: `runInstantSession` runs zero-delay ops in time-sliced batches bounded by `INSTANT_BATCH_MS = 8` ms and `INSTANT_BATCH_MAX_OPS = 400`, yields via `MessageChannel` (fallback `setTimeout(0)`), never timer-paces, and keeps per-op `guardLock()` plus shared `executeOp()` read-back verification; Pause stops at batch boundaries, Continue bumps the generation and restarts from `currentOpIndex`.
- [x] Side panel plan readout shows `plan-instant` (**Instant copy-paste**) instead of active WPM and `instant-hint` while Instant is active; editing WPM/duration/mode clears `instant` (other timing edits switch the select to Custom); the 390-op Instant E2E verifies exact completion under 10 s.

#### 4. Minimal GitHub-first README and v0.3.0 release/docs refresh
- [x] Rewrite `README.md` as a minimal, scannable GitHub-first page with synthetic screenshots, value proposition, what's new, why, quick start, usage (including sessions across tabs), field table, safety model, permissions/privacy, observed verification, layout, docs links, limitations, and disclaimer; rewrite `docs/README.md` index and release/media sections.
- [x] Sweep `docs/PLAN.md`, `docs/ARCHITECTURE.md`, `docs/COMPATIBILITY.md`, `docs/CONTRACTS.md`, `docs/SAFETY.md`, ADR-0001–0004, `docs/DEVLOG.md`, and `docs/REQUESTS.md` for v0.3.0/engine 1.3.0, Instant mode, per-tab persistence, no tab/window/visibility aborts, collapsed live dock, ids-only array storage, and observed counts/zip.
- [x] Bump extension version to `0.3.0` in `package.json`, `package-lock.json`, and `public/manifest.json`; update package/manifest descriptions; package `release/typegait-0.3.0.zip` and remove the stale `release/typegait-0.2.0.zip` local artifact.
- [x] Recapture all four `docs/media/` screenshots from synthetic fixture content and review for personal/device data.

### Step-by-step progress log (Revision 3)

- [x] **Step 1 — Survey and contract decisions.** Read current core, content controller, background worker, side panel, shared messages, tests, and docs; recorded the Instant draft/preset/solver semantics, batch/yield loop, per-tab Map/ids-array design, panel targeting, and no-abort semantics for tab/window/visibility changes.
- [x] **Step 2 — Core engine 1.3.0.** Added `TimingConfig.instant`, validation/clone/equality, `instant` preset/profile, `solveInstant`, zero WPM stats, and core tests (121 tests in 4 files).
- [x] **Step 3 — Content Instant loop and state query.** Added `runInstantSession`, `executeOp`, `yieldToMain`, `TG_GET_STATE` retained-state reply, removed visibility/window-blur aborts while keeping focus-to-another-element, target-loss, navigation, and guard aborts; added content tests (198 tests in 8 files including `controller.instant.test.ts`).
- [x] **Step 4 — Background per-tab sessions.** Rewrote supervisor: per-tab `Map` + memory-only `latestStates`, ids-only JSON array under `typegait.activeSession` (legacy single-record restore), per-tab `sidePanel.setOptions`, command routing, owning-tab close/loading aborts, async `TG_GET_STATE`, and no `windows.onFocusChanged`/activation aborts; updated background tests (30 tests).
- [x] **Step 5 — Side panel shortening, collapse, and hydration.** Moved `PlanCard` into `TransportDock`, hid top bar/workspace/dock plan under `data-live="true"`, added per-tab URL/start/hydration helpers, filtered state by session id/sender tab, added Instant select/hint/plan chip, and updated side-panel tests (36 tests in 5 files including `plan.test.ts`).
- [x] **Step 6 — E2E, README, docs, metadata, media.** Added tab-switch persistence and Instant profile E2E coverage (24 tests in 5 spec files), bumped version/descriptions, rewrote README and docs/README, swept current-state docs and ADRs, recaptured screenshots, and ran `npm run verify`, `npm run test:e2e`, `npm run package`.
- [x] **Step 7 — Scans, commit, and push.** Ran link/stale-doc/privacy scans, reviewed the staged diff, committed on `feat/instant-multitab-ui`, and pushed the feature branch to the private remote; `main` remains untouched pending explicit approval to merge.

### Observed verification (Revision 3, v0.3.0)

Last run on 2026-12-25 before commit:

- `npm run verify` — exit 0: strict typecheck clean, **385 Vitest tests passed in 18 files** (core 121: plan 55, text 50, replay 13, purity 3; content 198: controller.safety 60, controller.session 39, adapters 52, scheduler 14, hud 12, resume 10, instant 6, bootstrap 5; side panel 36: chrome 17, sessionGuard 8, sessionText 5, timingDraft 4, plan 2; background 30), build succeeded (`dist/background.js` 11.8 KB, `dist/content.js` 79.9 KB, `dist/sidepanel.js` 191.6 KB, `dist/sidepanel.css` 27.0 KB, `dist/manifest.json` 1.3 KB, `dist/sidepanel.html` 395 B, icons; no source maps); `dist/manifest.json` reports version `0.3.0`.
- `npm run test:e2e` — exit 0: **24 Playwright tests passed** in Chromium against the built unpacked extension across 5 spec files: `smoke.spec.ts` (1), `typing.spec.ts` (8), `capture-and-live.spec.ts` (7, including switching to the side-panel tab while typing and the Instant profile), `safety.spec.ts` (2), `controls.spec.ts` (6). Run time observed: **3.3 minutes** with one worker.
- `npm run package` — exit 0: produced `release/typegait-0.3.0.zip` (73,765 B = **72.0 KB**, **11 archive entries** including the `icons/` directory entry; `sidepanel.js` 196,246 B, `content.js` 81,836 B, `background.js` 12,066 B, `sidepanel.css` 27,606 B, `manifest.json` 1,308 B, `sidepanel.html` 395 B, icons 374/624/705/1,393 B; no source maps). Removed stale `release/typegait-0.2.0.zip` from the ignored local `release/` directory.
- Documentation link scan — 13 markdown files (README, docs, ADRs), 133 relative links checked, 0 broken, all anchors resolved.
- Stale-doc scan — current-state docs contain no stale `v0.2`/`0.2.0`/`1.2.0` current-behavior wording, old test counts (351/23), old zip size (69.2 KB), or old abort-on-tab/window/visibility claims; remaining older-version mentions are dated historical entries in DEVLOG/REQUESTS, ADR version notes, and this revision's change log.
- Privacy scan — no project-authored local absolute paths, raw logs, MAC addresses, private IPs, personal emails, tokens, or non-placeholder remote URLs in staged text files; matches limited to documented manifest host-permission placeholders and third-party npm registry URLs in `package-lock.json`. All four screenshots recaptured from synthetic fixture content (invented sample text; `panel.png` 380×699, `live-panel.png` 380×171, `paused-page.png`/`completed-page.png` 720×520) and reviewed for personal/device data.

## Revision 4 — Compact toolbar popup surface, Instant preset, and v0.3.1 (2026-12-25)

**Revision status: complete and locally verified (2026-12-25); committed on `feat/popup-surface` and awaiting explicit approval before merging to `main`.** All requested changes below were implemented, documented, and checked by the commands recorded under [Observed verification (Revision 4)](#observed-verification-revision-4-v031). Ships as the private, local-only v0.3.1 build (engine/algorithm 1.3.0); Revisions 1–3 remain as historical records above.

### Requested changes (Revision 4)

#### 1. Compact toolbar popup instead of a full-height side panel
- [x] Replace the action-click side-panel behavior with a compact toolbar popup: add `src/sidepanel/popup.html` (`<html lang="en" data-surface="popup">`) reusing `./sidepanel.css` and `./sidepanel.js`; declare `action.default_popup: "popup.html"` in `public/manifest.json` while keeping `side_panel.default_path: "sidepanel.html"` for the optional per-tab side panel.
- [x] Remove `configureSidePanel()` and every `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` call from the background worker so the manifest popup owns action clicks; keep per-tab `sidePanel.setOptions` panel targeting.
- [x] Style the popup surface in `src/sidepanel/styles.css`: fixed 380px width, 580px idle card height with the workspace scrolling, and `height: auto` while `data-live="true"` so Chrome shrinks the popup to the live dock (under 320px); terminal phases restore the 580px editor. The side panel keeps Chrome's full-height frame and the same live dock at the top.
- [x] Update `scripts/build.mjs` to preflight `action.default_popup === "popup.html"` and copy `popup.html` to `dist/`; update `scripts/package.mjs` to require `dist/popup.html` (12 archive entries).
- [x] Update background tests: keep the `setPanelBehavior` spy and assert it is never called while the manifest popup stays in charge. Add a Playwright smoke test for the popup surface: manifest `default_popup`/`default_path`, `data-surface="popup"`, 380×580 idle box, `instant` option with visible `plan-instant` and `instant-hint`, live height under 320px with the editor hidden during countdown, exact completion, and restored 580px height.

#### 2. Make the Instant preset visible and accessible
- [x] Confirm the Instant preset (`instant`, labelled `Instant · copy-paste speed`) is present in the popup's `profile-select` options along with the `instant-hint` and dock `plan-instant` chip, and cover it in the popup E2E test. (The E2E harness sets the select value, while the option list is asserted to contain `instant`.)
- [x] Document that the user must reload the unpacked extension from `dist/` at `chrome://extensions` after rebuilding to see the popup and Instant preset; a stale unpacked build explains why Instant was not visible.

#### 3. v0.3.1 version, release, README, and documentation refresh
- [x] Bump the extension version from `0.3.0` to `0.3.1` in `package.json`, `package-lock.json` (top-level and `packages[""]`), and `public/manifest.json`; keep `ENGINE_VERSION`/`ALGORITHM_VERSION` at `1.3.0`.
- [x] Package `release/typegait-0.3.1.zip` (expected `popup.html` included) and remove the stale `release/typegait-0.3.0.zip` local build artifact.
- [x] Sweep `README.md`, `docs/README.md`, `docs/PLAN.md`, `docs/ARCHITECTURE.md`, `docs/CONTRACTS.md`, `docs/SAFETY.md`, `docs/COMPATIBILITY.md`, ADR-0001–0004, `docs/DEVLOG.md`, and `docs/REQUESTS.md` for v0.3.1, the popup surface and no-`setPanelBehavior` wiring, 12-entry zip, 384 Vitest / 29 background / 25 Playwright observed verification, and popup/side-panel wording.

### Step-by-step progress log (Revision 4)

- [x] **Step 1 — Survey and surface decision.** Confirmed the action-click side panel is set by `sidePanel.setPanelBehavior` in the worker and the manifest lacks `action.default_popup`; chose a manifest-declared compact popup reusing the existing Preact UI/CSS/JS bundle, with the side panel kept as an optional per-tab surface.
- [x] **Step 2 — Popup surface and background cleanup.** Added `src/sidepanel/popup.html`, manifest `action.default_popup: "popup.html"`, version `0.3.1` across metadata, popup CSS overrides in `src/sidepanel/styles.css`, and removed `configureSidePanel`/`setPanelBehavior` and its startup/install hooks from `src/background/main.ts`; kept per-tab `sidePanel.setOptions`.
- [x] **Step 3 — Build, package, and test updates.** Updated `scripts/build.mjs` preflight/copy output and `scripts/package.mjs` expected outputs; updated `tests/background/main.test.ts` to assert `setPanelBehavior` is never called; extended `tests/e2e/smoke.spec.ts` with the popup/Instant/collapse test.
- [x] **Step 4 — Verification.** Observed `npm run verify` (strict typecheck, 384 Vitest tests in 18 files, build), `npx playwright test tests/e2e/smoke.spec.ts` (2 passed), `npm run test:e2e` (25 passed in 3.6 minutes), and `npm run package` (74,154 B = 72.4 KB, 12 archive entries including `popup.html`). Removed the stale `release/typegait-0.3.0.zip`.
- [x] **Step 5 — Documentation sweep.** Updated README, docs/README, PLAN, ARCHITECTURE, CONTRACTS, SAFETY, COMPATIBILITY, ADR-0001–0004, DEVLOG, and this file for v0.3.1 and the compact popup surface.
- [x] **Step 6 — Scans, commit, and push.** Ran link/stale-doc/privacy scans, reviewed the staged diff, committed on `feat/popup-surface`, and pushed only that branch to the private remote; `main` remains at the v0.3.0 commit pending explicit approval to merge.

### Observed verification (Revision 4, v0.3.1)

Last run on 2026-12-25 before commit:

- `npm run verify` — exit 0: strict typecheck clean, **384 Vitest tests passed in 18 files** (background now 29), build succeeded (`dist/background.js` 11.3 KB, `dist/content.js` 79.9 KB, `dist/sidepanel.js` 191.6 KB, `dist/sidepanel.css` 27.3 KB, `dist/manifest.json` 1.3 KB, `dist/popup.html` 416 B, `dist/sidepanel.html` 395 B, icons; no source maps); `dist/manifest.json` reports version `0.3.1` and `action.default_popup: "popup.html"`.
- `npx playwright test tests/e2e/smoke.spec.ts` — exit 0: **2 passed** (side-panel smoke and toolbar popup smoke).
- `npm run test:e2e` — exit 0: **25 Playwright tests passed** in Chromium against the built unpacked extension across 5 spec files: `smoke.spec.ts` (2), `typing.spec.ts` (8), `capture-and-live.spec.ts` (7), `safety.spec.ts` (2), `controls.spec.ts` (6). Run time observed: **3.6 minutes** with one worker.
- `npm run package` — exit 0: produced `release/typegait-0.3.1.zip` (74,154 B = **72.4 KB**, **12 archive entries** including the `icons/` directory entry; `sidepanel.js` 196,246 B, `content.js` 81,836 B, `sidepanel.css` 28,003 B, `background.js` 11,557 B, `manifest.json` 1,343 B, `popup.html` 416 B, `sidepanel.html` 395 B, icons 374/624/705/1,393 B; no source maps). Removed stale `release/typegait-0.3.0.zip` from the ignored local `release/` directory.
- Documentation link scan — 13 markdown files, 133 relative links checked, 0 broken, all anchors resolved.
- Stale-doc scan — current-state docs contain no stale `v0.3.0`/`0.3.0` current-behavior wording, old counts (385/30/24), old zip size (72.0 KB, 11 entries), or old `setPanelBehavior` action-click claims; remaining older-version mentions are dated historical entries in DEVLOG/REQUESTS and revision logs.
- Privacy scan — no project-authored local absolute paths, raw logs, MAC addresses, private IPs, personal emails, tokens, or non-placeholder remote URLs in staged text files; matches limited to documented manifest host-permission placeholders (`http://*/*`, `https://*/*`) and third-party npm registry URLs in `package-lock.json`. Screenshots remain the synthetic-fixture images from Revision 3 (unchanged UI content; popup idle height is 580px vs the 699px side-panel capture).

## Revision 5 — Professional README polish (2026-12-25)

**Revision status: complete, awaiting explicit approval before merging to `main`.** Documentation-only change committed on branch `docs/polish-readme`; no code, tests, manifest, or release version changed.

### Requested changes (Revision 5)

- [x] Rewrite `README.md` as a professional, scannable project README with consistent terminology and structure: overview, screenshot grid, key properties, release notes for v0.3.1 and included v0.3.0 capabilities, quick start, usage (basic workflow, completion/errors/recovery, sessions across tabs, field support), safety model, permissions and privacy, development commands with observed verification, architecture summary, project layout, documentation links, limitations, and disclaimer.
- [x] Remove casual/marketing phrasing and align every current-state claim with the implemented v0.3.1 build: compact toolbar popup primary surface with optional per-tab side panel, Instant preset in the popup profile list, 384 Vitest tests, 25 Playwright tests, 12-entry `release/typegait-0.3.1.zip` (72.4 KB), engine/algorithm `1.3.0`, and synthetic-fixture screenshots.
- [x] Re-run documentation link, stale-claim, and privacy scans; update `docs/README.md` status text and `docs/DEVLOG.md`; commit on the feature branch and push the branch only.

### Observed verification (Revision 5)

- Documentation link scan — 13 markdown files, **134 relative links checked, 0 broken**, all anchors resolved.
- Stale-claim scan — current-state README contains no stale `v0.3.0`/`0.3.0`/385/30/24/72.0 KB/11-entry or action-click-side-panel wording; version, popup, counts, zip, and engine claims match the merged v0.3.1 code and observed verification.
- Privacy scan — no local absolute paths, raw logs, personal/device identifiers, tokens, or non-placeholder remote URLs in README; screenshots remain the synthetic-fixture images.
- No code changed, so `npm run verify`, `npm run test:e2e`, and `npm run package` were not re-run; their last observed results for v0.3.1 remain recorded in Revision 4.

## Revision 6 — Phase 1: side-panel default, persistence, deadline scheduling, and preflight (2026-12-27)

**Revision status: complete, merged to `main`, pushed, and locally verified on 2026-12-27.** Branch commits: `22beea8`, `28942b0`, `2ec312d`, `67c989b`, `e896dc7`, `91455a5`, `52f9f41`; fast-forwarded `main` from `1de1d0f` to `52f9f41` with approval.

### Requested changes (Phase 1)

- [x] Make the side panel the default toolbar surface: remove `action.default_popup` and `popup.html`; background calls `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` (no new permissions).
- [x] Persist panel settings in `chrome.storage.local` and pasted draft text in `chrome.storage.session`; settings in `typegait.settings` (v1 at this phase), draft in `typegait.draftText` (removed when empty); hydrate once before saves, 150 ms debounce, `pagehide` flush, swallow storage failures, never persist a session.
- [x] Replace the relative-delay scheduler with absolute-deadline timing; add a background-worker `typegait-ticker` port so hidden tabs stay on pace while keeping a local fallback on disconnect.
- [x] Keep the 10–10,000 WPM limits unchanged (no lowering of top speed or presets).
- [x] Add peak-length `maxLength` preflight covering typing, backspaces, and rewinds.

### Implementation notes (Phase 1)

- Added `src/sidepanel/lib/persistence.ts`; wired hydration/saves in `src/sidepanel/hooks/useSession.ts` and `App.tsx`.
- Added `src/shared/ticker.ts` and worker ticker handling in `src/background/main.ts`; `TimingScheduler` (`src/content/scheduler.ts`) and countdown wait on absolute deadlines; `src/content/worker-timer.ts` client with local fallback.
- `adapter.preflight(plan)` in `src/content/adapters.ts` tracks running UTF-16 length across type/backspace/rewind ops and reports the required peak when it exceeds `maxLength`.
- Build/package preflight require `side_panel.default_path: "sidepanel.html"` and no `action.default_popup`; no popup file is copied or packaged.
- Hidden-tab measurements (raw Chromium via CDP, built unpacked extension): visible 10,000 WPM target reached ~9,991 active WPM with exact text; hidden 10,000 WPM ~9,996 active WPM, hidden 3,000 WPM 3,000 active WPM; long hidden cadence probe recorded in [DEVLOG.md](DEVLOG.md).

### Observed verification (Phase 1)

- `npm run verify` exited 0: strict typecheck, **407 Vitest tests in 20 files**, build.
- `npm run test:e2e` exited 0: **26 Playwright tests in 6 spec files** (3.2 minutes), including close/reopen persistence in real Chromium (`tests/e2e/persistence.spec.ts`).
- Docs were updated for the side-panel default, three storage keys, and ticker, with a fuller docs/screenshot sweep deferred to Phase 2/5.

## Revision 7 — Phase 2: main-screen redesign, field picker, views, settings v2, and themes (2026-12-30)

**Revision status: complete on branch `feat/phase-2-ui-redesign`; locally verified on 2026-12-30; awaiting explicit approval before merging to `main`.**

### Requested changes (Phase 2)

- [x] Redesign the main screen top-to-bottom: header with settings button; text box; word count and estimated time; three modes (Natural, Fast, Instant); speed slider hidden for Instant; Typos Off / Few / Lots; one primary **Pick field & type** button.
- [x] In-page field picker: highlight valid fields on hover, click selects, Esc cancels, then a short countdown; explain invalid-field reasons before anything starts.
- [x] Running view shows only progress, time left, Pause, and Stop.
- [x] Aborted view shows a plain-language reason plus Continue only when resumable.
- [x] Completed view; Settings contains countdown, detailed rates, and key blocking.
- [x] Remove timeline, pins, and seed from the UI (engine may keep them).
- [x] Light/dark themes, body text ≥13px, visible focus states, full keyboard use; restyle in-page HUD to match; show idle, picking, running, aborted, completed screenshots in both themes (10 screenshots).
- [x] Preserve the deterministic core, read-back verification, exact-field lock, fail-closed aborts, explicit Continue, password rejection, and zero network requests; no new dependencies or permissions; existing tests pass or changed only where intended behavior changed.

### Implementation checklist (Phase 2)

- [x] **Protocol and background.** `SessionPhase` includes `picking`; `PickMessage` (`TG_PICK` with `plan`, `countdownMs`, `sessionId`, optional `theme`), `CancelPickMessage` (`TG_CANCEL_PICK`), and broadcast `PickCancelledMessage` (`TG_PICK_CANCELLED`, `sessionId`) added to shared unions. Background treats `picking` as active for tab close/navigation supervision and clears the matching tab record/latest state on `TG_PICK_CANCELLED`.
- [x] **Picker (`src/content/picker.ts`).** Open shadow root on `#typegait-picker-host`; `field-picker` with `data-state="ready|valid|invalid"` and `data-theme`; `picker-highlight` (`data-kind`), `picker-banner`, `picker-reason`. Hover checks candidates via shared eligibility/preflight; non-editable targets show no highlight and explain on click; editable invalid candidates (password, unsupported types, newline plan on single-line, read-only/hidden, `maxLength` peak, rich contenteditable) highlight red with reason. Invalid clicks are prevented; valid click runs `onPicked` (connected, eligibility, focus, capture + preflight), then stops the picker and starts countdown. Esc cancels; `TG_CANCEL_PICK`/`TG_ABORT` cancel; theme forwarded from `TG_PICK` with `prefers-color-scheme` fallback.
- [x] **Controller.** `pick()` enters `picking` with no focus/lock/edit/HUD; `onPicked` verifies and begins countdown; `finishCountdown` confirms the picked target is connected and focused before locking (focus moved during countdown → `error` / `focus-change`, zero edits); `cancelPick()` only in `picking` returns to idle and broadcasts `TG_PICK_CANCELLED`; `TG_ARM` stays as legacy path for tests/back-compat.
- [x] **HUD.** Restyled warm-neutral box in an open shadow root, themed via `data-theme`; 13px base with visible focus; in terminal phases Pause and Stop are hidden, leaving Dismiss (plus Continue for resumable aborts). Updated unit tests from `.disabled` to `.hidden` assertions where the intended behavior changed.
- [x] **Side-panel UI.** `App.tsx` renders one of `MainView`, `SettingsView`, `PickingView`, `RunningView`, `StoppedView`, `CompletedView` under `Header`; `div.app` carries `data-phase`, `data-view`, `data-theme`. Implemented pace model (`src/sidepanel/lib/pace.ts`: Natural 62, Fast 140, Instant 10,000 with `instant: true`; log slider 10–10,000; Typos presets Off 0/0, Few 2.2/1.2, Lots 4.5/3, custom-rates hint), settings v2 (`theme`, `mode`, `timingDraft`; v1 migration drops seed/pins/event toggles), and 10–10,000 speed slider. Running view is minimal; stopped shows Continue only when resumable; completed shows typed characters/elapsed time and Done.
- [x] **Settings v2 persistence.** `SETTINGS_VERSION = 2`; `sanitizeSettings` migrates v1 and drops legacy fields; Instant normalizes to `instant: true` + `targetWpm: "10000"`; draft text unchanged in `chrome.storage.session`.
- [x] **Styling and accessibility.** Rewrote `src/sidepanel/styles.css` with warm-neutral light/dark custom properties, ≥13px body text, visible `:focus-visible` outlines, responsive layouts for panel width and composed captures; no external fonts/images.
- [x] **Legacy affordances intentionally removed.** Profile select, seed input, timeline, pin controls, live-speed trim, `data-live` live collapse, and the popup surface are no longer rendered. Unreachable legacy component files remain on disk for Phase 5 dead-code cleanup. Engine/profile/seed/pin capabilities and `TG_SET_SPEED` stay in code and tests.
- [x] **Tests.** Added `tests/content/controller.picker.test.ts` (22 tests) and `tests/sidepanel/pace.test.ts` (9 tests); updated background, content HUD/session/safety, side-panel chrome/persistence/sessionText, and all six Playwright E2E specs for the picker flow and new views. E2E coverage includes valid/invalid picker targets, picker-driven Instant flow, running view minimal controls, settings v2/draft close-reopen persistence, and 1,000/2,000/6,000/10,000 WPM typing.
- [x] **Screenshots.** Added a sanitized capture harness under ignored `scratch/` and 10 composed screenshots in `docs/media/`: `idle-{light,dark}.png` (panel only, 380×695) and `{picking,running,aborted,completed}-{light,dark}.png` (1200×580, synthetic fixture page left + panel right). Removed the old four Phase 1 screenshots. Reviewed all 10 for PII/device data; synthetic fixture and invented text only.
- [x] **Docs.** Rewrote `README.md` and `docs/README.md`; updated `docs/CONTRACTS.md`, `docs/ADR/0004-extension-permissions-and-privacy.md` (Revision 6 amendment), `docs/SAFETY.md`, `docs/PLAN.md`, `docs/ARCHITECTURE.md`, and `docs/COMPATIBILITY.md` for the picker, views, settings v2, themes, HUD terminal controls, actual test ids, and current observed results.

### Observed verification (Phase 2)

- `npm run verify` exited 0 on 2026-12-30: strict TypeScript typecheck, **451 Vitest tests passed in 22 files** (core 121/4 files, content 233/10 files, side panel 62/7 files, background 35/1 file), and build succeeded (`dist/background.js` 14.2 KB, `dist/content.js` 106.0 KB, `dist/sidepanel.js` 180.1 KB, `dist/sidepanel.css` 18.5 KB, `dist/sidepanel.html` 400 B, `dist/manifest.json` 1.3 KB, icons; no source maps, no `popup.html`).
- `npm run test:e2e` exited 0 on 2026-12-30: **26 Playwright tests passed in 6 spec files** in Chromium against the built unpacked extension (3.5 minutes), with one worker.
- Picker E2E verifies valid hover/click, password/number/non-editable/newline-on-single-line invalid cases with zero edits while staying in `picking`, Esc/Cancel to idle, and the picker-driven Instant flow from pick to Done. Running-view E2E asserts no inputs/links and visible progress, time left, Pause, Stop. Persistence E2E verifies settings v2 in `storage.local` and draft text only in `storage.session` across close/reopen.
- Unit/jsdom coverage includes all 22 picker tests (`controller.picker.test.ts`), nine pace/Typos helper tests, settings v2 migration/sanitization, HUD terminal hidden controls, background `picking`/`TG_PICK_CANCELLED`, and keyboard-lock, Continue, Instant, and tab-switch behavior.
- Manual checks not covered by E2E: real toolbar click/Chrome native side-panel frame, branded Chrome/Edge, live shortcut dispatch/rebinding, browser-chrome refusal, real-site hardening. Listed in [COMPATIBILITY.md](COMPATIBILITY.md).
- Earlier transient during Phase 2 development: one timeout in the HUD-pause E2E test (summary read `2:12` instead of ~14 s) did not reproduce across repeated reruns and the final full run; watch in future suites.

## Design rules to keep in future revisions

- Exact one-field lock is mandatory; never add an any-field/unsafe mode or auto-retry/auto-retarget. Explicit Continue after a guard abort is the only recovery path and must always re-verify the same locked field (connected, visible, editable, focused, exact expected value, expected caret) before resuming; never call it automatically. User Stop, external/supervisor/owning-tab-close/navigation aborts, capture errors, and completion are not resumable. Switching tabs or windows, window blur/focusing the side panel, and page visibility changes must never abort; closing or navigating the owning tab remains terminal for that tab only.
- Plan generation must stay pure/deterministic (`src/core` has no DOM, clocks, `Math.random`, or Chrome APIs). Any algorithm/bounds change bumps `ENGINE_VERSION`/`ALGORITHM_VERSION` and updates `tests/core` plus docs.
- Preserve per-keystroke jitter and relative variance at high speeds; do not regress to uniform scaling that flattens delays to the floor. Feasibility (`feasible`, `feasibleMinMs`, `feasibleMaxMs`, `infeasibleReason`) must stay accurate and visible before Start.
- Keep all required `data-testid` contracts from `docs/CONTRACTS.md` reachable, the paused label **Continue** on panel/HUD, and `data-phase` on `status-pill` plus `data-phase`/`data-view`/`data-theme` on `div.app`. The main screen is header + text + pace (Natural/Fast/Instant, slider hidden for Instant) + Typos + single **Pick field & type**; live phases render only the minimal running view (progress, time left, Pause/Continue, Stop); stopped shows Continue only when resumable; terminal HUD hides Pause/Stop and exposes Dismiss (plus Continue when resumable). Do not reintroduce popup surfaces, timeline, pins, seed, live-speed trim, or `data-live` collapse without a new revision.
- Keyboard lock only cancels trusted physical keydowns in page capture listeners during running phases; keep extension command combos, modifier keys, HUD controls, and the lock-off abort-on-typing path working. Document that browser/OS shortcuts are outside page reach.
- Instant plans must stay deterministic and identical to non-instant plans in event selection and op ids, keep every emitted op (mistakes, backspaces, corrections, rewinds, pauses) with `delayMs: 0`, and run through per-op guards and read-back verification. Slice Instant work into short batches bounded by 8 ms or 400 ops and yield through `MessageChannel` (fallback `setTimeout(0)`); never pace Instant with timers.
- Keep session tracking per tab in memory with only ids (`tabId`, `windowId`, `sessionId`) persisted as a JSON array under `typegait.activeSession` in `chrome.storage.session`; never store text, plans, field values, URLs, or page content, and keep latest states memory-only. `picking`, `countdown`, `active`, and `paused` are active supervised phases; `TG_PICK_CANCELLED` clears only the matching tab record. Route commands to the sole live session tab when exactly one exists, otherwise the active tab; target each http(s) tab's side panel at `sidepanel.html?tabId=<id>` with `sidePanel.setOptions`. The toolbar action opens the side panel: the worker calls `sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` on load/install/startup, there is no `action.default_popup` or `popup.html`, and build/package preflights reject/carry no popup. Panels rehydrate via `TG_GET_STATE` with the background's memory-only cached terminal state as fallback.
- Keep the extension version (`0.3.1` until the Phase 5 bump) synchronized across `package.json`, `package-lock.json`, `public/manifest.json`, the release zip name, README, and docs when bumping the release. Never change `ENGINE_VERSION`/`ALGORITHM_VERSION` (`1.3.0`) just to match the extension version unless the timing/algorithm contracts change. Keep Instant reachable as main-screen mode `mode-instant` with `instant-hint` and `instant: true`/target WPM 10,000; seed, pins, timeline, and the detailed built-in presets remain engine capabilities only. Settings v2 (`version`, `theme`, `mode`, `timingDraft`) lives in `chrome.storage.local`; draft text remains only in `chrome.storage.session`.
- Treat dated ADR, DEVLOG, and REQUESTS entries as historical records: add dated version notes or superseded-by notes rather than rewriting history, and keep current-state docs (README, docs/README, PLAN, ARCHITECTURE, CONTRACTS, SAFETY, COMPATIBILITY) free of stale version, zip, or timing-bound claims.
- Keep README claims aligned with code and observed verification; phrase auto-resume guarantees as "Nothing resumes automatically" and state the narrow explicit Continue exception accurately.
- Recapture any screenshot in `docs/media/` whose visible UI copy changes, and keep screenshots synthetic with no personal or device data.
- Keep the product local-only: no network, remote code, storage of pasted text/page content, or committed personal/device data, local absolute paths, raw logs, or unsanitized screenshots.
- Update this file, `docs/DEVLOG.md`, affected docs, tests, and sanitized screenshots in the same change whenever behavior or the release changes.
