# Typegait Documentation

Start with the project [README](../README.md) for the product overview, quick start, and usage. These documents describe the implementation at extension version **v0.3.1** (engine/algorithm `1.3.0`) with the unreleased Phase 1–2 changes: the side panel as the toolbar default, persisted settings and draft text, a redesigned main screen (Natural/Fast/Instant modes, speed slider, typos presets), the in-page field picker and `picking` phase, minimal running view, plain-language stopped/completed views, light/dark themes, and a matching themed HUD and picker. See [DEVLOG.md](DEVLOG.md) for observed results, [REQUESTS.md](REQUESTS.md) for tracked requests and progress, and [COMPATIBILITY.md](COMPATIBILITY.md) for coverage limits.

| Document | What it covers |
| --- | --- |
| [PLAN.md](PLAN.md) | Product and engineering plan: vision, users, scope, feature specification, milestones, acceptance criteria, risks, roadmap, open follow-ups. |
| [SAFETY.md](SAFETY.md) | Safety design and threat model: exact-field lock, picker validation, capture and lock lifecycle, Pause/Continue, explicit Continue after safety-guard aborts, keyboard-lock mode, guards, abort codes, per-tab supervision, privacy boundaries, known limitations. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Modules, data flow, side-panel views, picker and theme flow, session state machine, Instant execution, multi-tab session routing, message protocol, timing/jitter/solver and scheduler behavior, keyboard lock, resume sequencing, testing layers, build and package scripts. |
| [COMPATIBILITY.md](COMPATIBILITY.md) | Support matrix for fields, editors, frames, and browsers, keyboard-lock and Instant limits, UI/theme coverage, plus what Playwright E2E actually observed versus unit/jsdom/mocked-background coverage and manual checks. |
| [CONTRACTS.md](CONTRACTS.md) | Frozen internal interfaces: core API and engine rules, timing bounds and presets, side-panel test ids and messages, picker protocol, content script behavior, background worker, build. |
| [DEVLOG.md](DEVLOG.md) | Chronological engineering log with decisions and verified milestones. |
| [REQUESTS.md](REQUESTS.md) | Persistent checklist for all requested changes, grouped by revision, with step-by-step progress, observed verification results, and design rules to keep in future revisions. |

## Release

- **Current extension version:** `0.3.1` in `package.json`, `package-lock.json`, and `public/manifest.json`; the engine and algorithm versions are `1.3.0` and are versioned independently. Phase 1–2 changes are unreleased; the version bump is Phase 5.
- **Release artifact:** `npm run package` builds `release/typegait-0.3.1.zip` from `dist/`. Generated output under `dist/`, `release/`, and `test-results/` is not committed.
- **Distribution:** private repository only; not published to the Chrome Web Store or any other store.

## Architecture decision records

- [ADR-0001: Product name and scope](ADR/0001-product-name-and-scope.md)
- [ADR-0002: Browser-first TypeScript core](ADR/0002-browser-first-typescript-core.md)
- [ADR-0003: Exact field lock safety default](ADR/0003-exact-field-lock-safety-default.md)
- [ADR-0004: Extension permissions and privacy](ADR/0004-extension-permissions-and-privacy.md)

## Media

Sanitized demo screenshots use a local synthetic fixture page and synthetic sample text in both light and dark themes; no real sites, accounts, or personal or device data are shown. Picking, running, aborted, and completed images place the page (left) and side panel (right) side by side; idle images show the side panel alone.

| State | Light | Dark |
| --- | --- | --- |
| Idle | [idle-light.png](media/idle-light.png) | [idle-dark.png](media/idle-dark.png) |
| Picking | [picking-light.png](media/picking-light.png) | [picking-dark.png](media/picking-dark.png) |
| Running | [running-light.png](media/running-light.png) | [running-dark.png](media/running-dark.png) |
| Aborted | [aborted-light.png](media/aborted-light.png) | [aborted-dark.png](media/aborted-dark.png) |
| Completed | [completed-light.png](media/completed-light.png) | [completed-dark.png](media/completed-dark.png) |

## Contributing notes

- Read [CONTRACTS.md](CONTRACTS.md) and [SAFETY.md](SAFETY.md) before changing timing bounds, session phases, messages, picker behavior, or adapter behavior; update [REQUESTS.md](REQUESTS.md) with each requested change and step.
- Keep the extension version synchronized across `package.json`, `package-lock.json`, `public/manifest.json`, the release zip name, and the docs. Engine/algorithm versions (`ENGINE_VERSION`, `ALGORITHM_VERSION`) are separate contracts.
- Keep `src/core` pure and deterministic: no DOM, Chrome APIs, clocks, randomness, or network.
- Keep session persistence per tab and ids-only; never abort on tab/window/visibility changes, but keep tab close/navigation terminal and preserve explicit-Continue semantics. `picking` is an active phase for supervision only; it never locks or edits a field.
- Keep the toolbar action opening the side panel (`sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`); there is no manifest popup and no `popup.html`. Keep the sequence: pick a valid field on the page, then countdown, then lock and type.
- Run `npm run verify` and `npm run test:e2e` before packaging; record only observed results in [DEVLOG.md](DEVLOG.md), [REQUESTS.md](REQUESTS.md), and [COMPATIBILITY.md](COMPATIBILITY.md).
- Never commit local absolute paths, raw logs or captures, personal or device identifiers, or secrets; screenshots must use synthetic fixture content only.
