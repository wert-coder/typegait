# Typegait — Requested Changes & Progress

This file is the persistent, tracked checklist of every requested change for the
2026-12-25 revision. Status is updated step by step as work lands and is verified.
Never include raw logs, local absolute paths, account names, or device data here.

**Revision status: complete and locally verified (2026-12-25).** All requested
changes in sections 1–7 are implemented, documented, and checked by the commands
recorded under [Observed verification](#observed-verification). Nothing in this
revision is committed to a browser store; the extension remains private and local.

## Requested changes

### 1. Much faster typing mode
- [x] Raise the validated WPM ceiling well above 2,000 WPM (10,000 WPM ceiling).
- [x] Add a built-in ultra-fast preset above Warp (Lightspeed, 6,000 WPM).
- [x] Keep exact active-WPM targeting, feasibility reporting, pins, and replay validation at every speed.
- [x] Update slider/input limits, preset ordering, docs, and tests.
  - `ENGINE_VERSION = ALGORITHM_VERSION = '1.2.0'`; `WPM_MIN = 10`, `WPM_MAX = 10_000`.
  - `lightspeed` preset (`Lightspeed`, 6,000 WPM, pause scale 0.25, rhythm variation 0.38) declared above `distracted`; profiles are listed slowest→fastest with `Lightspeed · 6,000 WPM` last before `Custom`.
  - Active delay minimum 1 ms and backspace interval 2 ms keep minute-scale plans feasible; the solver water-fills active budgets so pinned delays and caps are exact.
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
  - `public/manifest.json` and `package.json` descriptions now say up to 10,000 WPM.
  - `docs/media/` recaptured with the warm-neutral panel/HUD: `panel.png` (380×860 idle panel), `live-panel.png` (380×190 minimal paused live box), `paused-page.png` (720×520 paused HUD), `completed-page.png` (720×520 completed HUD). Removed obsolete `paused-panel.png`. All screenshots use a synthetic fixture page and invented sample text; reviewed for personal/device data.

## Step-by-step progress log

- [x] **Step 1 — Created this persistent requests/progress file.** Tracked as the revision checklist and kept current with every later step.
- [x] **Step 2 — Core engine: faster ceiling/preset, human jitter, variance-preserving solver.** `ENGINE_VERSION`/`ALGORITHM_VERSION` bumped to `1.2.0`; `WPM_MAX = 10_000`; `lightspeed` preset (6,000 WPM); log-normal jitter + hesitations in `sampling.ts`; water-filling `allocate()` solver in `solver.ts`; `lockKeyboard` config validation/cloning. Verified by `npm run typecheck` and core Vitest suites.
- [x] **Step 3 — Keyboard lock and content script safety.** Added keyboard-lock interception in `controller.ts` (`isExtensionCommandCombo`, `isModifierKey`, `onKeyDown` capture), HUD `data-keyboard-lock`/lock detail copy, and preserved abort-on-typing for lock-off mode. Added content tests.
- [x] **Step 4 — Resumable guard aborts, `TG_RESUME`, panel/HUD Continue.** Added `ResumeSnapshot`, `resumeSession()`, `TG_RESUME` message handling, `resumable`/`keyboardLocked`/`stateSeq` on `SessionState`, defensive parsing in `chrome.ts`, post-terminal state sequencing in `sessionGuard.ts`, `useSession` resume/resumeBusy, `resume-button` in the panel dock and `hud-resume` in the HUD. Unit/jsdom tests cover resume success, refusals, sequencing, and parsing.
- [x] **Step 5 — Compact warm-neutral UI + live minimal mode + HUD progress box.** Rewrote `styles.css` palette/layout, slim topbar, compact cards, disclosures for seed/tuning/advanced/timeline, lock toggle, live `data-live` collapse, progress bar visibility, and HUD styles/copy/resume button in `hud.ts`. Verified by typecheck/unit tests and Playwright.
- [x] **Step 6 — Unit, jsdom, and Playwright coverage.** Added/updated tests across core, content, side panel, and E2E: `tests/content/controller.resume.test.ts`, `tests/sidepanel/{chrome,sessionGuard,timingDraft}.test.ts`, `tests/e2e/controls.spec.ts`; updated existing fixtures/helpers/tests. Latest full runs observed below.
- [x] **Step 7 — Docs, screenshots, verification, packaging, and commit.** Updated metadata, all docs, and E2E coverage; recaptured sanitized screenshots; ran `npm run verify`, `npm run test:e2e`, `npm run package`; scanned staged tree for private/stale data; committed and pushed to the private remote. Observed results are recorded below and in `docs/DEVLOG.md`.

## Observed verification

Last run on 2026-12-25 before final commit:

- `npx tsc --noEmit` — exit 0.
- `npm run verify` — exit 0: strict typecheck clean, **351 Vitest tests passed in 16 files**, build succeeded (`dist/background.js` 8.7 KB, `dist/content.js` 76.9 KB, `dist/sidepanel.js` 184.7 KB, `dist/sidepanel.css` 26.6 KB, `dist/manifest.json` 1.3 KB, icons, `dist/sidepanel.html`).
  - Test distribution: core 117 (plan 51, text 50, replay 13, purity 3); content 192 (controller.safety 60, controller.session 39, controller.resume 10, adapters 52, hud 12, scheduler 14, bootstrap 5); side panel 19 (sessionGuard 8, sessionText 5, chrome 3, timingDraft 3); background 23.
- `npm run test:e2e` — exit 0: **23 Playwright tests passed** in Chromium against the built unpacked extension, across 5 spec files: `smoke.spec.ts` (1), `typing.spec.ts` (8), `capture-and-live.spec.ts` (6), `safety.spec.ts` (2), `controls.spec.ts` (6). Run time observed: about 2.8 minutes with one worker.
- `npm run package` — exit 0: produced `release/typegait-0.1.0.zip` (69.2 KB, 11 files at archive root in the listing including the `icons/` directory entry, no source maps).
- Privacy/stale-doc scans — run on the staged tree before commit (see `docs/DEVLOG.md` entry for the sanitized result); screenshots reviewed as synthetic fixture content only.

## Design rules to keep in future revisions

- Exact one-field lock is mandatory; never add an any-field/unsafe mode or auto-retry/auto-retarget. Explicit Continue after a guard abort is the only recovery path and must always re-verify the same locked field (connected, visible, editable, focused, exact expected value, expected caret) before resuming; never call it automatically. User Stop, external/supervisor aborts, capture errors, completion, navigation, and visibility aborts are not resumable.
- Plan generation must stay pure/deterministic (`src/core` has no DOM, clocks, `Math.random`, or Chrome APIs). Any algorithm/bounds change bumps `ENGINE_VERSION`/`ALGORITHM_VERSION` and updates `tests/core` plus docs.
- Preserve per-keystroke jitter and relative variance at high speeds; do not regress to uniform scaling that flattens delays to the floor. Feasibility (`feasible`, `feasibleMinMs`, `feasibleMaxMs`, `infeasibleReason`) must stay accurate and visible before Start.
- Keep all required `data-testid` contracts from `docs/CONTRACTS.md` reachable (even inside disclosures), the paused label **Continue** on panel/HUD, and `data-phase` on `status-pill`. Live phases collapse the panel to the dock only; terminal phases restore it.
- Keyboard lock only cancels trusted physical keydowns in page capture listeners during running phases; keep extension command combos, modifier keys, HUD controls, and the lock-off abort-on-typing path working. Document that browser/OS shortcuts are outside page reach.
- Keep the product local-only: no network, remote code, storage of pasted text/page content, or committed personal/device data, local absolute paths, raw logs, or unsanitized screenshots.
- Update this file, `docs/DEVLOG.md`, affected docs, tests, and the sanitized screenshots in the same change whenever behavior changes.
