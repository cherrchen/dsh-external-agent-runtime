<div align="center">

# Roadmap & Progress Ledger

[中文](./README.md) | English

</div>

This directory is the **Single Source of Truth** for cross-version roadmaps, milestone status, version numbering conventions, and release state.

- Implementation plans for individual tasks (`active/` while in progress → moved to `completed/` once finished) live in [`docs/plans/`](../plans/README.md); cross-version roadmaps or progress ledgers must never be maintained there.
- User-visible changes for each released version live in [`CHANGELOG.md`](../../CHANGELOG.md) (English counterpart: [`CHANGELOG.en.md`](../../CHANGELOG.en.md)).
- Requirements live in [Product definition](../requirements/product-definition.md), bundle mechanics in [DSH plugin bundle reference](../reference/dsh-plugin-bundle.md), and the compatibility contract in [ADR-0001](../decisions/ADR-0001-dsh-compat-contract.md).

## Progress Ledger

| Stage          | Scope                                                                                                                                                                                                                                                                      | Status                                                                                      | Release               | Plan                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------ |
| Initialization | Bundle skeleton (`compat`/`service`/`client-anchor` three rows), compatibility contract, host/client build, tests, composition smoke, pack gate, lefthook, CI/release/upgrade/diag workflows, `docs/` system, bilingual README/CHANGELOG, derived-project rename checklist | Completed (2026-10-20)                                                                      | Unreleased (`v0.0.0`) | [2026-10-20-dsh-plugin-scaffold.md](../plans/completed/2026-10-20-dsh-plugin-scaffold.md)                    |
| Derivation     | Downstream adopters replace placeholder behavior (`src/service.ts`, `src/client/index.ts`) and rename identifiers per README                                                                                                                                               | Out of scope for this repo                                                                  | —                     | —                                                                                                            |
| Runtime        | DSH External Agent Runtime (`dsh-ear`): monorepo restructure, public contracts & ports, Runtime Core (session lifecycle / input dispatch / tool authority), Test Adapter, Generic ACP Adapter, DSH Integration Adapter, contract & security tests; milestones M0–M6        | In progress (M0 done, M1/M2 accepted, M3–M6 implemented & real-verified pending acceptance) | Unreleased (`v0.0.0`) | [2026-12-11-external-agent-runtime-initial.md](../plans/active/2026-12-11-external-agent-runtime-initial.md) |

The first release target is **v0.0.1** (unreleased). See the [review and release plan](../plans/active/2026-12-12-release-review.md).

## Numbering & Milestone Discipline

- **Scaffold repository state**: This repository has transitioned from scaffold to the DSH External Agent Runtime Framework product repository (`v0.0.0`, unreleased); milestones M0–M6 are tracked in the [implementation plan](../plans/active/2026-12-11-external-agent-runtime-initial.md), and release state lives in this table.
- **Resetting in derived projects**: When deriving a real plugin from this scaffold, reset this ledger and numbering convention to match your product roadmap, and create per-task plans in `docs/plans/active/YYYY-MM-DD-*.md` (moving them to `docs/plans/completed/` once done).
- **Release synchronization**: Releases are tag-triggered (`pnpm release <kind> --tag`). Before tagging, update the release state in this table from "Unreleased" to "Released in `vX.Y.Z`" alongside `CHANGELOG.md` / `CHANGELOG.en.md` (see the [release workflow](../development/release-workflow.md)).
