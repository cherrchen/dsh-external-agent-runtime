<div align="center">

# Agent Note: Documentation System Boundaries & Single Source of Truth

[中文](./doc-system-boundaries.md) | English

</div>

This repository strictly separates release progress, single-task plans, architecture decisions, and user-facing release changes into four orthogonal document types. Before updating or creating documents, future Agents should locate the Single Source of Truth using these boundaries to avoid duplicating the same facts across files.

## Single Source of Truth Ownership

| Document      | Location                                       | Sole Ownership                                                                                                                            | Lifecycle / When to Update                                                                        | Must Not Contain                                                                   |
| ------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Roadmap**   | `docs/roadmap/README.md` (and `.en.md`)        | Cross-version roadmap, milestone states, version numbering rules, and release state (unreleased / released in `vX.Y.Z`)                   | Evolves over time; updated when milestone state changes or before tagging a release               | Step-by-step single-task implementation details; user-facing changelog entries     |
| **Plan**      | `docs/plans/active/` → `docs/plans/completed/` | Implementation design, scope, and verification evidence for a single concrete task (feature / refactor / migration / architecture change) | Created in `active/` before work starts; moved to `completed/` once finished and verified         | Cross-version roadmaps, version numbering rules, or a `## Progress Ledger` section |
| **ADR**       | `docs/decisions/ADR-NNNN-*.md`                 | Long-term architectural/engineering trade-offs, alternatives considered, and consequences                                                 | Created when a decision is made; never rewrite accepted history—mark Superseded and add a new ADR | Day-to-day task plans or unsettled proposals                                       |
| **CHANGELOG** | `CHANGELOG.md` (and `.en.md`)                  | User-visible changes for each **released** version (Added / Changed / Fixed), shipped inside the npm tarball                              | Updated alongside `docs/roadmap/README.md` before tagging each release                            | Internal implementation details, unshipped plans, or dev logs                      |

## Quick Lookup

- **Updating release state or cross-version milestones**: edit `docs/roadmap/README.md` (and `.en.md`).
- **Writing an execution plan for a refactor or feature**: create `docs/plans/active/YYYY-MM-DD-<short-title>.md` and move it to `docs/plans/completed/` when done.
- **Recording why option A was chosen over B**: add an ADR under `docs/decisions/`.
- **Recording user-visible release notes**: update `CHANGELOG.md` and `CHANGELOG.en.md`.
- **Referencing facts owned elsewhere**: link to the canonical source with a relative link instead of copying content.
