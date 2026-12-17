/**
 * ACC / Autodesk Docs as a source (roadmap/ab-bim-assistant.md AB.4, card BA24): new file versions in
 * the Docs folders a project watches, through the existing APS sign-in. One signal per new version of
 * a file, so a new model version gives one update. ACC Issues wait for BA02 (scopes not confirmed).
 * Read-only: it lists folder contents, never downloads or writes.
 */
import type { ApsNode } from "@t3lab/protocol";
import type { SignalDraft } from "./localSources.js";

export interface AccFolder {
  /** Data Management project id ("b.…"). */
  projectId: string;
  folderId: string;
  hubId?: string;
  label: string;
}

/** What this needs from the APS client. */
export interface AccDocsLike {
  /** False until the user signs in to Autodesk (Connections). */
  signedIn?(): boolean;
  contents(projectId: string, folderId: string, hubId?: string): Promise<ApsNode[]>;
}

const MODEL_RE = /\.(?:rvt|ifc|nwc|nwd|dwg)$/i;

/**
 * A pasted Docs folder link → the folder: `https://acc.autodesk.com/docs/files/projects/<guid>?folderUrn=<urn>`
 * (or `/folders/<urn>`). Undefined when it is not one.
 */
export function parseDocsLink(link: string): AccFolder | undefined {
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" || !/(^|\.)autodesk\.com$/.test(u.hostname)) return undefined;
  const pid = /\/projects\/([0-9a-f-]{36})/i.exec(u.pathname)?.[1];
  const folder = u.searchParams.get("folderUrn") ?? /\/folders\/([^/?#]+)/.exec(u.pathname)?.[1];
  if (!pid || !folder) return undefined;
  const folderId = decodeURIComponent(folder);
  if (!/^urn:adsk\.wip[a-z]*:fs\.folder:/.test(folderId)) return undefined;
  return { projectId: `b.${pid}`, folderId, label: u.searchParams.get("folderName") ?? folderId.split(":").pop()!.slice(0, 40) };
}

/**
 * New versions in the watched folders since the last read. `seen` maps an item id to the version
 * number read last; the first read only records (a baseline, no signals), as for the project folder.
 */
export async function readAccVersions(docs: AccDocsLike, o: { projectId: string; folders: readonly AccFolder[]; seen: Readonly<Record<string, number>>; now: string }): Promise<{ drafts: SignalDraft[]; seen: Record<string, number>; notes: string[] }> {
  const seen: Record<string, number> = { ...o.seen };
  const drafts: SignalDraft[] = [];
  const notes: string[] = [];
  for (const f of o.folders) {
    let nodes: ApsNode[];
    try {
      nodes = await docs.contents(f.projectId, f.folderId, f.hubId);
    } catch (err) {
      notes.push(`${f.label}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
      continue;
    }
    for (const n of nodes) {
      if (n.kind !== "item" || !n.versionNumber) continue;
      const key = n.itemId ?? n.id;
      const before = seen[key];
      seen[key] = n.versionNumber;
      if (before === undefined || n.versionNumber <= before) continue;
      const model = MODEL_RE.test(n.name);
      drafts.push({
        input: {
          projectId: o.projectId, source: "acc", externalId: `${key}@v${n.versionNumber}`, time: n.modified ?? o.now, ...(n.modifiedBy ? { author: n.modifiedBy } : {}),
          title: `${n.name} v${n.versionNumber}`, excerpt: `New version in Docs (${f.label})${model ? ", a model" : ""}.`, kind: "change",
        },
        hints: { event: "changed", label: "Autodesk Docs", path: `${f.label}/${n.name}` },
      });
    }
  }
  return { drafts, seen, notes };
}
