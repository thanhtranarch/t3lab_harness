/**
 * The BIM project assistant's RPCs (roadmap/ab-bim-assistant.md AB.6–AB.7, card BA07): `assistant.*`.
 * The params are checked by the shared schema in server.ts; the work is AssistantService's.
 *
 * Scopes: the desktop only (USER_ONLY_METHODS). Cards quote colleagues' and clients' words, so a
 * paired phone and the CLI get none of them until a phone Today tab is designed (AB.2.10).
 */
import { AssistantRequestSchemas, FEATURE_OFF_MESSAGE, featureById, type AssistantCardAction, type AssistantResults, type RpcError } from "@t3lab/protocol";
import { AssistantError, type AssistantService } from "../assistant/service.js";
import { OutlookError, type OutlookSource } from "../assistant/msGraph/outlook.js";
import { POLICY_OFF_MESSAGE, type ASSISTANT_PHONE_ACTIONS, type AssistantBriefSettings, type AssistantAddSource, type AssistantSettings, type AssistantSnoozePreset, type AssistantWeekSettings } from "@t3lab/protocol";
import type { AssistantZonesBlock, OutlookSettings, ProjectFileInput, ProjectFileState } from "@t3lab/protocol";
import { readAndPropose, saveZones, zonesOfState, ZonesSaveError, type RevitZoneReader } from "../assistant/proposeZones.js";
import type { ZonesBlock } from "@t3lab/assistant-core";
import { ProjectFileError } from "../projects/projectFile.js";

/** What the zone RPCs need (BA10): the project file and, when connected, a read-only Revit reader. */
export interface AssistantZonesDeps {
  file: { state(projectId: string): ProjectFileState; write(projectId: string, input: ProjectFileInput, replaceInvalid?: boolean): ProjectFileState };
  folderOf(projectId: string): string | null | undefined;
  revit?: RevitZoneReader;
}

export const isAssistantRpc = (m: string): boolean => Object.hasOwn(AssistantRequestSchemas, m);

/** The methods that answer while the assistant is off. */
const STAYS_ON = featureById("assistant").staysOn;

export class AssistantRpcError extends Error {
  constructor(readonly code: RpcError["code"], message: string) {
    super(message);
  }
}

export interface AssistantRpcDeps {
  assistant?: AssistantService;
  /** The Outlook source (BA13): assistant.outlook.*. */
  outlook?: OutlookSource;
  /** Propose and save zones (BA10). */
  zones?: AssistantZonesDeps;
  /** The paired device that calls (its push subscription is its own). */
  deviceId?: string;
}

function policyFlags(d: AssistantRpcDeps): { policyOff: boolean; policyCloudOff: boolean } {
  return { policyOff: d.assistant?.policyOff() ?? false, policyCloudOff: d.assistant?.policyCloudOff() ?? false };
}

export async function assistantRpc(d: AssistantRpcDeps, method: string, params: Record<string, unknown>): Promise<unknown> {
  if (!isAssistantRpc(method)) throw new AssistantRpcError("unknown_method", `Unknown method: ${method}`);
  const a = d.assistant;
  if (!a) throw new AssistantRpcError("internal", "The assistant is not available in this setup");
  try {
    // Off by the IT policy or the user (FT03): only the assistant's settings and "Delete what was read" answer. The same
    // list as the feature gate in server.ts, so no caller that comes another way gets colleagues' text.
    if (!a.isOn() && !STAYS_ON.includes(method)) throw new AssistantRpcError("forbidden", a.policyOff() ? POLICY_OFF_MESSAGE : FEATURE_OFF_MESSAGE);
    // A part (FT08) whose switch the feature gate does not see: the phone's quick add has a phone method.
    if (method === "assistant.phone.add" && !a.partOn("assistant.quickAdd")) throw new AssistantRpcError("forbidden", FEATURE_OFF_MESSAGE);
    if (method.startsWith("assistant.outlook.")) {
      const o = d.outlook;
      if (!o) throw new AssistantRpcError("internal", "Outlook is not available in this setup");
      switch (method) {
        case "assistant.outlook.folders":
          return (await o.folders()) satisfies AssistantResults["assistant.outlook.folders"];
        case "assistant.outlook.channels":
          return (await o.channels()) satisfies AssistantResults["assistant.outlook.channels"];
        case "assistant.outlook.chats":
          return (await o.chats()) satisfies AssistantResults["assistant.outlook.chats"];
        case "assistant.outlook.taskLists":
          return (await o.taskLists()) satisfies AssistantResults["assistant.outlook.taskLists"];
        case "assistant.outlook.get":
          return o.state((params as { projectId: string }).projectId) satisfies AssistantResults["assistant.outlook.get"];
        case "assistant.outlook.set": {
          const q = params as { projectId: string; settings: OutlookSettings };
          if (q.settings.enabled && !a.sourcePermitted("outlook")) throw new AssistantRpcError("forbidden", POLICY_OFF_MESSAGE);
          if (q.settings.enabled && (q.settings.channels?.length || q.settings.chats?.length) && !a.sourcePermitted("teams")) throw new AssistantRpcError("forbidden", POLICY_OFF_MESSAGE);
          if (q.settings.enabled && q.settings.taskLists?.length && !a.sourcePermitted("planner")) throw new AssistantRpcError("forbidden", POLICY_OFF_MESSAGE);
          a.sourceConnected(q.projectId, "outlook", q.settings.enabled ? `on, ${q.settings.folders.length} folders, ${q.settings.senderDomains.length} sender domains${q.settings.calendar ? ", calendar" : ""}` : "off");
          return o.set(q.projectId, q.settings) satisfies AssistantResults["assistant.outlook.set"];
        }
      }
    }
    if (method.startsWith("assistant.zones.")) {
      const z = d.zones;
      if (!z) throw new AssistantRpcError("internal", "Zones are not available in this setup");
      const projectId = (params as { projectId: string }).projectId;
      const state = z.file.state(projectId);
      switch (method) {
        case "assistant.zones.get":
          return { zones: zonesOfState(state) as AssistantZonesBlock, status: state.status } satisfies AssistantResults["assistant.zones.get"];
        case "assistant.zones.propose": {
          if (state.status === "no_folder") throw new AssistantRpcError("bad_request", "This project has no folder. Choose a folder first.");
          const folder = z.folderOf(projectId);
          return (await readAndPropose({ ...(z.revit ? { revit: z.revit } : {}), folder: folder ?? null, existing: zonesOfState(state) })) satisfies AssistantResults["assistant.zones.propose"];
        }
        case "assistant.zones.save": {
          const r = saveZones(z.file, projectId, (params as { zones: AssistantZonesBlock }).zones as ZonesBlock);
          return { zones: zonesOfState(r.state) as AssistantZonesBlock, warnings: r.warnings } satisfies AssistantResults["assistant.zones.save"];
        }
      }
    }
    switch (method) {
      case "assistant.settings.get":
        return { ...a.settings(), ...policyFlags(d) } satisfies AssistantResults["assistant.settings.get"];
      case "assistant.settings.set":
        return { ...a.changeSettings(params as Partial<AssistantSettings>), ...policyFlags(d) } satisfies AssistantResults["assistant.settings.set"];
      case "assistant.sources":
        return a.sources((params as { projectId: string }).projectId) satisfies AssistantResults["assistant.sources"];
      case "assistant.sources.forget": {
        const q = params as { projectId: string; family: string };
        return a.forget(q.projectId, q.family) satisfies AssistantResults["assistant.sources.forget"];
      }
      case "assistant.inbox":
        return a.inbox() satisfies AssistantResults["assistant.inbox"];
      case "assistant.brief.get": {
        const last = a.lastBrief();
        return { settings: a.briefSettings(), brief: a.brief(), ...(last ? { last } : {}), phones: a.pushPhones(), policyPushOff: !a.pushAllowed() } satisfies AssistantResults["assistant.brief.get"];
      }
      case "assistant.brief.set":
        return a.setBriefSettings(params as Partial<AssistantBriefSettings>) satisfies AssistantResults["assistant.brief.set"];
      case "assistant.push.key":
        return { publicKey: a.vapidPublic(), allowed: a.pushAllowed() } satisfies AssistantResults["assistant.push.key"];
      case "assistant.push.subscribe": {
        if (!d.deviceId) throw new AssistantRpcError("bad_request", "Only a paired phone subscribes to push");
        const q = params as { endpoint: string; keys: { p256dh: string; auth: string }; lang: "en" | "vi" };
        return a.subscribe(d.deviceId, { endpoint: q.endpoint, keys: q.keys }, q.lang) satisfies AssistantResults["assistant.push.subscribe"];
      }
      case "assistant.push.unsubscribe":
        if (!d.deviceId) throw new AssistantRpcError("bad_request", "Only a paired phone subscribes to push");
        return a.unsubscribe(d.deviceId) satisfies AssistantResults["assistant.push.unsubscribe"];
      case "assistant.phone.today":
        return a.phoneToday() satisfies AssistantResults["assistant.phone.today"];
      case "assistant.snooze":
        return a.snooze((params as { id: string }).id, params as { preset: AssistantSnoozePreset } | { until: string | null }) satisfies AssistantResults["assistant.snooze"];
      case "assistant.assign": {
        const q = params as { id: string; name: string | null; followUp?: string };
        return a.assign(q.id, { name: q.name, ...(q.followUp ? { followUp: q.followUp } : {}) }) satisfies AssistantResults["assistant.assign"];
      }
      case "assistant.people":
        return a.people((params as { projectId: string }).projectId) satisfies AssistantResults["assistant.people"];
      case "assistant.add": {
        const q = params as { projectId: string; text: string; source?: AssistantAddSource };
        return a.add(q.projectId, q.text, q.source) satisfies AssistantResults["assistant.add"];
      }
      case "assistant.import": {
        const q = params as { projectId: string; source: "whatsapp-shared"; text: string };
        return a.importChat(q.projectId, q.source, q.text) satisfies AssistantResults["assistant.import"];
      }
      case "assistant.transcript": {
        const q = params as { projectId: string; name: string; data: string; modified?: string };
        return a.importTranscript(q.projectId, q.name, Buffer.from(q.data, "base64"), q.modified) satisfies AssistantResults["assistant.transcript"];
      }
      case "assistant.taskSources.get":
        return a.taskSources((params as { projectId: string }).projectId) satisfies AssistantResults["assistant.taskSources.get"];
      case "assistant.taskSources.set": {
        const { projectId, ...q } = params as { projectId: string } & Parameters<AssistantService["setTaskSources"]>[1];
        return a.setTaskSources(projectId, q) satisfies AssistantResults["assistant.taskSources.set"];
      }
      case "assistant.taskSources.read":
        return (await a.readTaskSources((params as { projectId: string }).projectId)) satisfies AssistantResults["assistant.taskSources.read"];
      case "assistant.ask": {
        const q = params as { projectId: string; question: string; lang?: "en" | "vi" };
        const r = a.ask(q.projectId, q.question, q.lang);
        return { sentences: r.sentences, sources: r.sources, cardIds: r.cardIds, text: r.text } satisfies AssistantResults["assistant.ask"];
      }
      case "assistant.context":
        return a.context((params as { id: string }).id) satisfies AssistantResults["assistant.context"];
      case "assistant.contextEdit": {
        const q = params as { id: string; ref: string; action: "pin" | "remove" | "reset" };
        return a.contextEdit(q.id, q.ref, q.action) satisfies AssistantResults["assistant.contextEdit"];
      }
      case "assistant.whoToAsk": {
        const q = params as { id: string; lang?: "en" | "vi" };
        return a.whoToAsk(q.id, q.lang) satisfies AssistantResults["assistant.whoToAsk"];
      }
      case "assistant.answer": {
        const q = params as { id: string; text: string; person: string };
        return a.answer(q.id, q.text, q.person) satisfies AssistantResults["assistant.answer"];
      }
      case "assistant.specs": {
        const q = params as { id: string; lang?: "en" | "vi" };
        return a.specs(q.id, q.lang) satisfies AssistantResults["assistant.specs"];
      }
      case "assistant.replyDraft": {
        const q = params as { id: string; lang?: "en" | "vi" };
        return a.replyDraft(q.id, q.lang) satisfies AssistantResults["assistant.replyDraft"];
      }
      case "assistant.makeIssue":
        return a.makeIssue((params as { id: string }).id) satisfies AssistantResults["assistant.makeIssue"];
      case "assistant.makeTask":
        return a.makeTask((params as { id: string }).id) satisfies AssistantResults["assistant.makeTask"];
      case "assistant.attach": {
        const q = params as { id: string; items: { label: string; link: string }[] };
        return a.attach(q.id, q.items) satisfies AssistantResults["assistant.attach"];
      }
      case "assistant.team": {
        const q = params as { projectId: string; zone?: string; discipline?: string; lang?: "en" | "vi" };
        return a.team(q.projectId, { ...(q.zone ? { zone: q.zone } : {}), ...(q.discipline ? { discipline: q.discipline } : {}), ...(q.lang ? { lang: q.lang } : {}) }) satisfies AssistantResults["assistant.team"];
      }
      case "assistant.nudge":
        return a.nudge((params as { id: string }).id, (params as { lang?: "en" | "vi" }).lang) satisfies AssistantResults["assistant.nudge"];
      case "assistant.ack": {
        const q = params as { id: string; ack: "accepted" | "declined"; reason?: string };
        return a.ack(q.id, q.ack, q.reason) satisfies AssistantResults["assistant.ack"];
      }
      case "assistant.assignPreview": {
        const q = params as { projectId: string; text: string; lang?: "en" | "vi" };
        return a.assignPreview(q.projectId, q.text, q.lang) satisfies AssistantResults["assistant.assignPreview"];
      }
      case "assistant.assignCreate": {
        const q = params as { projectId: string; text: string };
        return a.assignCreate(q.projectId, q.text) satisfies AssistantResults["assistant.assignCreate"];
      }
      case "assistant.week": {
        const q = params as { projectId: string; lang?: "en" | "vi" };
        return a.week(q.projectId, q.lang) satisfies AssistantResults["assistant.week"];
      }
      case "assistant.week.set":
        return a.setWeekSettings(params as Partial<AssistantWeekSettings>) satisfies AssistantResults["assistant.week.set"];
      case "assistant.digest":
        return a.digest((params as { projectId: string }).projectId) satisfies AssistantResults["assistant.digest"];
      case "assistant.phone.act": {
        const q = params as { id: string; action: (typeof ASSISTANT_PHONE_ACTIONS)[number] };
        return a.phoneAct(q.id, q.action) satisfies AssistantResults["assistant.phone.act"];
      }
      case "assistant.phone.add": {
        const q = params as { projectId: string; text: string; source?: AssistantAddSource };
        return a.add(q.projectId, q.text, q.source) satisfies AssistantResults["assistant.phone.add"];
      }
      case "assistant.calendar": {
        const q = params as { projectId: string; days?: number };
        return a.calendar(q.projectId, q.days) satisfies AssistantResults["assistant.calendar"];
      }
      case "assistant.zoneMap":
        return a.zoneMap((params as { projectId: string }).projectId) satisfies AssistantResults["assistant.zoneMap"];
      case "assistant.cards": {
        const q = params as { projectId: string | null; closed?: boolean };
        return a.cards(q.projectId, { ...(q.closed ? { closed: true } : {}) }) satisfies AssistantResults["assistant.cards"];
      }
      case "assistant.card":
        return a.card((params as { id: string }).id) satisfies AssistantResults["assistant.card"];
      case "assistant.setState": {
        const q = params as { id: string; action?: AssistantCardAction; reason?: string; read?: boolean; resolveIssue?: boolean };
        return a.setState(q.id, q.action ? { action: q.action, ...(q.reason ? { reason: q.reason } : {}), ...(q.resolveIssue ? { resolveIssue: true } : {}) } : { read: !!q.read }) satisfies AssistantResults["assistant.setState"];
      }
      case "assistant.correct": {
        const q = params as { id: string; zoneId?: string | null; discipline?: string | null; alias?: string };
        return a.correct(q.id, q) satisfies AssistantResults["assistant.correct"];
      }
      case "assistant.edit": {
        const { id, ...q } = params as { id: string } & Parameters<AssistantService["edit"]>[1];
        return a.edit(id, q) satisfies AssistantResults["assistant.edit"];
      }
      case "assistant.note": {
        const q = params as { id: string; text: string };
        return a.note(q.id, q.text) satisfies AssistantResults["assistant.note"];
      }
      case "assistant.order": {
        const q = params as { id: string; pinned?: boolean; manualOrder?: number | null };
        return a.order(q.id, q) satisfies AssistantResults["assistant.order"];
      }
      case "assistant.scan":
        return (await a.scan((params as { projectId?: string }).projectId)) satisfies AssistantResults["assistant.scan"];
    }
  } catch (err) {
    if (err instanceof AssistantError || err instanceof OutlookError || err instanceof ZonesSaveError) throw new AssistantRpcError(err.code, err.message);
    if (err instanceof ProjectFileError) throw new AssistantRpcError(err.code, err.message);
    throw err;
  }
  throw new AssistantRpcError("unknown_method", `Unknown method: ${method}`);
}
