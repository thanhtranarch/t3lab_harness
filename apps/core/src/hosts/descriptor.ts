/**
 * The installed host descriptor: each T3Lab MCP release ships t3lab-host.json, and its installer copies it
 * next to bridge.py, in %APPDATA%\<dataDir> (roadmap/y-host-adapter.md). It says how the Harness reaches
 * that release: transport, ports, health app name, token file, argument names and execute tools. The
 * Harness has the same facts built in (HOST_DESCRIPTORS, copied from each repo); an installed file
 * replaces them for that host when it is valid and names the same host, so a newer add-in can move a
 * port or a key without a Harness release. A missing file is normal (an older release, or not installed).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOST_DESCRIPTORS, parseHostDescriptor, type HostDescriptor, type HostId } from "@t3lab/protocol";

export const HOST_DESCRIPTOR_FILE = "t3lab-host.json";

/** Largest descriptor we read; the real ones are under 1 KB. */
const MAX_BYTES = 64 * 1024;

export interface LoadedHostDescriptor {
  descriptor: HostDescriptor;
  /** Where it came from: the installed file, or the built-in copy. */
  source: "installed" | "builtin";
  /** Why an installed file was not used (it exists but is invalid). */
  warning?: string;
}

/**
 * The descriptor of `id`: %APPDATA%\<dataDir>\t3lab-host.json when it is there and valid, else the
 * built-in one (with a warning when a file was there but could not be used). `appData` defaults to
 * process.env.APPDATA; undefined (not Windows) means built-in.
 */
export function loadHostDescriptor(id: HostId, appData: string | undefined = process.env.APPDATA): LoadedHostDescriptor {
  const builtin = HOST_DESCRIPTORS[id];
  if (!appData) return { descriptor: builtin, source: "builtin" };
  const file = join(appData, builtin.dataDir, HOST_DESCRIPTOR_FILE);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { descriptor: builtin, source: "builtin" };
  }
  try {
    if (Buffer.byteLength(text, "utf8") > MAX_BYTES) throw new Error(`larger than ${MAX_BYTES} bytes`);
    const d = parseHostDescriptor(JSON.parse(text.replace(/^﻿/, "")), id);
    // The data folder is where we found it; a file that names another folder is someone else's copy.
    if (d.dataDir !== builtin.dataDir) throw new Error(`dataDir is ${d.dataDir}, expected ${builtin.dataDir}`);
    if (d.transport !== builtin.transport) throw new Error(`transport is ${d.transport}, expected ${builtin.transport}`);
    return { descriptor: d, source: "installed" };
  } catch (e) {
    return { descriptor: builtin, source: "builtin", warning: `${file} was not used (${e instanceof Error ? e.message : String(e)}); using the built-in ${builtin.app} descriptor.` };
  }
}
