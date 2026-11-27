// A stand-in for npm's npm-cli.js in the catalogue install tests: `ci ... --prefix <dir>` reads
// <dir>/package-lock.json and "installs" its top package as a bin that starts the demo MCP server.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const args = process.argv.slice(2);
if (process.env.FAKE_NPM_LOG) appendFileSync(process.env.FAKE_NPM_LOG, `${JSON.stringify({ args, cache: process.env.npm_config_cache })}\n`);
if (args[0] !== "ci" || !args.includes("--ignore-scripts")) {
  console.error("fake npm: expected ci --ignore-scripts");
  process.exit(2);
}
const dir = args[args.indexOf("--prefix") + 1];
const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
const [name] = Object.keys(pkg.dependencies);
const entry = lock.packages[`node_modules/${name}`];
const root = join(dir, "node_modules", ...name.split("/"));
mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(join(root, "package.json"), JSON.stringify({ name, version: process.env.FAKE_NPM_VERSION ?? entry.version }));
const demo = pathToFileURL(fileURLToPath(new URL("./demo-mcp-server.mjs", import.meta.url))).href;
mkdirSync(dirname(join(root, "dist", "index.js")), { recursive: true });
writeFileSync(join(root, "dist", "index.js"), `await import(${JSON.stringify(demo)});\n`);
