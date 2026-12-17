import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type UserConfig } from "vite";
import { catalogueParts } from "./i18nSplit";
import { collect, noticesJson } from "../../scripts/third-party.mjs";

const NOTICES = "third-party-licenses.json";

/** Settings → About → Licences: the licence list, made from node_modules and the repo at build time (scripts/third-party.mjs). */
function thirdPartyLicenses(): Plugin {
  const json = () => JSON.stringify(noticesJson(collect()));
  return {
    name: "t3lab-third-party-licenses",
    configureServer(server) {
      server.middlewares.use(`/${NOTICES}`, (_req, res) => {
        res.setHeader("content-type", "application/json");
        res.end(json());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: NOTICES, source: json() });
    },
  };
}

/**
 * The protocol package declares its zod schemas as top-level `export const X = z...` calls, which the
 * bundler must keep even when nothing uses them: the whole schema set (about 50 KiB gzip) then lands
 * in the start-up chunk. Marking those calls pure lets a build keep only the schemas the UI reads.
 */
function protocolSchemasArePure(): Plugin {
  return {
    name: "t3lab-protocol-schemas-pure",
    enforce: "pre",
    transform(code, id) {
      if (!/packages\/protocol\/dist\/[^/]+\.js$/.test(id.split("?")[0]!)) return null;
      let out = code.replace(/^((?:export )?const \w+ = )(?=z\b|\w+Schema\b|Object\.keys\(\w+Schema\.shape\))/gm, "$1/*#__PURE__*/ ");
      // A table of schemas (`export const RequestSchemas = { ... };`) is a call-free literal around calls: wrap it too.
      out = out.replace(/^((?:export )?const \w+ = )(\{(?:\n[\s\S]*?\n|[^\n]*)\});$/gm, (whole, head: string, literal: string) =>
        /\bz\s*\./.test(literal) ? `${head}/*#__PURE__*/ (() => (${literal}))();` : whole);
      return out === code ? null : { code: out, map: null };
    },
  };
}

/**
 * The web build (VITE_DEMO=1, Cloudflare) gets a build id: the page knows its own (VITE_BUILD_ID) and
 * `version.json` holds the newest, so the web shell can offer a reload after a deploy
 * (roadmap/ws-web-shell.md). The desktop app's build has neither.
 */
function webBuildId(): Plugin {
  const web = process.env.VITE_DEMO === "1";
  if (web && !process.env.VITE_BUILD_ID) process.env.VITE_BUILD_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    name: "t3lab-web-build-id",
    generateBundle() {
      if (web) this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build: process.env.VITE_BUILD_ID }) });
    },
  };
}

// Tauri expects a fixed dev port and serves the built files from ../dist.
const config = {
  plugins: [webBuildId(), react(), thirdPartyLicenses(), protocolSchemasArePure(), catalogueParts()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, host: "127.0.0.1" },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022", outDir: "dist", sourcemap: true, manifest: true,
  },
  test: { setupFiles: ["./src/i18n/testSetup.ts"] },
} satisfies UserConfig & { test: { setupFiles: string[] } };

export default defineConfig(config);
