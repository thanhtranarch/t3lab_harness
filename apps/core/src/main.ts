#!/usr/bin/env node
// The entry point is small on purpose: it turns on the V8 compile cache, then loads the Core (start.ts).
// Loaded before the cache is on, the Core's own code would be compiled again on every start (roadmap O04).
// In the installed app the build puts the Core in core.mjs next to this file (scripts/package-resources.mjs).
import { enableCompileCache, flushCompileCacheSoon } from "./compileCache.js";

if (enableCompileCache(process.env.T3_DATA_DIR)) flushCompileCacheSoon();
await import("./start.js");
