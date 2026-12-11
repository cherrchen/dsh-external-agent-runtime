<div align="center">

# Changelog

[中文](./CHANGELOG.md) | English

</div>

This file records the user-visible changes of every **released** version.

- Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/).
- Installation, supported upstream runtimes, and known limitations are in the [README](./README.en.md).
- Per-release implementation evidence, numbering, and release state live in the [roadmap progress ledger](./docs/roadmap/README.en.md#progress-ledger); GitHub Release bodies are generated from commit history by `scripts/release-notes.mjs` and are the complete raw list beyond this file.

## [Unreleased]

### Added

- Repository initialization: a generic out-of-tree DSH plugin scaffold. It includes the bundle skeleton (the `dsh-plugin-scaffold-compat` boot gate, the `dsh-plugin-scaffold-service` host service row, and the `dsh-plugin-scaffold-client` bare-package-name client-graph anchor), the host/client split build (tsdown + tsc declarations), the DSH compatibility code contract (exact-version allowlist `0.2.1-rc.2`, mixed/incomplete/unsupported verdicts, the `warn` upgrade lane), the composition smoke and pack gate, the CI / release / upgrade / diag workflows, lefthook local commit hooks, bilingual README / CHANGELOG, and the docs documentation system with a rename checklist for deriving a new plugin.
