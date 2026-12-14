import { ATTACHMENT_TAG, CODE_RUN_TOOL, TOOLS_LOAD_TOOL, JUDGE_FORMAT, LEARNING_FORMAT, MODERATOR_FORMAT, SKILL_REFINE_FORMAT, NO_CAPS, type ChatRequest, type HealthResult, type ModelInfo, type ProviderAdapter, type StreamEvent } from "@t3lab/protocol";

/** Code Mode demo scripts of the offline mock ("list files", "write a note" in CLI mode). */
const MOCK_LIST_SCRIPT = `const listing = await tools.files.list({ path: "." });
const lines = String(listing).split("\\n").filter((l) => l.trim());
print(lines.length, "entries in the project folder");
print(lines.slice(0, 5).join("\\n"));`;
const MOCK_NOTE_SCRIPT = `await tools.files.write({ path: "notes/mock-note.txt", text: "Note written by a script of the offline mock" });
print("saved notes/mock-note.txt");`;

/**
 * Offline provider for development and tests. It answers by restating the
 * last user message, streamed in small chunks, so the whole pipeline can run
 * without keys or network.
 */
export class MockAdapter implements ProviderAdapter {
  readonly kind = "mock" as const;

  constructor(private readonly opts: { chunkDelayMs?: number } = {}) {}

  async listModels(): Promise<ModelInfo[]> {
    return [{ id: "mock-echo", displayName: "Mock (offline echo)", contextWindow: 32_000, maxOutput: 4_000, caps: { ...NO_CAPS }, source: "user" }];
  }

  async healthCheck(): Promise<HealthResult> {
    return { ok: true, detail: "Built in, works offline", latencyMs: 0 };
  }

  async *chat(req: ChatRequest): AsyncIterable<StreamEvent> {
    const lastMsg = req.messages[req.messages.length - 1];
    // Tools on demand: after harness__tools_load, go on with the user's request (the tool is offered now).
    const loadIds = new Set(req.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === "tool_call" && p.name === TOOLS_LOAD_TOOL ? [p.id] : []))));
    const justLoaded = lastMsg?.role === "tool" && lastMsg.parts.every((p) => p.type !== "tool_result" || loadIds.has(p.callId));
    // After a tool ran, report what it returned.
    if (lastMsg?.role === "tool" && !justLoaded) {
      const results = lastMsg.parts.flatMap((p) => (p.type === "tool_result" ? [p] : []));
      // Knowledge passages come numbered: answer from the first two and cite them, as a real model should.
      const passages = [...results.map((r) => r.content.map((c) => (c.type === "text" ? c.text : "")).join("")).join("\n\n").matchAll(/^\[(\d+)\] [^\n]*\n([\s\S]*?)(?=\n\n\[\d+\] |$(?![\s\S]))/gm)].slice(0, 2);
      if (passages.length) {
        // The first full sentence of the passage (headings are short lines without a full stop).
        const sentence = (t: string) => {
          const line = t.split("\n").map((l) => l.replace(/^…|…$/g, "").trim()).find((l) => l.length >= 30 && /[.!?]$/.test(l) && !l.startsWith("|")) ?? t.replace(/\s+/g, " ").trim().slice(0, 160);
          return (/^(.{20,240}?[.!?])(\s|$)/u.exec(line)?.[1] ?? line.slice(0, 200)).trim().replace(/[.!?]$/, "");
        };
        const cited = passages.map((m) => `${sentence(m[2]!)} [${m[1]}].`).join(" ");
        yield* this.say(`From the sources: ${cited} This summary was written by the offline mock provider.`, req);
        return;
      }
      const summary = results.map((r) => `${r.isError ? "Error: " : ""}${r.content.map((c) => (c.type === "text" ? c.text : "")).join("").slice(0, 400)}`).join("\n");
      yield* this.say(`The tool returned:\n${summary}`, req);
      return;
    }
    // Offline demo of the tool loop: "list files" and "write a note" call the built-in Files tools,
    // "find D-104 on the drawings" calls the Drawings search.
    // Attachment blocks are the user's files, not their words: leave them out of what the mock reads.
    const words = (p: ChatRequest["messages"][number]["parts"][number]) => (p.type === "text" && !p.text.startsWith(ATTACHMENT_TAG) ? p.text : "");
    const ask = (req.messages.filter((m) => m.role === "user").at(-1)?.parts ?? []).map(words).join(" ").toLowerCase();
    const offered = (name: string) => req.tools?.some((t) => t.name === name) ?? false;
    // With tools on demand, a tool of the index is loaded first (once: not again right after a load).
    const canLoad = offered(TOOLS_LOAD_TOOL) && !justLoaded;
    const tool = (name: string) => offered(name) || (canLoad && !name.startsWith("harness__"));
    const findOn = /\bfind\s+"?(.+?)"?\s+on\s+(?:the\s+)?(?:drawings|sheets)\b/.exec(ask);
    // "set Comments of 1001, 1002 to Checked" calls the Revit add-in's set_parameter (it asks first).
    const typed = (req.messages.filter((m) => m.role === "user").at(-1)?.parts ?? []).map(words).join(" ").trim();
    const setOf = /^set\s+(.+?)\s+of\s+([\d,\s]+?)\s+to\s+"?(.*?)"?$/i.exec(typed);
    // "set layer of handles 2F1, 2F4 to A-WALL" calls the AutoCAD add-in's update_entities.
    const setHandles = /^set\s+(\w+)\s+of\s+handles\s+([0-9A-F,\s]+?)\s+to\s+"?(.*?)"?$/i.exec(typed);
    // Hub (5.4): "ask me <question>: A or B" asks the user, "ask <agent id> to <task>" delegates, "list agents".
    const askMe = /^ask me\s+(.+?)(?::\s*(.+))?$/i.exec(typed);
    const askAgent = /^ask\s+([a-z0-9][a-z0-9_-]*)\s+to\s+(.+)$/i.exec(typed);
    // Hub 2: "run pipeline <id> on <task>", "ask a, b in parallel judged by c: <task>",
    // "hand off to <id>: <note>", "remember that <fact>", "search memories for <words>".
    const runPipeline = /^run pipeline\s+(\S+)\s+on\s+(.+)$/i.exec(typed);
    const askParallel = /^ask\s+([a-z0-9_,\s-]+?)\s+in parallel judged by\s+([a-z0-9_-]+):\s*(.+)$/i.exec(typed);
    const handOff = /^hand off to\s+([a-z0-9_-]+)(?::\s*(.+))?$/i.exec(typed);
    const rememberThat = /^remember that\s+(.+)$/i.exec(typed);
    // Skills (11): "propose skill <slug>: <steps>" calls skills.propose (create).
    const proposeSkill = /^propose skill\s+([a-z0-9-]+):\s*(.+)$/i.exec(typed);
    const searchMem = /^search memories for\s+(.+)$/i.exec(typed);
    // Group chat (v2): "group chat a, b moderated by c: <task>" (without "moderated by": round-robin).
    const groupChat = /^group chat\s+([a-z0-9_,\s-]+?)(?:\s+moderated by\s+([a-z0-9_-]+))?:\s*(.+)$/i.exec(typed);
    // Subagents: "open a, b as subagents: <task>" opens each agent on the task (a native one on "account/model" after "on").
    const openSubagents = /^open\s+([a-z0-9_,\s-]+?)\s+as subagents(?:\s+on\s+([^\s/]+)\/(\S+))?:\s*(.+)$/i.exec(typed);
    // "Plan with a team" (N03): "propose a plan for team <team id>: <title>: <step>; <step>" calls plan_propose.
    const proposePlan = /^propose a plan for team\s+(\S+?):\s*(.+?):\s*(.+)$/i.exec(typed);
    const hub2 = runPipeline && tool("hub__pipeline_run") ? { name: "hub__pipeline_run", args: { pipelineId: runPipeline[1]!, task: runPipeline[2]!.trim() } }
      : askParallel && tool("hub__parallel_judge") ? { name: "hub__parallel_judge", args: { agentIds: askParallel[1]!.split(/[\s,]+/).filter(Boolean), judgeId: askParallel[2]!, task: askParallel[3]!.trim() } }
      : openSubagents && tool("hub__subagents_run") ? { name: "hub__subagents_run", text: `Okay, opening ${openSubagents[1]!.split(/[\s,]+/).filter(Boolean).join(", ")}.`, args: { subagents: openSubagents[1]!.split(/[\s,]+/).filter(Boolean).map((agentId) => ({ agentId, task: openSubagents[4]!.trim(), ...(openSubagents[2] && agentId === "native" ? { model: { accountId: openSubagents[2], model: openSubagents[3]! } } : {}) })) } }
      : proposePlan && tool("hub__plan_propose") ? { name: "hub__plan_propose", args: { title: proposePlan[2]!.trim(), steps: proposePlan[3]!.split(";").map((t) => t.trim()).filter(Boolean).map((title) => ({ title, detail: `${title}. Done when the lead reports it.` })), team: { teamId: proposePlan[1]! } } }
      : groupChat && tool("hub__group_chat") ? { name: "hub__group_chat", args: { agentIds: groupChat[1]!.split(/[\s,]+/).filter(Boolean), ...(groupChat[2] ? { moderator: groupChat[2] } : {}), task: groupChat[3]!.trim() } }
      : handOff && tool("hub__handoff") ? { name: "hub__handoff", args: { agentId: handOff[1]!, note: handOff[2]?.trim() ?? "Please continue." } }
      : rememberThat && tool("hub__memory_save") ? { name: "hub__memory_save", args: { kind: "fact", body: rememberThat[1]!.trim() } }
      : searchMem && tool("hub__memory_search") ? { name: "hub__memory_search", args: { query: searchMem[1]!.trim() } }
      : proposeSkill && tool("skills__propose") ? { name: "skills__propose", args: { action: "create", slug: proposeSkill[1]!.toLowerCase(), content: `---\nname: ${proposeSkill[1]!.toLowerCase()}\ndescription: Proposed by the offline mock\n---\n${proposeSkill[2]!.trim()}` } }
      : undefined;
    // The learning review (7.6): the offline mock proposes the user's message as a memory, and a
    // skill when the message asks for one ("… as a skill").
    if (typed.includes(LEARNING_FORMAT)) {
      const msg = /The user's message: (.*)/.exec(typed)?.[1]?.trim() ?? "";
      const skill = /\bas a skill\b/i.test(msg) ? { action: "create", slug: "mock-learned-steps", content: "---\nname: Mock learned steps\ndescription: Steps the offline mock learned from a run\n---\n1. Read the open model first.\n2. Change it in place." } : null;
      yield* this.say(JSON.stringify({ memory: msg ? { kind: "fact", body: `Learned: ${msg.slice(0, 200)}` } : null, skill, reason: "offline mock review" }), req);
      return;
    }
    // Refining a skill after a correction (LM24): the offline mock adds the correction as a note after
    // the skill's last line ("no change" when the correction says "nothing to change").
    if (typed.includes(SKILL_REFINE_FORMAT)) {
      const fix = /The user's correction: (.*)/.exec(typed)?.[1]?.trim() ?? "";
      const file = /<skill>\n([\s\S]*?)\n<\/skill>/.exec(typed)?.[1] ?? "";
      const last = file.split("\n").map((l) => l.trim()).filter(Boolean).at(-1);
      yield* this.say(JSON.stringify(last && fix && !/nothing to change/i.test(fix) ? { old: last, new: `${last}\nNote from a correction: ${fix.slice(0, 200)}`, reason: "offline mock refinement" } : { old: null }), req);
      return;
    }
    // A parallel run's judge (Hub 2): the offline mock picks the longest answer.
    if (typed.includes(JUDGE_FORMAT)) {
      const answers = [...typed.matchAll(/\nAnswer ([A-D]) \(([^)]*)\):\n([\s\S]*?)(?=\nAnswer [A-D] \(|\nReply with one line)/g)].map((m) => ({ letter: m[1]!, label: m[2]!, text: m[3]!.trim() }));
      const best = answers.filter((a) => !a.text.startsWith("(did not finish")).sort((a, b) => b.text.length - a.text.length)[0];
      yield* this.say(best ? `CHOICE: ${best.letter}\nREASON: The offline mock picks the longest finished answer, ${best.letter} (${best.label}).` : "CHOICE: none\nREASON: No answer finished.", req);
      return;
    }
    // A group chat's moderator (v2): the offline mock gives everyone one turn, in order, then says DONE.
    if (typed.includes(MODERATOR_FORMAT)) {
      // Only the "Participants (id: name):" block: the transcript can quote lines that look the same.
      const block = /Participants \(id: name\):\n((?:- [^\n]*(?:\n|$))+)/.exec(typed)?.[1] ?? "";
      const ids = [...block.matchAll(/^- ([^:\s]+): /gm)].map((m) => m[1]!);
      const done = Number(/Turns so far: (\d+)/.exec(typed)?.[1] ?? 0);
      yield* this.say(done >= ids.length || !ids.length ? "NEXT: DONE" : `NEXT: ${ids[done]}`, req);
      return;
    }
    const plan = hub2 ?? (askMe && tool("hub__ask_user") ? { name: "hub__ask_user", args: { question: askMe[1]!.trim(), ...(askMe[2] ? { options: askMe[2].split(/\s+or\s+|,\s*/).map((s) => s.trim()).filter(Boolean) } : {}) } }
      : askAgent && askAgent[1]!.toLowerCase() !== "me" && tool("hub__agent_delegate") ? { name: "hub__agent_delegate", args: { agentId: askAgent[1]!, task: askAgent[2]!.trim() } }
      : /\blist\b.*\bagents\b/.test(ask) && tool("hub__agents_list") ? { name: "hub__agents_list", args: {} }
      : setOf && tool("revit__set_parameter") ? { name: "revit__set_parameter", args: { element_ids: setOf[2]!.split(/[\s,]+/).filter(Boolean).map(Number), values: { [setOf[1]!]: setOf[3]! } } }
      : setHandles && tool("autocad__update_entities") ? { name: "autocad__update_entities", args: { handles: setHandles[2]!.split(/[\s,]+/).filter(Boolean), set: { [setHandles[1]!.toLowerCase()]: setHandles[3]! } } }
      : findOn && tool("drawings__find") ? { name: "drawings__find", args: { text: findOn[1]!.toUpperCase() } }
      // CLI mode with scripts (Code Mode): the same two demos, as one script each.
      : /\blist\b.*\bfiles?\b/.test(ask) && tool(CODE_RUN_TOOL) ? { name: CODE_RUN_TOOL, args: { code: MOCK_LIST_SCRIPT } }
      : /\bwrite\b.*\bnote\b/.test(ask) && tool(CODE_RUN_TOOL) ? { name: CODE_RUN_TOOL, args: { code: MOCK_NOTE_SCRIPT } }
      : /\blist\b.*\bfiles?\b/.test(ask) && tool("files__list") ? { name: "files__list", args: { path: "." } }
      : /\bwrite\b.*\bnote\b/.test(ask) && tool("files__write") ? { name: "files__write", args: { path: "notes/mock-note.txt", text: `Note written by the offline mock at ${new Date().toISOString()}` } }
      : undefined);
    if (plan && !offered(plan.name)) {
      const id = `mock_load_${Date.now()}`;
      yield { type: "start" };
      yield { type: "text_delta", text: "Loading the tool first." };
      yield { type: "tool_call_start", id, name: TOOLS_LOAD_TOOL };
      yield { type: "tool_call_end", id, args: { names: [plan.name] } };
      yield { type: "finish", reason: "tool_calls" };
      return;
    }
    if (plan) {
      const id = `mock_call_${Date.now()}`;
      yield { type: "start" };
      yield { type: "text_delta", text: "text" in plan && plan.text ? plan.text : "I'll use a tool for that." };
      yield { type: "tool_call_start", id, name: plan.name };
      yield { type: "tool_call_end", id, args: plan.args };
      // Hub calls report usage like a real model, so run budgets see them (5.4).
      if (plan.name.startsWith("hub__")) yield { type: "usage", inputTokens: Math.ceil(typed.length / 4), outputTokens: 12 };
      yield { type: "finish", reason: "tool_calls" };
      return;
    }
    const last = [...req.messages].reverse().find((m) => m.role === "user");
    const said = last?.parts.map(words).join(" ").trim() ?? "";
    const images = last?.parts.filter((p) => p.type === "image").length ?? 0;
    const files = (last?.parts ?? []).flatMap((p) => (p.type === "text" && p.text.startsWith(ATTACHMENT_TAG) ? [/name="([^"]*)"/.exec(p.text)?.[1] ?? "file"] : []));
    const att = [images ? `${images} image${images === 1 ? "" : "s"}` : "", files.length ? files.join(", ") : ""].filter(Boolean).join(" and ");
    yield* this.say(`You said: "${said}"${att ? ` and attached ${att}` : ""}. This is the offline mock provider. Add an API key or start Ollama to talk to a real model. Try "list files", "write a note" or "find <text> on the drawings" to see tools (in CLI mode they run as scripts).`, req, said);
  }

  private async *say(reply: string, req: ChatRequest, said = ""): AsyncIterable<StreamEvent> {
    yield { type: "start", responseId: `mock_${Date.now()}` };
    const words = reply.split(/(?<= )/);
    for (const w of words) {
      if (req.signal?.aborted) {
        yield { type: "finish", reason: "error" };
        return;
      }
      if (this.opts.chunkDelayMs) await new Promise((r) => setTimeout(r, this.opts.chunkDelayMs));
      yield { type: "text_delta", text: w };
    }
    yield { type: "usage", inputTokens: Math.ceil(said.length / 4), outputTokens: Math.ceil(reply.length / 4) };
    yield { type: "finish", reason: "stop" };
  }
}
