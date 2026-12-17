/**
 * The environment of a child process (an external agent, an MCP server, a worker, a user
 * tool): the parent's environment without anything that looks like a secret. What a child needs
 * on purpose (the Core token of the `t3lab hub` relay, say) goes in `extra`, by name.
 */

/** Variable names that hold keys, tokens or passwords. */
export const SECRET_ENV = /_API_KEY$|_TOKEN$|_SECRET$|_PASSWORD$|^T3_SERVER_KEY_|^T3_CLOUD_|^T3_A2A_KEY_|^T3_TOOL_KEY_|^T3_TEAMS_HOOK_|^T3_TEAMS_OUT_|^T3_MCP_OAUTH_|^APS_/i;

/**
 * Copy of `base` without secret-looking variables, plus `extra` as given. `T3_CORE_TOKEN` is
 * a secret by name, so it reaches a child only through `extra`.
 */
export function childEnv(base: NodeJS.ProcessEnv, extra?: Record<string, string>): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || SECRET_ENV.test(name)) continue;
    out[name] = value;
  }
  if (extra) for (const [name, value] of Object.entries(extra)) out[name] = value;
  return out;
}
