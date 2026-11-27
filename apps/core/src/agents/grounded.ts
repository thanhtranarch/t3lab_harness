/**
 * "Answer only from sources" (Knowledge 3), per chat. The native agent gets these rules in
 * its system instructions, searches the knowledge bases before its first model turn, and
 * answers "Not found in the sources." without a model call when nothing passed the score
 * floors. External ACP agents get the same rules as text in the prompt; the harness cannot
 * force their search or check their answer.
 */

export const KNOWLEDGE_SEARCH_TOOL = "knowledge__search";
export const NOT_FOUND_TEXT = "Not found in the sources.";

export const GROUNDED_INSTRUCTIONS = `"Answer only from sources" is on for this question.
- Answer only with facts from the passages that knowledge search returned in this chat. Do not add facts from your own knowledge, and do not guess.
- Put the passage marker right after each sentence that uses it, e.g. "The corridor must be at least 2.6 m high [1]." Use only markers that appear in the search results; never invent one.
- If the passages do not answer the question, reply with exactly "${NOT_FOUND_TEXT}" and then one sentence on what was searched.
- You may search again with other words before you answer.`;

/** The text an external agent gets in front of the user's question. */
export const GROUNDED_PROMPT_FOR_AGENTS = `${GROUNDED_INSTRUCTIONS}
Search with the harness tool knowledge.search (through the t3lab CLI: \`t3lab call knowledge.search query="…"\`). Its passages are numbered [1], [2]…; cite those numbers.`;

/** The answer when the forced search found nothing above the floors: the queries tried, so the user can rephrase. */
export function notFoundAnswer(queries: string[]): string {
  const q = queries.length ? ` Searched for: ${queries.map((x) => `"${x}"`).join("; ")}.` : "";
  return `${NOT_FOUND_TEXT}${q} Try other words, or add the document that answers it to a knowledge base.`;
}
