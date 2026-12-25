# ADR-0002: Browser-First Extension with a Pure TypeScript Core

- **Status:** Accepted
- **Date:** 2026-12-24
- **Version note:** Written for the initial v0.1.0 deliverable; the current extension release is v0.3.0 (engine 1.3.0). The browser-first decisions below remain in effect.
- **Related:** [PLAN.md](../PLAN.md), [ARCHITECTURE.md](../ARCHITECTURE.md), [CONTRACTS.md](../CONTRACTS.md), [ADR-0001](0001-product-name-and-scope.md)

## Context

The earlier draft plan targeted a native desktop app built with Tauri and Rust, with a Rust core. Two facts changed the plan:

1. **Tooling.** The development environment has no Rust toolchain. Starting with Rust or Tauri would add setup and cross-language build work before any product vertical slice exists.
2. **Fastest useful slice.** The product's core experience is pasting text, tuning timing, clicking a field, and watching realistic typing land in that browser field. A Chromium extension delivers that loop directly with DOM access, a side panel UI, and a permission model that can be tested in one stack.

The deterministic planning engine, however, should not be coupled to browser quirks. It needs to be reusable, easy to test, and portable if a native app or Rust/WASM core is built later.

## Decision

1. Build the **Chromium Manifest V3 extension first** (initial release v0.1.0; current release v0.3.0, engine 1.3.0).
2. Implement the core as **pure deterministic TypeScript** in `src/core` with the frozen API in [CONTRACTS.md](../CONTRACTS.md). The core uses no `Date`, `Math.random`, timers, DOM, Chrome APIs, or network.
3. Keep planning and execution separate:
   - the side panel generates a `Plan` through the core;
   - the content script executes and verifies the plan;
   - the plan, not the text, is the message passed on `TG_ARM`.
4. Defer the native Tauri/Rust app and a Rust/WASM core. Neither is claimed as done.
5. Plan a **parity test-vector** approach for any future port: deterministic request fixtures (`text`, `timing`, `seed`, `disabledEventIds`, `pins`) with expected ops, replay, stats, warnings, and error behavior, stamped with `ENGINE_VERSION` and `ALGORITHM_VERSION`.

## Rationale

- No Rust toolchain is available, so a Rust/WASM build would block the first vertical slice and add a second toolchain to every contributor's setup.
- One TypeScript codebase covers the engine, side panel, content script, background worker, and tests. The same core is imported by the side panel and exercised directly under Vitest with fake data.
- A pure core gives determinism and testability regardless of browser timer jitter or DOM behavior. Browser-specific behavior stays in the content script.
- The extension's permission model, side panel, programmatic injection, and supervisor can be evaluated with real Chromium E2E tests without packaging or signing a desktop binary.
- Parity vectors keep the door open: a future Rust/WASM or native core can be compared byte-for-byte against the TypeScript reference before any switch.

## Consequences

### Positive

- Fast path to a testable vertical slice in a single language and toolchain.
- Deterministic planning is easy to prove with unit and property tests, including replay exactness and solver feasibility.
- No native packaging, signing, or cross-platform installers are needed for the browser extension.
- The frozen core contract and version constants make later porting deliberate rather than accidental.

### Negative and accepted

- Typegait cannot type outside the browser (no native apps, no browser chrome).
- It inherits browser-extension constraints: MV3 service worker suspension, host-permission warnings, restricted pages, DOM timing jitter, and sites that reject programmatic edits.
- The safety supervisor and DOM adapters are inherently browser-specific and will not transfer as-is to a native app.
- A future Rust/WASM port cannot rely on "close enough" porting: it must produce identical plans for the parity vectors, or the porting work is incomplete.
- The TypeScript core is the reference implementation until a port passes parity; changes to algorithms must bump/communicate `ALGORITHM_VERSION` as appropriate.

## Alternatives considered

- **Rust/WASM core now.** Rejected for the initial browser release. No Rust toolchain in the environment, added build complexity, and it would delay the browser slice without improving user-visible behavior.
- **Tauri native desktop app first.** Deferred. No toolchain available, slower iteration, and a much harder cross-application safety problem. Browser fields provide a concrete DOM target for exact-field locking.
- **Node.js or Python backend for planning.** Rejected. Introduces network or local server dependence, conflicts with the local-only privacy model, and adds installation burden.
- **Put planning inside the content script.** Rejected. Keeps the engine coupled to page context, complicates reuse and testing, and would recompute plans in a less trusted environment. The side panel plans; the content script executes.

## Future direction

- Freeze a parity-vector corpus once the engine stabilizes. Store vectors as deterministic JSON and run them in the TypeScript test suite.
- Any Rust/WASM or native implementation must pass the same vectors for ops, replay, stats, warnings, feasibility, and error cases before it is treated as equivalent.
- A future browser port (for example Firefox) can reuse the TypeScript core unchanged; only the extension shell and DOM adapters need porting.
