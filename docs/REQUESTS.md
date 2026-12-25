# Typegait — Requested Changes & Progress

This file is the persistent, tracked checklist of every requested change. Entries are grouped by revision and updated step by step as work lands and is verified. Never include raw logs, local absolute paths, account names, or device data here.

**Current status:** v0.2.0 version, release, README, and documentation polish (Revision 2) is complete and locally verified on 2026-12-25. Revision 1 (sections 1–7) is complete and verified as well. Both revisions ship together as the private, local-only v0.2.0 build; nothing is published to a browser store.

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

## Design rules to keep in future revisions

- Exact one-field lock is mandatory; never add an any-field/unsafe mode or auto-retry/auto-retarget. Explicit Continue after a guard abort is the only recovery path and must always re-verify the same locked field (connected, visible, editable, focused, exact expected value, expected caret) before resuming; never call it automatically. User Stop, external/supervisor aborts, capture errors, completion, navigation, and visibility aborts are not resumable.
- Plan generation must stay pure/deterministic (`src/core` has no DOM, clocks, `Math.random`, or Chrome APIs). Any algorithm/bounds change bumps `ENGINE_VERSION`/`ALGORITHM_VERSION` and updates `tests/core` plus docs.
- Preserve per-keystroke jitter and relative variance at high speeds; do not regress to uniform scaling that flattens delays to the floor. Feasibility (`feasible`, `feasibleMinMs`, `feasibleMaxMs`, `infeasibleReason`) must stay accurate and visible before Start.
- Keep all required `data-testid` contracts from `docs/CONTRACTS.md` reachable (even inside disclosures), the paused label **Continue** on panel/HUD, and `data-phase` on `status-pill`. Live phases collapse the panel to the dock only; terminal phases restore it.
- Keyboard lock only cancels trusted physical keydowns in page capture listeners during running phases; keep extension command combos, modifier keys, HUD controls, and the lock-off abort-on-typing path working. Document that browser/OS shortcuts are outside page reach.
- Keep the extension version (`0.2.0`) synchronized across `package.json`, `package-lock.json`, `public/manifest.json`, the release zip name, README, and docs when bumping the release. Never change `ENGINE_VERSION`/`ALGORITHM_VERSION` just to match the extension version unless the timing/algorithm contracts change.
- Treat dated ADR, DEVLOG, and REQUESTS entries as historical records: add dated version notes or superseded-by notes rather than rewriting history, and keep current-state docs (README, docs/README, PLAN, ARCHITECTURE, CONTRACTS, SAFETY, COMPATIBILITY) free of stale version, zip, or timing-bound claims.
- Keep README claims aligned with code and observed verification; phrase auto-resume guarantees as "Nothing resumes automatically" and state the narrow explicit Continue exception accurately.
- Recapture any screenshot in `docs/media/` whose visible UI copy changes, and keep screenshots synthetic with no personal or device data.
- Keep the product local-only: no network, remote code, storage of pasted text/page content, or committed personal/device data, local absolute paths, raw logs, or unsanitized screenshots.
- Update this file, `docs/DEVLOG.md`, affected docs, tests, and sanitized screenshots in the same change whenever behavior or the release changes.
