<div align="center">

# Changelog

[中文](./CHANGELOG.md) | English

</div>

This file records the user-visible changes of every **released** version.

- Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/).
- Installation, supported upstream runtimes, and known limitations are in the [README](./README.en.md).
- Per-release implementation evidence, numbering, and release state live in the [roadmap progress ledger](./docs/roadmap/README.en.md#progress-ledger); GitHub Release bodies are generated from commit history by `scripts/release-notes.mjs` and are the complete raw list beyond this file.

## [0.0.1] - 2026-12-12

### Added

- **First release of DSH External Agent Runtime (`dsh-ear`)**: a runtime framework and publishable plugin package that hosts external agent harnesses such as Codex, Claude Code, Devin, and OpenCode inside DeepSeek Harness (DSH) over ACP.
  - **Runtime Core** (`@dsh-ear/core`): protocol-agnostic session lifecycle, input dispatch, cancel/resume, and tool authority (`@dsh-ear/contracts` public types, `@dsh-ear/testing` test doubles).
  - **Generic ACP Adapter** (`@dsh-ear/adapter-acp`): ACP v1 transport, session/config/permission projection.
  - **DSH Integration Adapter** (`@dsh-ear/adapter-dsh`): external sessions published as native agents, fail-closed `agent/created` veto, an unregistered preset sentinel (second fail-closed layer for the plugin-absent window), the approval bridge (mapped onto the native ApprovalPanel, allow-once/reject-once only), and the `externalAgentRuntime` session projection.
  - **MCP tool bridge** (`@dsh-ear/tool-bridge-mcp`): session-scoped endpoints — loopback Streamable HTTP + stdio proxy, Bearer-authenticated.
  - **Publishable package `dsh-ear`** (`packages/plugin`): the compatibility gate (`externalAgentRuntimeCompat`), the host service row (`ctx.externalAgentRuntime`), the browser client-graph anchor (native-UI reuse: chat nodes, badge/config dialog/approval entry), and the `externalAgentRuntime` Remote namespace.
  - **Engineering & verification**: exact-version allowlist (currently `0.2.2-rc.5`), `unsupported`/`mixed`/`incomplete` verdicts, the upgrade lane, protocol-replay and real-agent validation (Devin / OpenCode / Antigravity fixture-level VERIFIED), the real-host integration lane, Playwright browser E2E, packed-artifact smoke, architecture boundary gates, and coverage floors.
- The repository evolved from a generic scaffold: the publishable package is `dsh-ear`, the repository is `github.com/cherrchen/dsh-ear`, the enforcement variable is `DSH_EAR_COMPAT`, and the record namespace is `plugin:dsh-ear/*`.

### Fixed

- The plugin now starts on a fresh installation without any configured agents.
- The browser agent picker now receives only display metadata. Launch arguments, environment variables and runtime options stay on the host.
- Concurrent restores share one agent. Permanent restore failures release idle waiters, and failed tool publication closes the new endpoint.

[0.0.1]: https://github.com/cherrchen/dsh-ear/releases/tag/v0.0.1
