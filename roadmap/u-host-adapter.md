# Appendix U — one HostAdapter for every T3Lab host

Updated 2026-12-11. Status of each card is in [tasks.md](tasks.md) (ids HA01–HA05).

## U.1 Why

The Harness reached Revit and AutoCAD through `HostClient` with each host's facts written into the
Harness (ports, health app name, the `%APPDATA%` folder of the token). SketchUp, Tekla and Archicad
were only reachable through their own MCP bridges, with their facts nowhere in the Harness. Each new
host or a moved port meant a Harness release.

## U.2 Design

| Part | Where | What |
|---|---|---|
| Host descriptor | `bridge/t3lab-host.json` in each of the 5 MCP repositories; installed next to `bridge.py` in `%APPDATA%\<dataDir>` | Transport (`wire` or `mcp`), wire facts (protocol, health app name, host version and document keys, port range, token file), data folder, MCP server name, lane and agent variables, argument names, execute tools. Each repository's CI checks it against its bridge (`tests/test_host_descriptor.py`). |
| Built-in copy | `packages/protocol/src/hostDescriptors.json`, `hostSpec.ts` | The same descriptors, parsed and checked at load (`parseHostDescriptor`); `WIRE_HOSTS` for the four wire hosts; `HOST_ADDINS` is built from them. |
| Installed copy | `apps/core/src/hosts/descriptor.ts` | `loadHostDescriptor(id)` uses the installed file when it is valid and names the same host, data folder and transport; otherwise the built-in copy, with a warning. |
| Wire client | `apps/core/src/hosts/client.ts` | `HostClient` takes a `WireHostSpec`: token folder, health app, version and document keys come from it (no hard-coded `T3LabRevit` / `T3LabCAD`). |
| Adapter | `apps/core/src/hosts/adapter.ts` | `HostAdapter` = descriptor + transport. `WireTransport` (Revit, AutoCAD, SketchUp, Tekla) wraps `HostClient`; `McpTransport` (Archicad) keeps one bridge per lane and agent, started with the host's own `*_LANE` / `*_AGENT` variables. Every call carries lane and agent. |

Archicad stays on MCP: it has no T3Lab wire; its bridge talks to Archicad's own JSON API (ports 19723–19743).

## U.3 Cards

- **HA01** `t3lab-host.json` in the 5 MCP repositories: file, package, installer copy, CI check against the bridge.
- **HA02** Descriptors in `@t3lab/protocol`, installed-descriptor loader, `HostClient` from the descriptor, `HostAdapter` with `WireTransport` and `McpTransport`. Tests: `hostDescriptor.test.ts`, `hostAdapter.test.ts` (fake wire for all four wire hosts, fake MCP client).
- **HA03** `HostToolServer` on `HostAdapter` (one tool server for all hosts; `<id>__status`, instance and document arguments from the descriptor).
- **HA04** One review-before-apply path for wire and MCP hosts (`preview.ts` and `mcpPreview.ts` behind the adapter).
- **HA05** SketchUp, Tekla and Archicad in `app.ts`: started from the installed descriptor, shown in Connections → Design apps.

## U.4 Open questions

- QHA1: should a newer installed descriptor be able to raise the wire protocol range beyond `addins.lock.json`, or only within it? (HA02 keeps the lock.)
