# ADR-0001: Product Name and Scope

- **Status:** Accepted
- **Date:** 2026-12-24
- **Version note:** Written for the initial v0.1.0 deliverable; the current extension release is v0.2.0. The scope decisions below remain in effect.
- **Related:** [PLAN.md](../PLAN.md), [ADR-0002](0002-browser-first-typescript-core.md), [CONTRACTS.md](../CONTRACTS.md)

## Context

The project started under the working name **HumanType**. Before implementation began, the name needed to be settled so code, package metadata, message prefixes, storage keys, and documentation would stay consistent.

A naming review found that **Typewright** and several other candidate names are already used by existing typing tools. **Typegait** passed a preliminary collision check; the only related hit was an unrelated ASN.1 symbol, not a typing product. That check is preliminary and is not a legal or trademark clearance.

At the same time, the first deliverable was narrowed. The earlier draft plan centered on a native desktop application built with Tauri/Rust. That work is deferred. The first deliverable is a Chromium Manifest V3 extension; native desktop and browser ports are future options only.

## Decision

1. The product is named **Typegait** everywhere: repository, npm package, extension name, documentation, message prefix (`TG_`), storage key (`typegait.activeSession`), and HUD host id (`#typegait-hud-host`).
2. The deliverable is a **Chromium Manifest V3 extension** for Chrome and Chromium-based Edge (first released as v0.1.0; current release v0.2.0).
3. Native desktop (Tauri/Rust), Firefox, canvas editors, multi-field allowlists, and a Rust/WASM core are deferred. None of them are claimed as implemented.
4. Documentation and code use neutral project identifiers only. The repository uses a neutral repo-local author and no personal or device-identifying information.

## Consequences

- All new artifacts use the Typegait name and `TG_`/`typegait` identifiers. No HumanType or Typewright references remain in shipped artifacts.
- A fuller name and trademark clearance check should be run before any public distribution or store submission. This ADR records a preliminary collision check only and makes no trademark claim.
- The plan, README, and compatibility matrix must present the Chromium extension as the current deliverable and must not imply that a native app, Firefox extension, or Rust/WASM core exists.
- If the name must change later, the rename surface includes the manifest, package metadata, storage key prefix, HUD host id, message prefix, and docs.

## Alternatives considered

- **Keep HumanType.** Rejected. The rename was cheap before implementation, and a unique name reduces confusion with other typing tools.
- **Use Typewright.** Rejected. Already used by typing tools.
- **Other candidate names.** Rejected. Several were already in use by typing tools. Typegait was the candidate that passed the preliminary check.
- **Start with the native app under the new name.** Deferred per [ADR-0002](0002-browser-first-typescript-core.md).
