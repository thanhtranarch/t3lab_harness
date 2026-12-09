# Appendix R — Move the web preview and product site from Vercel to Cloudflare

Status: **plan only** (2026-12-09). Nothing is built yet. Cards R01–R08 (R.6), owner questions
QR1–QR4 (R.7).

## R.1 What "the web" is today

One Vercel project, root directory `apps/desktop`, config in `apps/desktop/vercel.json`:

| Piece | Path on the host | Built from |
|---|---|---|
| Product site (EN/VI, one page) | `/site/` | `apps/site/` + `design/design-system/tokens.css` via `scripts/build-site.mjs` |
| Demo of the app on sample data | `/?demo=1` | `apps/desktop` with `VITE_DEMO=1` (Vite, output `dist`) |
| UI preview (pairing screen, no Core) | `/` with any other path → `index.html` | same build |

Vercel rules that must survive the move:

1. **Build:** `pnpm install --frozen-lockfile` at the repo root, then
   `pnpm --filter @t3lab/protocol build && VITE_DEMO=1 pnpm --filter @t3lab/desktop build && node scripts/build-site.mjs apps/desktop/dist/site`.
2. **SPA fallback:** every path except `assets/`, `site/`, `sw.js`, `manifest.webmanifest`,
   `icons/` serves `index.html`.
3. **Headers on every response:** `X-Robots-Tag: noindex`, `X-Content-Type-Options: nosniff`,
   `Referrer-Policy: no-referrer`.
4. **Redirect:** `/` **without** the `demo` query → `/site/` (302). `/` with `?demo=…` stays.
5. **Preview per branch:** each pushed branch gets its own URL (T59).

Not in scope: the release downloads. They are on GitHub Releases (Appendix V); the older R2 design
in `docs/release.md` stays as it is.

## R.2 Which Cloudflare product

| Option | Fit | Verdict |
|---|---|---|
| **Workers + Static Assets** (`wrangler.jsonc` with `assets`) | Cloudflare's recommended path for new static/SPA sites; static requests are free; supports `_headers`, `_redirects`, SPA fallback, and a small Worker script for rules that files cannot express; Git builds ("Workers Builds") with a preview URL per branch | **Chosen** |
| Pages | Works too, but Cloudflare now points new projects to Workers; same `_headers`/`_redirects` | Fallback if R01 finds a blocker |
| R2 bucket + custom domain | No SPA fallback, no query redirect, no branch previews | No |

Fits QX1 (no money): the Workers free plan covers this traffic. A custom domain needs a domain
the owner already has on Cloudflare (QR1); otherwise use `<name>.<account>.workers.dev`.
**[TO VERIFY in R01]:** free-plan build minutes per month and preview URL limits; read the current
pricing page, do not trust this note.

## R.3 Mapping each Vercel rule

| Vercel rule | Cloudflare | Notes |
|---|---|---|
| Build command | Workers Builds: root directory = repo root, build command = the same chain, deploy command = `npx wrangler deploy` (production) / `npx wrangler versions upload` (other branches) | pnpm version from `packageManager` in `package.json` |
| `outputDirectory: dist` | `assets.directory: "./apps/desktop/dist"` | |
| SPA rewrite | `assets.not_found_handling: "single-page-application"` | Real files (`/assets/…`, `/site/`, `sw.js`, `icons/`) are served first, so the exclusion list is no longer needed. A missing `/assets/x.js` would get `index.html`, not 404 **[TO VERIFY]**: Cloudflare may apply SPA fallback only to navigation requests |
| `/site/` → `site/index.html` | `assets.html_handling: "auto-trailing-slash"` (default) | |
| Headers | `_headers` file at the root of `dist`: `/*` with the three headers | Write it in the build step (R02), **not** in `apps/desktop/public/`, so release builds of the app (`resources/ui`, served by the Core) do not get it |
| Redirect `/` without `?demo` | `_redirects` cannot match on a query → a 10-line Worker with `run_worker_first: ["/"]` | See R.4 |
| Branch previews | Workers Builds "non-production branch builds" → preview URL per version/branch | Check in R01 that the URL is stable per branch (alias), as on Vercel |

## R.4 Files to add (sketch)

`wrangler.jsonc` (repo root, so Workers Builds runs from the workspace root):

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "t3lab-harness-web",
  "main": "apps/desktop/cloudflare/worker.ts",
  "compatibility_date": "2026-12-01",
  "assets": {
    "directory": "./apps/desktop/dist",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/"]
  },
  "preview_urls": true
}
```

`apps/desktop/cloudflare/worker.ts`:

```ts
interface Env { ASSETS: { fetch(req: Request): Promise<Response> } }

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // Same as the Vercel redirect: "/" without ?demo opens the product site.
    if (url.pathname === "/" && !url.searchParams.has("demo")) {
      return Response.redirect(new URL("/site/", url).toString(), 302);
    }
    return env.ASSETS.fetch(req);
  },
};
```

The response from the Worker path does not get `_headers` applied **[TO VERIFY]**; if so, the
Worker adds the three headers to the redirect itself.

`scripts/build-site.mjs` (or a new `scripts/build-web.mjs`) also writes `dist/_headers`:

```
/*
  X-Robots-Tag: noindex
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
```

## R.5 Migration order (no downtime)

1. Build on Cloudflare **next to** Vercel; Vercel stays live.
2. Compare both hosts with one script (R05): same status, headers and redirect for `/`, `/?demo=1`,
   `/site/`, `/some/deep/link`, `/sw.js`, a hashed asset, a missing asset.
3. Switch links (README, docs, site) to the Cloudflare address.
4. After one week with no problems: pause Vercel (`git.deploymentEnabled: false`), then delete
   `apps/desktop/vercel.json` and the Vercel project (owner, QR4).

Rollback at any step before 4: links point back to Vercel; nothing on Vercel was changed.

## R.6 Cards

| Id | Task | Tier | Depends on | Done when |
|---|---|---|---|---|
| R01 | Spike: check the **[TO VERIFY]** items (free limits, SPA fallback on non-navigation, headers on Worker responses, stable branch preview URL) against current Cloudflare docs; write results here | sonnet | — | Each item marked verified or changed |
| R02 | Build step writes `dist/_headers`; keep it out of release builds | haiku | — | `pnpm build` for release has no `_headers`; the web build has it |
| R03 | Add `wrangler.jsonc` and `apps/desktop/cloudflare/worker.ts`; `wrangler` as a dev dependency at the root; a unit test for the redirect rule | sonnet | R01 | `npx wrangler dev` serves `/` → `/site/`, `/?demo=1` → app, deep link → app |
| R04 | Owner: create the Cloudflare account/Worker, connect the GitHub repo in Workers Builds, set root, build and deploy commands | owner | R03 | First production and branch preview deploys are green |
| R05 | `scripts/check-web-host.mjs <base-url>`: the checks of R.5 step 2; run against Vercel and Cloudflare | sonnet | R03 | Same output for both hosts |
| R06 | Custom domain (only if QR1 = yes) | owner | R04 | Domain serves the site over HTTPS |
| R07 | Docs: `docs/features.md` ("UI preview on Vercel" → Cloudflare), site comment in `scripts/build-site.mjs`, README links | haiku | R05 | No "Vercel" left except history (CHANGELOG, done.md) |
| R08 | Remove Vercel: pause, then delete `apps/desktop/vercel.json` | haiku | R07, QR4 | File gone; owner deleted the Vercel project |

## R.7 Questions for the owner

| # | Question | Default if no answer |
|---|---|---|
| QR1 | Use your own domain on Cloudflare, or the free `*.workers.dev` address? | `workers.dev` (no cost, QX1) |
| QR2 | Keep `X-Robots-Tag: noindex` on the product site, or let search engines index `/site/`? | Keep `noindex` (same as now) |
| QR3 | Builds by Cloudflare (Workers Builds, no secrets in GitHub) or by GitHub Actions with `wrangler-action` (needs an API token secret)? | Workers Builds |
| QR4 | How long to keep Vercel running in parallel before deleting it? | One week |
