<div align="center">

# Architecture Decision Records

[中文](./README.md) | English

</div>

## What Belongs Here

Architecture Decision Records (ADRs), capturing important architecture and engineering decisions:

- Context;
- Decision;
- Alternatives;
- Consequences.

## What Does Not Belong Here

- Discussions or proposals that have not become decisions;
- Day-to-day development plans (goes to `../plans/`).

## Current State

- [ADR-0001-dsh-compat-contract.md](./ADR-0001-dsh-compat-contract.md) — DSH compatibility as a code contract: an exact-version allowlist, the `dsh-plugin-scaffold-compat` startup gate, mixed installations failing loudly, the `src/compat/` adapter layer, and an upgrade lane that never widens the matrix by itself (Accepted).
- [ADR-0002-upstream-coupling-policy.md](./ADR-0002-upstream-coupling-policy.md) — Upstream coupling policy: entry-point imports only, exact version pins, upgrade smoke tests, dynamic imports for optional peers (Accepted).

Do not create empty ADR files in advance; add one only when a real decision is made.

## Naming Convention

```text
ADR-0001-short-title.md
ADR-0002-short-title.md
```

Numbers increment; titles use lowercase kebab-case.
