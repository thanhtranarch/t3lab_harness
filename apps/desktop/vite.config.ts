import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type UserConfig } from "vite";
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

// Tauri expects a fixed dev port and serves the built files from ../dist.
const config = {
  plugins: [react(), thirdPartyLicenses()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, host: "127.0.0.1" },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: { target: "es2022", outDir: "dist", sourcemap: true, manifest: true },
  test: { setupFiles: ["./src/i18n/testSetup.ts"] },
} satisfies UserConfig & { test: { setupFiles: string[] } };

export default defineConfig(config);
