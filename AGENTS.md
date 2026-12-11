# AGENTS.md

## Purpose

This file defines repository-wide instructions for Coding Agents working on this project.

More specific instructions may later be introduced by nested `AGENTS.md` files inside individual modules.

## Before Making Changes

Before modifying the repository:

1. Read this file.
2. Read `docs/README.md`.
3. Read documentation relevant to the task.
4. Inspect the current repository state instead of assuming documentation is perfectly up to date.
5. Prefer extending existing conventions over introducing parallel structures.
6. Check `.agent/note/` for relevant project knowledge when applicable.

## Documentation

Documentation is part of the implementation.

When a change affects documented behavior, architecture, workflows, interfaces, engineering decisions, or development processes, update the corresponding documentation in the same change.

Do not keep important project knowledge only in chat history, issue comments, or temporary Agent context.

## Documentation Locations

- `docs/roadmap/` — cross-version roadmap, milestones, version numbering, and progress ledger (`docs/roadmap/README.md` is the single source of truth for release *state*)
- `docs/requirements/` — requirements
- `docs/architecture/` — architecture and system design
- `docs/decisions/` — Architecture Decision Records
- `docs/plans/` — active and completed single-task implementation plans (`active/` → `completed/`; never cross-version roadmaps or progress ledgers)
- `docs/development/` — development workflow and engineering practices
- `docs/guide/` — user-facing operational details and semantics omitted from the top-level README
- `docs/reference/` — stable technical reference
- `docs/troubleshooting/` — recurring problems and verified solutions
- `.agent/note/` — durable Agent-oriented project knowledge
- `.agent/templates/` — templates used by Coding Agents
- `.agent/skills/documentation/SKILL.md` — documentation maintenance rules
- `CHANGELOG.md` / `CHANGELOG.en.md` — the user-visible changes of every released version, one section per release. This is the only home for "what changed in version X": the roadmap progress ledger (`docs/roadmap/README.md`) owns release *state*, the CHANGELOG owns release *content*. Each release updates it before the tag is created (see `docs/development/release-workflow.md`).

## Documentation Maintenance

Documentation maintenance rules are defined in:

`.agent/skills/documentation/SKILL.md`

When creating, modifying, moving, or deleting project documentation, follow the Documentation Skill.

## Documentation Validation

Before completing changes that affect documentation, run the repository documentation check.

Use the canonical package script:

`docs:check`

The package manager adopted by this repository is pnpm, so the command is:

```bash
pnpm docs:check
```

A change with failing documentation checks is incomplete.

## Source of Truth

Avoid duplicating the same information across multiple documents.

Each important concept should have one canonical location.

Other documents should link to that source instead of copying its contents.

## Bilingual Documentation

Chinese is the primary documentation language.

For documents that require bilingual maintenance:

- `<name>.md` is the canonical Chinese version.
- `<name>.en.md` is the corresponding English version.

The two files are treated as one logical document: when you update one, check whether the other needs to be synchronized, and vice versa. If the two versions ever conflict, the Chinese version wins — fix the English version. Do not produce low-quality machine translation; the English version should read naturally and accurately express the meaning of the Chinese version.

All README documents and formal documents under `.agent/note/` must follow this convention. Do not create empty `.en.md` files for other document types unless bilingual maintenance is actually needed.

The changelog is maintained as a bilingual pair too (`CHANGELOG.md` / `CHANGELOG.en.md`): it is a user-facing document that ships inside the npm tarball alongside both READMEs, so an English reader must not hit a Chinese-only release history. Every paired bilingual document (`README`s, `.agent/note/` formal notes, and `CHANGELOG`) uses the unified centered title and language-switcher bar convention specified in `.agent/skills/documentation/SKILL.md`. Other types — ADRs, plans, reference, and troubleshooting entries — stay Chinese-only unless a real need appears.

## Current Project State

The project is the out-of-tree DSH plugin scaffold (`@dsh-electron/dsh-plugin-scaffold`): a runnable starting point for future DSH plugins, containing the bundle skeleton, the compatibility contract, the build/test/smoke chain, and the documentation system, without any product behavior of its own.

The repository is in its initialization stage (`v0.0.0`, unreleased). Progress, numbering and release state have exactly one home: the progress ledger in `docs/roadmap/README.md` (with the archived initialization plan in `docs/plans/completed/2026-10-20-dsh-plugin-scaffold.md`). The user-visible changes of each released version have exactly one home as well: `CHANGELOG.md` / `CHANGELOG.en.md`, which every release updates in the same change.

When deriving a real plugin from this scaffold, follow the rename checklist in the README before writing feature code.

Six invariants that must survive future changes:

1. **The client-graph anchor stays.** The web client-module scan reads this package's `dsh.client` only from a loader row mounted at the bare package name — subpath rows are never client rows. `cordis.patch.yml` must keep the `dsh-plugin-scaffold-client` row (`name` = the bare package name, backed by the barrel's no-op `apply`), or `lib/client.js` never reaches the browser and the sidebar contribution silently disappears. See `docs/troubleshooting/client-bundle-not-in-boot-graph.md`.
2. **The compatibility gate is a precondition, not a diagnostic.** The `dsh-plugin-scaffold-compat` row provides `dshPluginScaffoldCompat`, and cordis will not start a row whose injected service is missing — so an unsupported or mixed installation makes the gated rows simply not exist. Keep that injection on any new row that reads host services; a refused gate must degrade to "plugin not installed", never to a dead or half-mounted profile. Version-dependent code belongs only in `src/compat/`, and it must probe *structure* (which export exists? is the return thenable?) rather than compare version strings; packages the plugin never loads at run time (host-mounted services, type-only peers) must not testify from a plugin-private copy — see `HOST_SERVICE_PACKAGES` vs `RUNTIME_OPTIONAL_PACKAGES` in `src/compat/dsh-version.ts`.
3. **`DSH_PLUGIN_SCAFFOLD_COMPAT=warn` has exactly one legitimate caller: the upgrade lane.** `mixed` and `incomplete` verdicts are refused even under `warn`; only a coherent-but-unlisted `unsupported` release is let through, loudly. Never set it in production, in docs aimed at users, or to make a red check go away. A derived plugin renames this variable together with the rest of the scaffold identifiers.
4. **Promoting a release is a human act.** A green upgrade lane is evidence a release *could* be supported — it never edits `SUPPORTED_DSH_RELEASES` or `peerDependencies` on its own. The promotion diff is reviewed like any other change.
5. **peers and the allowlist move together.** `SUPPORTED_DSH_RELEASES`, every `@deepseek-ai/dsh*` entry in `peerDependencies`, the devDependency pin, and the installed tree must agree; `pnpm compat:check` fails when any pair drifts. Never widen one without the other.
6. **Optional peers load on demand, never at import time.** Any optional peer a derived plugin consumes must go through dynamic `import()` (or not be consumed at all); a static value import would turn an optional peer into a hard dependency and make an absent-but-legal installation look broken. "Package missing" and "package failed to evaluate" are different diagnoses and must not be collapsed.

## Build, Test, and Verification

The canonical gate list, in CI order:

```bash
pnpm compat:check   # allowlist / peers / dev pin / installed tree agree
pnpm lint           # oxlint
pnpm typecheck      # tsc -p tsconfig.host.json && tsc -p tsconfig.client.json, noEmit
pnpm build          # declarations + tsdown bundle (host ESM + browser client)
pnpm test           # vitest; asserts the BUILT lib/ artifacts, so build first
pnpm smoke          # smoke:compose — real `dsh plugin add` into a scratch $DSH_HOME
pnpm pack:check     # tarball members, exports targets, patch-referenced modules
pnpm smoke:packed   # the composition smoke against the packed tarball
pnpm docs:check     # documentation structure check
```

`pnpm verify:all` runs the same list minus `compat:check`, deliberately: the upgrade lane must run the full matrix on a candidate the allowlist does not yet contain.

Details live in `docs/development/plugin-development-workflow.md`; when the two disagree, the package scripts are the source of truth (and the doc is stale — fix it in the same change).

## Upstream Coupling Constraints

- Never modify any package in the upstream repository (deepseek-harness). All deliverables are out-of-tree, installed through `dsh plugin add` or composed via the bundle patch.
- Import only through package entry points. Never deep-import `pkg/src/*`: the published tarballs do not ship those files (see `docs/decisions/ADR-0002-upstream-coupling-policy.md`).
- `@deepseek-ai/dsh*` packages are `peerDependencies` at exact allowlisted versions — the host provides the single copy the plugin runs against.
- The DSH development pin is `0.2.1-rc.2`; the allowlist is `src/compat/dsh-version.ts`'s `SUPPORTED_DSH_RELEASES`.
