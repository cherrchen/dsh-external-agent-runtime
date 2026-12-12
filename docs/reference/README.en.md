<div align="center">

# Reference

[中文](./README.md) | English

</div>

## What Belongs Here

Stable reference material, such as:

- Configuration reference;
- API reference;
- Schemas;
- Protocols;
- File formats.

## What Does Not Belong Here

- Proposals or target designs;
- Brainstorming and scratch discussions;
- Development plans;
- Unsettled ideas.

Only established, relatively stable factual reference content belongs here.

## Current State

- [dsh-plugin-bundle.md](./dsh-plugin-bundle.md) — the mechanism of an out-of-tree DSH plugin: manifest declarations, the three patch rows, client-graph discovery, browser artifact shape, the compatibility gate, and build outputs.
- [dsh-upstream-seams.md](./dsh-upstream-seams.md) (Chinese only) — M0 investigation of DSH `0.2.2-rc.5` upstream seams (Agent/Session/Controller/persistence/UI extension points).
- [dsh-integration-api.md](./dsh-integration-api.md) (Chinese only) — the M3 fact memo: exact `0.2.2-rc.5` API facts and feasibility conclusions for the Agent contract, AgentLoop transactions, AgentRegistry, sessions/persistence, the session controller, plugin storage, and cold resume.
- [dsh-client-ui-seams.md](./dsh-client-ui-seams.md) (Chinese only) — the M5 investigation: the `0.2.2-rc.5` web client timeline projection pipeline, plugin-record flow, exact facts on the ConversationNodeDefinition / chat keyed slot / session projection / approval waterfall seams, feasibility classification, and recommended design.
- [agent-compatibility-matrix.md](./agent-compatibility-matrix.md) (Chinese only) — the real-agent compatibility matrix of the external agent runtime (per-capability verification status for ACP probe/create/prompt/cancel/resume/close).
- [public-api.md](./public-api.md) (Chinese only) — the public API reference: package exports, the `ctx.externalAgentRuntime` / `ctx.externalAgentDsh` services, the `externalAgentRuntime` Remote namespace, key contract types, and the full error-code table (hand-maintained; source wins on conflict).
- [upstream-proposals.md](./upstream-proposals.md) (Chinese only) — draft minimal upstream proposals for identified DSH gaps (durable session ownership marker, ignorable event declaration); submission is the maintainer's call.

## Naming Convention

Use lowercase kebab-case, for example:

```text
<topic>.md
```
