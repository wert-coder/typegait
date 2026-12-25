# Typegait Documentation

Start with the project [README](../README.md) for the product overview, quick start, and usage. These documents describe the implemented **v0.3.1** extension (engine/algorithm `1.3.0`) as verified locally. The latest verification (2026-12-25) covers Revision 4: the compact toolbar popup with live collapse (the primary UI; the side panel remains optional), the exposed Instant preset in the popup options, and the v0.3.1 version, release, and documentation refresh. Revision 5 polished `README.md` into the current professional project overview; Revision 3 delivered the Instant copy-paste-speed mode, per-tab session persistence across tab/window/visibility changes, and the shorter collapsing panel. See [DEVLOG.md](DEVLOG.md) for observed results, [REQUESTS.md](REQUESTS.md) for tracked requests and progress, and [COMPATIBILITY.md](COMPATIBILITY.md) for coverage limits.

| Document | What it covers |
| --- | --- |
| [PLAN.md](PLAN.md) | Product and engineering plan: vision, users, scope, feature specification, milestones, acceptance criteria, risks, roadmap, open follow-ups. |
| [SAFETY.md](SAFETY.md) | Safety design and threat model: exact-field lock, capture and lock lifecycle, Pause/Continue, explicit Continue after safety-guard aborts, keyboard-lock mode, guards, abort codes, per-tab supervision, privacy boundaries, known limitations. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Modules, data flow, session state machine, Instant execution, multi-tab session routing, message protocol, timing/jitter/solver and scheduler behavior, keyboard lock, resume sequencing, testing layers, build and package scripts. |
| [COMPATIBILITY.md](COMPATIBILITY.md) | Support matrix for fields, editors, frames, and browsers, keyboard-lock and Instant limits, plus what Playwright E2E actually observed versus unit/jsdom/mocked-background coverage and manual checks. |
| [CONTRACTS.md](CONTRACTS.md) | Frozen internal interfaces: core API and engine rules, timing bounds and presets (including Instant), popup/side-panel test ids and messages, content script behavior, background worker, build. |
| [DEVLOG.md](DEVLOG.md) | Chronological engineering log with decisions and verified milestones. |
| [REQUESTS.md](REQUESTS.md) | Persistent checklist for all requested changes, grouped by revision, with step-by-step progress, observed verification results, and design rules to keep in future revisions. |

## Release

- **Current extension version:** `0.3.1` in `package.json`, `package-lock.json`, and `public/manifest.json`; the engine and algorithm versions are `1.3.0` and are versioned independently.
- **Release artifact:** `npm run package` builds `release/typegait-0.3.1.zip` (72.4 KB, 12 archive entries, no source maps) from `dist/`. Generated output under `dist/`, `release/`, and `test-results/` is not committed.
- **Distribution:** private repository only; not published to the Chrome Web Store or any other store.

## Architecture decision records

- [ADR-0001: Product name and scope](ADR/0001-product-name-and-scope.md)
- [ADR-0002: Browser-first TypeScript core](ADR/0002-browser-first-typescript-core.md)
- [ADR-0003: Exact field lock safety default](ADR/0003-exact-field-lock-safety-default.md)
- [ADR-0004: Extension permissions and privacy](ADR/0004-extension-permissions-and-privacy.md)

## Media

Sanitized demo screenshots use a local fixture page and synthetic sample text; no real sites, accounts, or personal or device data:

- [Editor](media/panel.png) — compact warm-neutral editor (same content in the toolbar popup and optional side panel): paste text, pace card (preset list including **Instant**, WPM/Duration, speed slider, **Block keys while running**), plan card in the dock, and disclosures for secondary controls.
- [Live session box](media/live-panel.png) — the surface during a live session: top bar, workspace, and plan readout are hidden; only the small progress box remains, with status, locked target, progress, live speed trim, Pause/Continue, and Stop. The toolbar popup shrinks to this box; the side panel hides its editor and keeps the same dock at the top.
- [Paused HUD](media/paused-page.png) — warm-neutral in-page HUD over a partially typed message field while paused, with **Continue** and Stop.
- [Completed page](media/completed-page.png) — completed HUD after the exact synthetic message was typed into the field.

## Contributing notes

- Read [CONTRACTS.md](CONTRACTS.md) and [SAFETY.md](SAFETY.md) before changing timing bounds, session phases, messages, or adapter behavior; update [REQUESTS.md](REQUESTS.md) with each requested change and step.
- Keep the extension version synchronized across `package.json`, `package-lock.json`, `public/manifest.json`, the release zip name, and the docs. Bump the minor version for a feature release and the patch version for fixes; engine/algorithm versions (`ENGINE_VERSION`, `ALGORITHM_VERSION`) are separate contracts.
- Keep `src/core` pure and deterministic: no DOM, Chrome APIs, clocks, randomness, or network.
- Keep session persistence per tab and ids-only; never abort on tab/window/visibility changes, but keep tab close/navigation terminal and preserve explicit-Continue semantics. Keep Instant plans deterministic and guarded; avoid timer pacing in Instant mode.
- Keep the toolbar action on the manifest-declared `popup.html` (`action.default_popup`) and the worker free of `sidePanel.setPanelBehavior`; the side panel stays optional with per-tab `setOptions`. Run `npm run verify` and `npm run test:e2e` before packaging; record only observed results in [DEVLOG.md](DEVLOG.md), [REQUESTS.md](REQUESTS.md), and [COMPATIBILITY.md](COMPATIBILITY.md).
- Never commit local absolute paths, raw logs or captures, personal or device identifiers, or secrets; screenshots must use synthetic fixture content only.
