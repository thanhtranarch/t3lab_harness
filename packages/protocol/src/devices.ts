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
  read: "See conversations, their events and waiting approvals",
  approve: "Answer permission requests and agents' questions, and review change sets",
  send: "Write prompts, start a chat and stop a run",
};

/**
 * What a device token may call, per scope: an allow-list checked on every call, like CLI_METHODS.
 * Anything not listed is refused: settings, providers, keys, accounts, tool servers, the MCP
 * catalogue, run guards, improve, memory, knowledge, drawings, pairing and device management.
 */
export const DEVICE_SCOPE_METHODS: Record<DeviceScope, readonly Method[]> = {
  read: ["device.self", "project.list", "conversation.list", "conversation.events", "events.subscribe", "events.unsubscribe", "approvals.subscribe", "changeset.list", "changeset.content"],
  approve: ["device.self", "permission.respond", "question.respond", "changeset.apply", "changeset.discard", "changeset.exclude", "changeset.undo"],
  send: ["device.self", "conversation.create", "chat.send", "run.cancel"],
};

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
