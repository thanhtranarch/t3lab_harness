import { CODE_RUN_TOOL, CODE_SEARCH_TOOL } from "@t3lab/protocol";
import { splitBlocks } from "../core/clipboard";
import { fmtTokens } from "../core/context";
import type { ThreadTool } from "../core/thread";
import { useT } from "../i18n";

/** An answer of a run asked in CLI mode: it gets the terminal rendering (a Visual one keeps the rich one). */
export const isCliAnswer = (m: { role: string; runId?: string | undefined }, leanRuns: ReadonlySet<string>): boolean => m.role === "assistant" && !!m.runId && leanRuns.has(m.runId);

/**
 * The tool steps of a CLI run as terminal lines: `server.name` of each call, and for a Code Mode
 * script (harness__code_run) the calls the script made.
 */
export function cliSteps(tools: (ThreadTool | undefined)[], all: Record<string, ThreadTool>): string[] {
  const name = (x: ThreadTool) => (x.server ? `${x.server}.${x.name}` : x.name);
  return tools.flatMap((x) => {
    // A call a script made is listed under its script; looking up tool signatures is not a step.
    if (!x || x.parentCallId || x.toolId === CODE_SEARCH_TOOL) return [];
    if (x.toolId !== CODE_RUN_TOOL) return [name(x)];
    const kids = (x.children ?? []).map((id) => all[id]).filter((k): k is ThreadTool => !!k);
    return kids.length ? kids.map(name) : [name(x)];
  });
}

/**
 * An answer asked in CLI mode (W.2.1, CX03): terminal output in a quiet panel, monospace, with a
 * "CLI" label and the run's tokens, the script steps as `$` lines, and code as commands. A Visual
 * answer keeps the rich rendering and has no label.
 */
export function CliAnswer({ text, steps = [], tokens }: { text: string; steps?: string[]; tokens?: number }) {
  const t = useT();
  const blocks = splitBlocks(text);
  return (
    <div className="cli-answer" role="group" aria-label={t("composer.cliAnswer")}>
      <div className="cli-head">
        <span className="cli-label"><i className="codicon codicon-terminal" aria-hidden="true" /> {t("chat.viewCli")}</span>
        {tokens !== undefined && tokens > 0 && <span className="t3-data cli-tokens">{t("composer.cliTokens", { tokens: fmtTokens(tokens) })}</span>}
      </div>
      {steps.length > 0 && (
        <ul className="cli-steps" aria-label={t("composer.cliSteps")}>
          {steps.map((s, i) => <li key={`${i}:${s}`}><span className="cli-prompt" aria-hidden="true">$ </span>{s}</li>)}
        </ul>
      )}
      <div className="cli-out">
        {blocks.map((b, i) => b.kind === "code" ? (
          <pre key={i} className="cli-cmd">{b.code.split("\n").map((l, j) => <span key={j} className="cli-line"><span className="cli-prompt" aria-hidden="true">{j === 0 ? "$ " : "  "}</span>{l}{"\n"}</span>)}</pre>
        ) : (
          <pre key={i} className="cli-text">{b.kind === "table" ? b.markdown : b.text}</pre>
        ))}
      </div>
    </div>
  );
}
