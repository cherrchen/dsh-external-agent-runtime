<div align="center">

# Architecture

[中文](./README.md) | English

</div>

## What Belongs Here

- Current Architecture;
- Target Architecture;
- Subsystem design;
- Component boundaries;
- Data flow;
- Interfaces.

## What Does Not Belong Here

- Requirements (goes to `../requirements/`);
- Decision records (goes to `../decisions/`);
- Implementation plans (goes to `../plans/`).

## Important Rule

Do not present Proposals or Target Architecture as facts about the currently implemented system.

Documents describing future designs must clearly state their status.

## Current State

- [Architecture overview](./overview.md): positioning, hexagonal structure, key runtime flows and implementation status;
- [Port and Adapter contracts](./port-contracts.md): responsibilities and shared constraints of each port;
- [Session lifecycle and Runtime Binding](./session-lifecycle.md): creation, input, resume, detach and close;
- [Tool contribution and authorization model](./tool-authority.md): contribution, injection, grants and revocation;
- [Event projection](./event-projection.md): the projection boundary from RuntimeEvent to host events;
- [ACP Adapter](./acp-adapter.md): mapping, negotiation and projection facts of the Generic ACP Adapter.
- [DSH Integration](./dsh-integration.md) (Chinese only): adapter-dsh creation/resume transactions, turn driving, plugin records, the fail-closed veto, and real-host verification.

## Naming Convention

Use lowercase kebab-case, for example:

```text
<subsystem-or-topic>.md
```
