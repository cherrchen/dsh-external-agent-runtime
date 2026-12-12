<div align="center">

# dsh-ear

[中文](./README.md) | English

</div>

`dsh-ear` is the **publishable composition-root package** of the DSH External Agent Runtime Framework: it assembles the protocol-agnostic runtime core (`@dsh-ear/core`) into DeepSeek Harness (DSH) and mounts three rows through `cordis.patch.yml` — the compatibility gate, the host service, and the browser client anchor.

## What it is

- **Compatibility gate**: an exact-version allowlist (`SUPPORTED_DSH_RELEASES`, currently `0.2.2-rc.5`). When the installed DSH release is not listed, the gate row refuses to start and every row injecting `externalAgentRuntimeCompat` never mounts — the plugin degrades to "not installed" instead of running on an unverified upstream shape.
- **Host service**: `./service` exposes `ctx.externalAgentRuntime`, the host-side entry the browser half reaches over the Connection channel (`CHANNEL` from `./contract`).
- **Browser client**: `lib/client.js` ships as the closure-factory artifact the Web client-module loader accepts; the bare-package-name loader row is the only way it is discovered.

## Supported DSH releases

| DSH line | Supported releases |
| -------- | ------------------ |
| `0.2.2`  | `0.2.2-rc.5`       |

`peerDependencies` and the allowlist are kept in agreement by `pnpm compat:check`; the upgrade lane probes candidates under `DSH_EAR_COMPAT=warn` (upgrade lane only — `mixed` and `incomplete` verdicts are refused in every mode).

## Repository layout

This package is one member of the `dsh-ear-workspace` pnpm workspace: `packages/contracts` (pure contracts), `packages/core` (runtime core) and `packages/testing` (test doubles) are private TypeScript-source packages inlined into this package's build output; the repository-level gates (lint, format, typecheck, arch:check, coverage, smoke, pack:check, docs:check) are defined in the root `package.json`.
