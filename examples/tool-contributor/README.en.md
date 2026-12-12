<div align="center">

# tool-contributor (example plugin)

[中文](./README.md) | English

</div>

A minimal third-party DSH cordis plugin example: it contributes tools to **external agent sessions**. It demonstrates the full lifecycle of `ctx.externalAgentRuntime.tools` (the Tool Contribution API) — register → attach → grant → (harness invokes) → revoke/dispose.

Related docs: [Plugin developer guide](../../docs/guide/plugin-developer.md) · [Tool contribution guide](../../docs/guide/tool-contribution.md) · [public-api](../../docs/reference/public-api.md) §2.3 · [tool authority](../../docs/architecture/tool-authority.md) (Chinese).

## What it does

- `cordis.patch.yml` mounts one row with `inject: [externalAgentRuntime]` — the row does not start when this plugin (`dsh-ear`) is absent or its compat gate refused the host;
- `apply(ctx)` takes `runtime.tools.contributor('example.tools')` and registers two tools: `echo` (echoes its argument) and `host_uptime` (returns the host process uptime);
- provides the `exampleContributor` cordis service: `registrations` (toolIds), `calls` (in-host execution evidence), `attachAndGrant(sessionId)` (one step for inject+authorize), and `contributor` (the full facade for revoke/detach/list);
- the `ctx.effect` cleanup runs `contributor.dispose()` — unloading the plugin revokes every grant/attachment/registration.

## Install and use

Install this directory as a bundle plugin alongside the runtime plugin:

```sh
dsh plugin --profile web add /path/to/examples/tool-contributor
```

**Register ≠ inject ≠ authorize**: `register` alone exposes nothing to any harness. To make a tool usable in a chosen external session, run BOTH steps for that session:

```js
const tools = ctx.get('exampleContributor') // or inject/lookup the service
await tools.attachAndGrant(sessionId, { maxCalls: 10 }) // optional grant constraints
// later: tools.contributor.revoke(grant.grantId) / detach / dispose
```

Which sessions receive tools and when is **the consumer's own policy** — this example decides nothing for any session (real scenarios can be driven by your UI/Remote layer, a session-projection fold, or a fixed list).

## Semantics to verify

- A harness sees the tool only after attach AND the session's next create/re-attach injects `mcpServers` — the `ToolExposure.state` returned by `attach` honestly reports `exposed` / `pending` / `refresh-unverified` / `unavailable`;
- after revoke / detach / `dispose()` / session close, even a harness that cached the old tool definition gets refused (`UNAUTHORIZED`, recorded in `ToolAuditRecord`);
- session tool authority governs contributed tools only — it does not restrict the harness's own tools and is not an OS sandbox.

## Files

- `index.js` — the plugin itself (zero deps, no build step; JSDoc comments are the type reference)
- `cordis.patch.yml` — the bundle patch (single insert row + inject)
- `package.json` — the `dsh.bundle.patch` declaration
