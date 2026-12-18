/**
 * The shared form of each kind (packages/protocol/src/team.ts) and how it is read and written on
 * this PC. Each adapter leaves out what belongs to one PC: model accounts, working folders and the
 * values of environment variables and headers (they may hold keys).
 */
import { rmSync, statSync } from "node:fs";
import { EMPTY_PRICES, toTeamKey, type ExtensionInput, type TeamExtensionData, type TeamProjectLink } from "@t3lab/protocol";
import type { z } from "zod";
import type { ChecksStore } from "../checks/checks.js";
import type { KnowledgeService } from "../knowledge/service.js";
import type { PriceStore } from "../pricing/store.js";
import type { SkillStore } from "../skills/skills.js";
import type { ExtensionStore } from "../tools/extensions.js";
import { TeamError, type LocalItem, type TeamAdapter } from "./sync.js";
import type { TeamChecksDataSchema, TeamKnowledgeDataSchema, TeamPricesDataSchema, TeamSkillDataSchema } from "@t3lab/protocol";

const mtime = (file: string | undefined): number | undefined => {
  if (!file) return undefined;
  try {
    return statSync(file).mtimeMs;
  } catch {
    return undefined;
  }
};

/** Projects of this PC linked to the team (Settings → Team), with their names. */
export type Links = () => (TeamProjectLink & { name: string })[];

/** User skills (<data>/skills). Project skills already travel with the project folder. */
export function skillsAdapter(skills: SkillStore): TeamAdapter {
  return {
    kind: "skill",
    list() {
      const out = new Map<string, LocalItem>();
      for (const s of skills.list().filter((x) => x.source === "user")) {
        const changedAt = mtime(s.path);
        out.set(s.slug, { label: s.name, data: { name: s.name, description: s.description, arguments: s.arguments, ...(s.agent ? { agent: s.agent } : {}), body: s.body }, ...(changedAt ? { changedAt } : {}) });
      }
      return out;
    },
    apply(key, data) {
      const d = data as z.infer<typeof TeamSkillDataSchema>;
      skills.save({ source: "user", slug: key, name: d.name, description: d.description, arguments: d.arguments, ...(d.agent ? { agent: d.agent } : {}), body: d.body });
    },
    remove(key) {
      skills.delete(`user:${key}`);
    },
  };
}

/** The checks of linked projects: naming rules and the other standards (checks.json per project). */
export function checksAdapter(checks: ChecksStore, links: Links): TeamAdapter {
  const project = (key: string) => links().find((l) => l.key === key);
  return {
    kind: "checks",
    accepts: (key) => !!project(key),
    list() {
      const out = new Map<string, LocalItem>();
      for (const l of links()) {
        const g = checks.get(l.projectId);
        if (g.defaults) continue; // nothing set for this project: the built-in defaults are not shared
        const changedAt = mtime(g.file);
        out.set(l.key, { label: l.name, data: { checks: g.checks }, ...(changedAt ? { changedAt } : {}) });
      }
      return out;
    },
    apply(key, data) {
      const l = project(key);
      if (!l) throw new TeamError("bad_request", `No project here is linked to the team key ${key}.`);
      checks.set(l.projectId, (data as z.infer<typeof TeamChecksDataSchema>).checks);
    },
    remove(key) {
      const l = project(key);
      const file = l ? checks.fileOf(l.projectId) : undefined;
      if (file) rmSync(file, { force: true });
    },
  };
}

/** Search settings of the knowledge bases of linked projects, matched by name; never the embeddings or the models. */
export function knowledgeAdapter(kb: KnowledgeService, links: Links): TeamAdapter {
  const find = (key: string) => {
    for (const l of links()) {
      if (!key.startsWith(`${l.key}.`)) continue;
      const base = kb.list(l.projectId).find((b) => `${l.key}.${toTeamKey(b.name)}` === key);
      if (base) return { l, base };
    }
    return undefined;
  };
  return {
    kind: "knowledge",
    accepts: (key) => !!find(key),
    list() {
      const out = new Map<string, LocalItem>();
      for (const l of links()) {
        for (const b of kb.list(l.projectId)) {
          const s = b.settings;
          out.set(`${l.key}.${toTeamKey(b.name)}`, {
            label: `${l.name} / ${b.name}`,
            data: { name: b.name, rerank: { mode: s.rerank.mode, topN: s.rerank.topN, minScore: s.rerank.minScore }, vectorCutoff: s.vectorCutoff, rewrite: { ...s.rewrite }, groundedDefault: s.groundedDefault },
          });
        }
      }
      return out;
    },
    apply(key, data) {
      const f = find(key);
      if (!f) throw new TeamError("bad_request", `No knowledge base here matches ${key}.`);
      const d = data as z.infer<typeof TeamKnowledgeDataSchema>;
      const cur = f.base.settings;
      const ref = (m: { accountId: string; model: string } | null) => (m ? { accountId: m.accountId, model: m.model } : null);
      // A rerank mode that needs a model this PC has not chosen (or a built-in reranker it lacks) keeps this PC's mode.
      const mode = (d.rerank.mode === "model" && !cur.rerank.model) || (d.rerank.mode === "llm" && !cur.helper) || (d.rerank.mode === "builtin" && !kb.builtinRerankAvailable()) ? cur.rerank.mode : d.rerank.mode;
      kb.setSettings(f.base.id, { rerank: { mode, model: ref(cur.rerank.model), topN: d.rerank.topN, minScore: d.rerank.minScore }, helper: ref(cur.helper), vectorCutoff: d.vectorCutoff, rewrite: d.rewrite, groundedDefault: d.groundedDefault });
    },
    remove() {
      // The settings of a base are not removed: the base stays as it is.
    },
  };
}

/** The model price table (prices.json). */
export function pricesAdapter(prices: PriceStore, file: string | null): TeamAdapter {
  return {
    kind: "prices",
    list() {
      const t = prices.get();
      const changedAt = mtime(file ?? undefined);
      return t.prices.length ? new Map([["table", { label: "Model prices", data: t, ...(changedAt ? { changedAt } : {}) }]]) : new Map();
    },
    accepts: (key) => key === "table",
    apply(_key, data) {
      prices.set(data as z.infer<typeof TeamPricesDataSchema>);
    },
    remove() {
      prices.set(EMPTY_PRICES);
    },
  };
}

/** An extension without its secrets and without this PC's working folder. */
export function shareableExtension(e: ExtensionInput): TeamExtensionData {
  return {
    id: e.id,
    label: e.label,
    host: e.host,
    command: e.command,
    ...(e.url ? { url: e.url } : {}),
    args: [...e.args],
    envNames: Object.keys(e.env),
    headerNames: Object.keys(e.headers),
    readTools: [...e.readTools],
  };
}

/** The input extensions.save takes for an offered extension: every secret value empty. */
export function extensionInput(d: TeamExtensionData): ExtensionInput {
  return {
    id: d.id, label: d.label, host: d.host, command: d.command, ...(d.url ? { url: d.url } : {}), args: d.args,
    env: Object.fromEntries(d.envNames.map((n) => [n, ""])), headers: Object.fromEntries(d.headerNames.map((n) => [n, ""])), readTools: d.readTools,
  };
}

/** Extensions (MCP servers added in the app). Other PCs see them as offered; sync never starts a program. */
export function extensionsAdapter(ext: ExtensionStore): TeamAdapter {
  return {
    kind: "extension",
    offerOnly: true,
    list() {
      const out = new Map<string, LocalItem>();
      for (const e of ext.list()) {
        const key = e.id.toLowerCase();
        if (!/^[a-z0-9]/.test(key)) continue;
        const at = Date.parse(e.addedAt);
        out.set(key, { label: e.label, data: shareableExtension(e), ...(Number.isFinite(at) ? { changedAt: at } : {}) });
      }
      return out;
    },
    apply() {
      throw new TeamError("bad_request", "Extensions are added by hand.");
    },
    remove() {
      // Never removed by sync.
    },
  };
}
