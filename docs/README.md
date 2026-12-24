# Typegait Documentation

Start with the project [README](../README.md) for the product overview, quick start, and usage. These documents describe the implemented v0.1.0 as verified locally on 2026-12-24; see [DEVLOG.md](DEVLOG.md) for observed results and [COMPATIBILITY.md](COMPATIBILITY.md) for coverage limits.

| Document | What it covers |
| --- | --- |
| [PLAN.md](PLAN.md) | Product and engineering plan: vision, users, scope, feature specification, milestones, acceptance criteria, risks, roadmap, open follow-ups. |
| [SAFETY.md](SAFETY.md) | Safety design and threat model: exact-field lock, capture and lock lifecycle, Pause/Continue, guards, abort codes, supervisor, privacy boundaries, known limitations. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Modules, data flow, session state machine, message protocol, timing/scheduler behavior, testing layers, build and package scripts. |
| [COMPATIBILITY.md](COMPATIBILITY.md) | Support matrix for fields, editors, frames, and browsers, plus what Playwright E2E actually observed versus unit/jsdom/mocked-background coverage and manual checks. |
| [CONTRACTS.md](CONTRACTS.md) | Frozen internal interfaces: core API and engine rules, timing bounds and presets, side panel test ids and messages, content script behavior, background worker, build. |
| [DEVLOG.md](DEVLOG.md) | Chronological engineering log with decisions and verified milestones. |

## Architecture decision records

- [ADR-0001: Product name and scope](ADR/0001-product-name-and-scope.md)
- [ADR-0002: Browser-first TypeScript core](ADR/0002-browser-first-typescript-core.md)
- [ADR-0003: Exact field lock safety default](ADR/0003-exact-field-lock-safety-default.md)
- [ADR-0004: Extension permissions and privacy](ADR/0004-extension-permissions-and-privacy.md)

## Media

Sanitized demo screenshots use a local fixture page and synthetic sample text; no real sites, accounts, or personal data:

- [Side panel](media/panel.png) — compact dark Timing Studio with text, slow-to-fast presets, logarithmic speed slider, plan card, and sticky transport dock.
- [Paused HUD](media/paused-page.png) — paused mid-typing with the Continue control over a partially typed message field.
- [Paused panel](media/paused-panel.png) — side panel while paused, showing **Continue**, live speed trim, and progress.
- [Completed page](media/completed-page.png) — finished message typed exactly into the field.

## Contributing notes

- Read [CONTRACTS.md](CONTRACTS.md) and [SAFETY.md](SAFETY.md) before changing timing bounds, session phases, messages, or adapter behavior.
- Keep `src/core` pure and deterministic: no DOM, Chrome APIs, clocks, randomness, or network.
- Run `npm run verify` and `npm run test:e2e` before packaging; record only observed results in [DEVLOG.md](DEVLOG.md) and [COMPATIBILITY.md](COMPATIBILITY.md).
- Never commit local absolute paths, raw logs or captures, personal or device identifiers, or secrets.
