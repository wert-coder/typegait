# Typegait Documentation

Start with the project [README](../README.md) for the product overview, quick start, and usage. These documents describe the implemented **v0.2.0** extension (engine/algorithm `1.2.0`) as verified locally. The latest verification (2026-12-25) covers the faster-pacing, human-jitter, keyboard-lock, explicit-Continue, and compact warm-neutral UI revision, plus the v0.2.0 version, release, README, and documentation polish. See [DEVLOG.md](DEVLOG.md) for observed results, [REQUESTS.md](REQUESTS.md) for tracked requests and progress, and [COMPATIBILITY.md](COMPATIBILITY.md) for coverage limits.

| Document | What it covers |
| --- | --- |
| [PLAN.md](PLAN.md) | Product and engineering plan: vision, users, scope, feature specification, milestones, acceptance criteria, risks, roadmap, open follow-ups. |
| [SAFETY.md](SAFETY.md) | Safety design and threat model: exact-field lock, capture and lock lifecycle, Pause/Continue, explicit Continue after safety-guard aborts, keyboard-lock mode, guards, abort codes, supervisor, privacy boundaries, known limitations. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Modules, data flow, session state machine, message protocol, timing/jitter/solver and scheduler behavior, keyboard lock, resume sequencing, testing layers, build and package scripts. |
| [COMPATIBILITY.md](COMPATIBILITY.md) | Support matrix for fields, editors, frames, and browsers, keyboard-lock limits, plus what Playwright E2E actually observed versus unit/jsdom/mocked-background coverage and manual checks. |
| [CONTRACTS.md](CONTRACTS.md) | Frozen internal interfaces: core API and engine rules, timing bounds and presets, side panel test ids and messages, content script behavior, background worker, build. |
| [DEVLOG.md](DEVLOG.md) | Chronological engineering log with decisions and verified milestones. |
| [REQUESTS.md](REQUESTS.md) | Persistent checklist for all requested changes, grouped by revision, with step-by-step progress, observed verification results, and design rules to keep in future revisions. |

## Release

- **Current extension version:** `0.2.0` in `package.json`, `package-lock.json`, and `public/manifest.json`; the engine and algorithm versions remain `1.2.0` and are versioned independently.
- **Release artifact:** `npm run package` builds `release/typegait-0.2.0.zip` (69.2 KB, 11 entries including the `icons/` directory) from `dist/`. Generated output under `dist/`, `release/`, and `test-results/` is not committed.
- **Distribution:** private repository only; not published to the Chrome Web Store or any other store.

## Architecture decision records

- [ADR-0001: Product name and scope](ADR/0001-product-name-and-scope.md)
- [ADR-0002: Browser-first TypeScript core](ADR/0002-browser-first-typescript-core.md)
- [ADR-0003: Exact field lock safety default](ADR/0003-exact-field-lock-safety-default.md)
- [ADR-0004: Extension permissions and privacy](ADR/0004-extension-permissions-and-privacy.md)

## Media

Sanitized demo screenshots use a local fixture page and synthetic sample text; no real sites, accounts, or personal or device data:

- [Side panel](media/panel.png) — compact warm-neutral side panel with paste text, pace card (Lightspeed-capable preset list, WPM/Duration, log speed slider, **Block keys while running**), plan card, collapsed Timeline, and transport dock with Start.
- [Live session box](media/live-panel.png) — the side panel during a live paused session: top bar and everything except the small progress box are hidden; the dock shows paused status, locked target, **keys blocked** chip, progress, live speed trim, **Continue**, and Stop.
- [Paused HUD](media/paused-page.png) — warm-neutral in-page HUD over a partially typed message field while paused, with **Continue** and Stop.
- [Completed page](media/completed-page.png) — completed HUD after the exact synthetic message was typed into the field.

## Contributing notes

- Read [CONTRACTS.md](CONTRACTS.md) and [SAFETY.md](SAFETY.md) before changing timing bounds, session phases, messages, or adapter behavior; update [REQUESTS.md](REQUESTS.md) with each requested change and step.
- Keep the extension version synchronized across `package.json`, `package-lock.json`, `public/manifest.json`, the release zip name, and the docs. Bump the minor version for a feature release and the patch version for fixes; engine/algorithm versions (`ENGINE_VERSION`, `ALGORITHM_VERSION`) are separate contracts.
- Keep `src/core` pure and deterministic: no DOM, Chrome APIs, clocks, randomness, or network.
- Run `npm run verify` and `npm run test:e2e` before packaging; record only observed results in [DEVLOG.md](DEVLOG.md), [REQUESTS.md](REQUESTS.md), and [COMPATIBILITY.md](COMPATIBILITY.md).
- Never commit local absolute paths, raw logs or captures, personal or device identifiers, or secrets; screenshots must use synthetic fixture content only.
