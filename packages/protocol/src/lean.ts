/**
 * CLI mode (per chat): for work that needs no visual review. The agent answers in short plain
 * text, without UI blocks, tables or preamble, and the harness sends fewer tokens: only the
 * tools of the task's kind are offered (the model can ask for the rest with harness__more_tools),
 * long tool results are cut harder (it can read on with harness__read_result) and older turns are
 * summarised sooner. The reasoning level stays as the user set it, and nothing is out of reach,
 * so the model still understands the task as well as in the normal mode.
 *
 * With Code Mode on (the default; Settings or the IT policy can turn it off), the native agent
 * also runs its tools from scripts (codeMode.ts): the model gets two harness tools instead of
 * every tool, and tool results stay in the script unless it prints them. Code Mode is off for
 * "Answer only from sources" questions, which must read the cited passages themselves.
 */
import type { AutoSavers } from "./autoModel.js";

/** Token savers of a CLI mode run of the native agent (tighter than Auto's defaults). */
export const LEAN_SAVERS: AutoSavers = {
  narrowTools: true,
  trimToolResultChars: 2500,
  compactAtTokens: 12_000,
  keepRecent: 4,
};

/** Characters harness__read_result returns per call in CLI mode. */
export const LEAN_READ_CHARS = 4000;

export const LEAN_INSTRUCTIONS = `CLI mode is on: the user does not need a visual review, only the result.
- Answer in short plain text, like a command-line tool. No greeting, no preamble, no restating the question, no closing summary.
- No markdown tables, no headings, no t3ui blocks, no emoji. Use short "key: value" lines or a plain list when there are several items.
- Keep every id, number, path, sheet number and unit exactly as the tools returned them; never round or drop them to be shorter.
- Call tools with narrow arguments (filters, fields, limits) so results stay small. Do not call a tool again for data you already have.
- If something failed or is uncertain, say so in one line. Ask only when you cannot go on without an answer.`;

/** The text an external agent gets in front of the user's question. */
export const LEAN_PROMPT_FOR_AGENTS = LEAN_INSTRUCTIONS;
