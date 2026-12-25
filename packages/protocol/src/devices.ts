/**
 * Remote clients (docs/architecture.md 9.7): paired phones and browsers. No account, no
 * password: a one-time pairing code is exchanged for a device token, and the Core keeps only
 * the token's SHA-256 hash in the data folder.
 */
import type { Method } from "./api.js";

export const DEVICE_SCOPES = ["read", "approve", "send"] as const;
export type DeviceScope = (typeof DEVICE_SCOPES)[number];

/** The user's decision (2026-11-27): a new device may read, approve and send. */
export const DEFAULT_DEVICE_SCOPES: readonly DeviceScope[] = ["read", "approve", "send"];

export const DEVICE_SCOPE_LABEL: Record<DeviceScope, string> = {
  read: "Read chats",
  approve: "Approve",
  send: "Send and stop",
};

export const DEVICE_SCOPE_HINT: Record<DeviceScope, string> = {
  read: "See conversations, their events, waiting approvals and change sets",
  approve: "Answer permission requests, handoffs, agents' questions and cloud fallback cards; accept memory proposals; apply file and Revit change sets and batch writes",
  send: "Write prompts, pick the agent and model, run pipelines, parallel runs, group chats and batches, hand off a chat, stop a run",
};

/**
 * What a device token may call, per scope: an allow-list checked on every call, like CLI_METHODS.
 * The owner's decision (2026-11-27, "a paired phone may run everything"): devices start pipelines,
 * parallel runs, handoffs and batches, pick models, apply Revit change sets and batch writes, and
 * accept memory proposals. The server adds per-call checks on top (apps/core/src/api/server.ts):
 * memory changes only on proposals, a batch only from a saved or recent configuration, copies of a
 * batch only into its default folder, `@` mentions only in the chat's project folder, PDF uploads never.
 *
 * Never for a device (anything not listed is refused): settings, provider keys and accounts
 * (add, remove, test servers, the queue), tool servers and the MCP catalogue, run guards, Improve,
 * pairing and device management, the updater and the add-in install, memory create / edit / delete
 * outside proposals, pipeline save / delete, the Hub settings, and knowledge base management.
 */
export const DEVICE_SCOPE_METHODS: Record<DeviceScope, readonly Method[]> = {
  // features.get: which functions are on (FT02); a phone reads the switches and never changes one.
  read: ["device.self", "features.get", "project.list", "conversation.list", "conversation.events", "events.subscribe", "events.unsubscribe", "approvals.subscribe", "changeset.list", "changeset.content",
    // Which other open change sets of the project change the same element or file (T26): read only.
    "changeset.overlaps",
    // Clash results and issues, and ACC folders: read-only listing and viewing (v1 APS / clash import).
    "clash.sets", "clash.list", "issues.list", "aps.status", "aps.browse", "aps.search",
    // A project's checks after Apply and issue report export (v1 risk classes, checks, reports): read only.
    "checks.get", "report.export",
    // Tables on scanned pages: read the drafts and reviewed tables, export one as CSV or the accepted ones as XLSX.
    "tables.scan.list", "tables.scan.export", "tables.scan.exportAccepted",
    // Who is doing what.
    "ops.status",
    // Discipline profiles (ARC, CnS, MEP, Prefab): read only.
    "disciplines.list",
    // Artifacts of a chat (roadmap/e-artifacts.md 5.8): list them and read one, as the chat's events are read.
    // A markdown one as PDF is the same text in another form (A17).
    "artifact.list", "artifact.get", "artifact.exportPdf",
    // Durable questions of scheduled checks ("Needs you"): read only.
    "questions.list", "questions.get",
    // Agent teams (roadmap/n-agent-teams-plan.md NP.1.1): the status of team chats (and the `team` push), planner sessions.
    "teamChat.status", "planner.get", "planner.list",
    // The project assistant on the phone (roadmap/ab-bim-assistant.md BA17, BA20): Today and push (counts only).
    "assistant.phone.today", "assistant.push.key", "assistant.push.subscribe", "assistant.push.unsubscribe",
  ],
  approve: [
    "device.self", "permission.respond", "question.respond",
    // Durable questions of scheduled checks (J06): a phone with approve lists them and answers with a
    // choice (question.respond). Its follow-up runs in the chat's own mode; the answer records the device.
    "questions.list", "questions.get",
    // The fallback consent card (4.5, "Send this chat to <cloud host>?"): the owner's decision of 2026-11-27.
    // A phone may answer it, "Always for this project" included; every answer is in the device audit.
    "consent.respond", "consent.pending",
    "changeset.apply", "changeset.discard", "changeset.exclude", "changeset.undo", "changeset.select", "changeset.repreview",
    // Memory proposals of agents: accept (with or without edits) and reject. Checked per call: proposals only.
    "memory.update", "memory.delete",
    // Batch writes in review: leave a file out, apply, discard. Listing them is needed to review them.
    "batch.list", "batch.get", "batch.subscribe", "batch.exclude", "batch.apply", "batch.discard",
    // Scanned tables in review: accept or reject (checked per call: no cell edits from a phone).
    "tables.scan.list", "tables.scan.review",
    // Accept, finish, dismiss or snooze an assistant card (BA17).
    "assistant.phone.act",
  ],
  send: [
    "device.self", "conversation.create", "chat.send", "run.cancel",
    // Skills (`$`): list and send, never edit (skills.save / skills.delete are user only).
    "skills.list",
    // The agent, provider account and model of a chat: read-only lists, never keys or server addresses.
    "agents.list", "providers.list", "provider.models",
    // Hub: saved pipelines (run, not edit), parallel + judge, group chat, handoff.
    "pipeline.list", "pipeline.run", "parallel.run", "group.run", "group.say", "chat.handoff",
    // Several agents in one message (CX10): keep a compared answer, or ask a judge agent.
    "multi.pick", "multi.judge",
    // Batch runs: start from a saved or recent configuration, follow, stop, read the report.
    "batch.list", "batch.get", "batch.subscribe", "batch.start", "batch.cancel",
    // `/` commands and `@` mentions in the chat's project folder.
    "composer.suggest", "composer.resolve",
    // Citations: the search, the cited passages and the cited sheet.
    "knowledge.search", "knowledge.chunks", "drawings.open",
    // The chat message queue.
    "chatQueue.list", "chatQueue.add", "chatQueue.remove", "chatQueue.move", "chatQueue.resume",
    // Agent teams (NP.1.1, D9): list teams (members trimmed), start a team chat, change its lead; start a plan,
    // accept an unchanged plan (checked per call: only the team the proposal names) and pause, resume or stop it.
    "agentTeams.list", "teamChat.attach", "teamChat.setLead", "planner.start", "planner.accept", "planner.control",
    // Quick add and the share target of the phone (BA18).
    "assistant.phone.add",
  ],
};

/** Methods no device may call whatever its scopes: the never-list of 9.7, checked by the tests. */
export const DEVICE_NEVER_METHODS: readonly Method[] = [
  "conversation.search",
  "core.info", "policy.get", "features.set", "team.roles", "team.setPerson", "network.get", "network.set", "network.test", "provider.addServer", "provider.removeServer", "provider.setKey", "provider.removeKey", "provider.testServer", "provider.findLocalServers", "provider.health", "queue.list", "queue.set",
  "tools.list", "tools.servers", "tools.call", "mcpCatalog.list", "mcpCatalog.connect", "mcpCatalog.disconnect",
  "guards.get", "guards.set", "context.settings", "context.setSettings", "ui.settings", "ui.setSettings", "draft.get", "draft.save", "inbox.list", "inbox.seen", "routing.get", "routing.evaluate", "routing.eval", "routing.cancel", "routing.apply", "extensions.list", "extensions.parse", "extensions.test", "extensions.save", "extensions.remove", "extensions.restart", "extensions.setEnabled", "extensions.signIn", "extensions.signOut", "userTools.list", "userTools.save", "userTools.remove", "userTools.setEnabled", "userTools.setSecret", "userTools.test", "prices.get", "prices.set", "knowledge.importRevit", "changeset.settings", "changeset.setSettings",
  "improve.apply", "improve.setProfile", "improve.optimize", "improve.harness", "improve.harnessEstimate", "improve.measureHarness", "improve.runEvals", "improve.undo",
  // The web shell's keychain and "update now": the person at the desktop only.
  "keychain.set", "keychain.delete", "keychain.has", "shell.updateNow",
  "devices.list", "devices.audit", "devices.pairStart", "devices.pairCancel", "devices.update", "devices.revoke",
  "remote.status", "remote.setLan", "remote.tailscaleServe", "remote.tailscaleStop",
  "hostAddins.status", "hostAddins.install", "hostAddins.check", "hostAddins.uninstall", "hostAddins.latest",
  // Publishing agents over A2A: the switch, the agents, caller keys and the audit are at the PC only.
  "a2aPublish.status", "a2aPublish.setEnabled", "a2aPublish.saveAgent", "a2aPublish.removeAgent", "a2aPublish.createKey", "a2aPublish.revokeKey", "a2aPublish.audit",
  // The web connector: the switch, the address, Allow and Revoke are at the PC only (UI token).
  "webConnector.status", "webConnector.setEnabled", "webConnector.setAddress", "webConnector.funnel", "webConnector.test", "webConnector.acceptNew", "webConnector.pending", "webConnector.allow", "webConnector.deny", "webConnector.setTools", "webConnector.setGrantMode", "webConnector.revoke", "webConnector.revokeAll", "webConnector.audit", "webConnector.setIpFilter", "webConnector.refreshIpFilter", "webConnector.clients", "webConnector.createClient", "webConnector.deleteClient",
  // Run limits and MCP server health: at the PC only.
  "ops.limits", "ops.setLimits", "ops.cancelAll", "mcp.health", "mcp.restart",
  // The project assistant's cards quote colleagues' and clients' words: at the PC only until a phone Today tab is designed (AB.2.10).
  "assistant.cards", "assistant.card", "assistant.setState", "assistant.correct", "assistant.order", "assistant.scan", "assistant.edit", "assistant.note",
  "assistant.outlook.folders", "assistant.outlook.channels", "assistant.outlook.chats", "assistant.outlook.taskLists", "assistant.outlook.get", "assistant.outlook.set",
  "assistant.zones.get", "assistant.zones.propose", "assistant.zones.save", "assistant.zoneMap",
  "assistant.settings.get", "assistant.settings.set", "assistant.sources", "assistant.sources.forget", "assistant.inbox",
  "assistant.snooze", "assistant.assign", "assistant.people", "assistant.add", "assistant.import", "assistant.transcript", "assistant.calendar", "assistant.taskSources.get", "assistant.taskSources.set", "assistant.taskSources.read", "assistant.ask", "assistant.context", "assistant.contextEdit", "assistant.whoToAsk", "assistant.answer", "assistant.specs", "assistant.attach", "assistant.replyDraft", "assistant.makeIssue", "assistant.makeTask", "assistant.team", "assistant.nudge", "assistant.ack", "assistant.assignPreview", "assistant.assignCreate", "assistant.week", "assistant.week.set", "assistant.brief.get", "assistant.brief.set", "assistant.digest",
  // Microsoft 365 sign-in, phone pairing with it, and Allow for a waiting phone: the person at the PC only (BA12, BA45).
  "microsoft.status", "microsoft.setClient", "microsoft.signIn", "microsoft.cancelSignIn", "microsoft.signOut", "microsoft.setPhonePairing",
  "devices.microsoftPairPending", "devices.microsoftPairRespond",
  // Teams posts (notify.teams.*): the webhook URL, previews and posts are at the PC only; a phone may not post.
  "notify.teams.status", "notify.teams.set", "notify.teams.options", "notify.teams.preview", "notify.teams.test", "notify.teams.post",
  "notify.teams.inbound", "notify.teams.setOutgoing",
  "memory.create", "memory.list", "pipeline.save", "pipeline.delete", "hub.settings", "hub.setSettings",
  "agents.setEnabled", "agents.check", "agents.warm", "agents.setDelegatable", "agents.setRuntime", "provider.rename", "ramguard.get", "ramguard.set", "ramguard.report", "desktop.get", "desktop.set", "desktop.stop",
  "localModel.state", "localModel.setSettings", "localModel.refreshManifest", "localModel.installPack", "localModel.pausePack", "localModel.removePack", "localModel.importPacks", "localModel.warm", "localModel.ollamaPull", "localModel.ollamaPullStop", "localModel.ollamaContext", "modelSlots.get", "modelSlots.set", "training.export", "agents.install", "agents.installStatus", "agents.installCancel", "agents.installTools", "agents.openSignIn", "agents.openTerminal", "cli.pathStatus", "cli.addToPath", "project.create", "project.update", "project.discover", "project.openers", "project.openIn", "project.scripts", "project.saveScript", "project.removeScript", "project.runScript", "projectFile.get", "projectFile.write",
  "knowledge.create", "knowledge.addSources", "knowledge.reindex", "knowledge.removeDocument", "knowledge.delete", "knowledge.setEmbedding",
  "knowledge.embed", "knowledge.setSettings", "knowledge.addUrl", "knowledge.refreshUrl", "knowledge.installLocalModel", "knowledge.embeddingModels",
  "knowledge.files", "drawings.list", "drawings.ocr", "ocr.install", "batch.scan", "batch.csv",
  // APS sign-in, downloads and the viewer token, clash import and issue making: at the PC only.
  "aps.setClient", "aps.signIn", "aps.cancelSignIn", "aps.signOut", "aps.downloadInfo", "aps.download", "aps.viewerToken", "models.list",
  // Scanned tables: the reader model and its consent, stage 1 again and stage 2 runs are at the PC only.
  "tables.scan.detect", "tables.scan.settings", "tables.scan.setSettings", "tables.scan.readers", "tables.scan.plan", "tables.scan.verify",
  // The page reader model (vision OCR of pages and title blocks), its consent and runs: at the PC only.
  "drawings.vision.settings", "drawings.vision.setSettings", "drawings.vision.plan", "drawings.vision.read",
  "clash.import", "clash.files", "clash.delete", "clash.makeIssues", "clash.showInRevit",
  // Editing and deleting issues (issues as tasks): at the PC only; a phone may list them.
  "issues.update", "issues.remove", "issues.importBcf",
  // Permission rules and modes, project checks and "apply to a copy" (v1): at the PC only.
  "permissions.get", "permissions.addRule", "permissions.updateRule", "permissions.deleteRule", "permissions.setMode", "permissions.setWeakModels", "permissions.explain", "checks.set", "changeset.applyToCopy",
  // MCP package installs and skill edits: at the PC only (a phone may list and send skills).
  "mcpCatalog.install", "mcpCatalog.uninstall", "mcpCatalog.sources", "mcpCatalog.reload", "skills.save", "skills.delete",
  // Skill versions, roll back and refining a skill after a correction (LM24): at the PC only.
  "skills.versions", "skills.rollback", "skills.refineCandidate", "skills.refine",
  // Agent presets (Builder → Agents): made, changed and tested at the PC only. A phone may still chat with a preset (agents.list, chat.send).
  "agentPresets.list", "agentPresets.save", "agentPresets.remove", "agentPresets.test",
  // Discipline profiles: edited, reset and turned into agents at the PC only (a phone may list them).
  "disciplines.save", "disciplines.remove", "disciplines.reset", "disciplines.makeAgents",
  // Scheduled checks (J.3.11, J06): made, changed, run and read, and their questions muted or dismissed, at the PC only.
  // A phone lists and reads their questions (read, approve) and answers with a choice (approve).
  "schedules.list", "schedules.get", "schedules.set", "schedules.delete", "schedules.runNow", "schedules.runs", "questions.mute", "questions.dismiss",
  // Auto model settings, stats and answer votes: at the PC only.
  "autoModel.get", "autoModel.set", "autoModel.localFirst", "autoModel.stats", "autoModel.feedback",
  // The audit log across chats and its CSV export: at the PC only.
  "audit.list", "audit.export",
  // Deleting an artifact (it empties the text of every version) and restoring a version: at the PC only (5.8). Agents create
  // artifacts with their tools; artifact.create ("Open as artifact" on a code block, A16) is the person at the PC's.
  // The sandbox probe's canary count (A13) is read by Settings → Diagnostics at the PC.
  "artifact.delete", "artifact.restore", "artifact.edit", "artifact.create", "artifact.probeCanary",
  // Agent teams (NP.1.1, D9): team definitions and templates are made, changed and removed at the PC only, and only
  // the PC takes a chat out of its team. A phone lists teams and runs them (send) and reads their status (read).
  "agentTeams.save", "agentTeams.remove", "agentTeams.templates", "agentTeams.fromTemplate", "teamChat.detach",
];

/** Shown once above the device list after the owner's decision gave devices the larger sets. */
export const DEVICE_RUN_EVERYTHING_NOTE = "Phones can now run pipelines, batches and Revit changes";

/** Where "Save a copy" of a batch write goes by default, and the only folder a device may choose. */
export function batchCopyFolder(b: { folder?: string; files: { path: string }[] }): string {
  const parent = (p: string) => p.replace(/[\\/][^\\/]*$/, "");
  const first = b.folder ?? (b.files[0] ? parent(b.files[0].path) : "");
  if (!first) return "";
  const sep = first.includes("\\") ? "\\" : "/";
  return `${first.replace(/[\\/]+$/, "")}${sep}T3Lab copies`;
}

/** True when a device with these scopes may call the method. */
export function deviceMayCall(scopes: readonly DeviceScope[], method: Method): boolean {
  return scopes.some((s) => DEVICE_SCOPE_METHODS[s]?.includes(method));
}

/** How a device reached the Core the last time. */
export type DeviceRoute = "this-pc" | "lan" | "tailscale";

export const ROUTE_LABEL: Record<DeviceRoute, string> = {
  "this-pc": "Browser on this PC",
  lan: "Wi-Fi / LAN",
  tailscale: "Tailscale",
};

export interface Device {
  id: string;
  name: string;
  scopes: DeviceScope[];
  createdAt: string;
  lastSeenAt: string;
  /** Unused until this time → the token stops working and the device must pair again. */
  expiresAt: string;
  lastRoute?: DeviceRoute;
}

/** `detail.via` of a `device.paired` entry: "microsoft" when the phone proved the PC's Microsoft account (BA45). */
export type DeviceAuditAction = "device.paired" | "device.revoked" | "device.renamed" | "device.scopes" | "device.expired" | "device.action";

/** Audit trail of paired devices and what they did (9.7 "Audit"). */
export interface DeviceAuditEntry {
  id: number;
  ts: string;
  deviceId: string;
  deviceName: string;
  action: DeviceAuditAction;
  detail?: Record<string, unknown>;
}

/** A one-time pairing code, shown as text and as a QR code. */
export interface PairingCode {
  code: string;
  expiresAt: string;
}

export interface RemoteStatus {
  /** http://127.0.0.1:<port>/ — the web app on this PC (Chrome / Edge can install it). */
  loopbackUrl: string;
  lan: {
    enabled: boolean;
    /** The address the LAN listener uses (or will use). */
    host?: string;
    port: number;
    url?: string;
    /** IPv4 addresses of this PC's network adapters that the user can choose from. */
    addresses: string[];
    error?: string;
  };
  tailscale: {
    /** The tailscale program was found (a file check; nothing was run). */
    found: boolean;
    path?: string;
    /** The exact command the button runs. */
    command: string;
    /** This PC's Tailscale name, after the user pressed the button. */
    host?: string;
    url?: string;
    output?: string;
    error?: string;
  };
  /** When the pairing code on screen stops working (the code itself is not kept). */
  pairingExpiresAt?: string;
}

/** Pairing codes are valid this long and only once (9.7). */
export const PAIRING_TTL_MS = 10 * 60_000;
/** A device token unused this long stops working (9.7). */
export const DEVICE_IDLE_EXPIRY_MS = 30 * 24 * 60 * 60_000;
/** A WebSocket ticket is valid this long and only once. */
export const DEVICE_TICKET_TTL_MS = 30_000;
/** Default port of the LAN listener. */
export const DEFAULT_LAN_PORT = 47382;

/** HTTP routes of the device API. */
export const PAIR_ROUTE = "/api/pair";
export const TICKET_ROUTE = "/api/ticket";

/** Close code of a device's sockets when it is revoked or its scopes change. */
export const DEVICE_CLOSED_CODE = 4401;

/** Letters for pairing codes: no 0/O, 1/I/L, so a code typed from the screen is right. */
export const PAIRING_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** "abcd-efgh" or "ABCDEFGH" → "ABCDEFGH"; spaces and dashes are ignored. */
export function normalizePairingCode(s: string): string {
  return s.toUpperCase().replace(/[\s-]/g, "");
}

/** The URL in the QR code: the web app with the code in the fragment, so it never reaches a log. */
export function pairingUrl(base: string, code: string): string {
  return `${base.replace(/\/+$/, "")}/#pair=${encodeURIComponent(code)}`;
}
