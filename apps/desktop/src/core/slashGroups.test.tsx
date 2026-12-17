import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ComposerMenu, ComposerHelp } from "../views/ComposerParts";
import { COMMANDS, commandName, commandsFor, filterCommands, parseCommand } from "./composer";

/** CX07: the slash menu in three groups, /each /compare /lead, and the old commands still work. */
describe("slash commands (CX07)", () => {
  it("are in three groups in menu order: Chat, Agents, Work", () => {
    const shown = filterCommands("", commandsFor(true));
    const groups = shown.map((c) => c.group);
    expect([...new Set(groups)]).toEqual(["chat", "agents", "work"]);
    // Each group in one run (sorted, not mixed).
    expect(groups).toEqual([...groups].sort((a, b) => ["chat", "agents", "work"].indexOf(a) - ["chat", "agents", "work"].indexOf(b)));
    expect(shown.filter((c) => c.group === "agents").map((c) => c.name)).toEqual(["each", "compare", "lead", "pipeline", "handoff", "group"]);
    const html = renderToStaticMarkup(<ComposerMenu id="m" items={shown.map((command) => ({ kind: "command" as const, command }))} index={0} onPick={() => {}} onHover={() => {}} />);
    const heads = [...html.matchAll(/class="cmenu-group" role="presentation">([^<]+)</g)].map((m) => m[1]);
    expect(heads).toEqual(["Chat", "Agents", "Work"]);
  });

  it("keeps /parallel and /team as aliases of /compare and /lead; no Vietnamese aliases (QCX8)", () => {
    expect(commandName(parseCommand("/parallel check the doors")!.command)).toBe("compare");
    expect(parseCommand("/parallel check the doors")!.arg).toBe("check the doors");
    expect(commandName(parseCommand("/team Facade")!.command)).toBe("lead");
    expect(commandName(parseCommand("/compare x")!.command)).toBe("compare");
    for (const old of ["/pipeline walls", "/handoff", "/recipe", "/plan", "/search doors", "/new", "/stop"]) expect(parseCommand(old)).toBeDefined();
    expect(parseCommand("/group walls", commandsFor(true))?.command.name).toBe("group");
    expect(parseCommand("/so-sanh x")).toBeUndefined();
    expect(COMMANDS.every((c) => /^[a-z]+$/.test(c.name))).toBe(true);
  });

  it("the help lists the new commands", () => {
    const html = renderToStaticMarkup(<ComposerHelp commands={commandsFor(false)} onClose={() => {}} />);
    for (const s of ["/each", "/compare", "/lead [team]"]) expect(html).toContain(s);
  });

  it("ChatView sets the bar's mode for /each, /compare, /lead and /pipeline with agents on the bar, and adds @agent as a chip for one message", () => {
    const src = readFileSync(fileURLToPath(new URL("../views/ChatView.tsx", import.meta.url)), "utf8");
    for (const s of ['case "each":\n        return barMode("each");', 'case "compare":\n        return barMode("compare");', 'return barMode("lead")', 'return barMode("pipeline")', "addAgent: addOnce", "once: true"]) expect(src).toContain(s);
  });
});
