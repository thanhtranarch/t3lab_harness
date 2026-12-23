/** Shared by the web build scripts (build-docs.mjs, build-site.mjs, build-web.mjs). */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The output folder: the script's first argument, or `fallback` (a path in the repository).
 * An argument that starts with "-" is an option, not a folder name (`--help` once made a folder
 * with that name): --help and -h print the usage, any other one is an error. Both end the process.
 */
export function outDirArg(script, fallback) {
  const arg = process.argv[2];
  if (arg?.startsWith("-")) {
    const help = arg === "--help" || arg === "-h";
    const usage = `Usage: node scripts/${script} [output folder]   (default: ${fallback})`;
    if (help) console.log(usage);
    else console.error(`Unknown option: ${arg}\n${usage}`);
    process.exit(help ? 0 : 1);
  }
  return arg ? resolve(arg) : join(repo, fallback);
}
