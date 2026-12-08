# AgentPlus — Vercel migration audit

Date: 7 December 2026
Repository: `skiblackk/AgentPlus-Management-Syste`, branch `main`, head `02088de`
Target project: `agentplussystem` (`prj_OvJY8O52sDTV9KEMW6UsuqnDp44N`, team `agentplusstoreai-5439`)
Production URL: https://agentplussystem.vercel.app

This is a migration audit, not a rebuild. The application code, stack (React + Vite, Express + tRPC, Drizzle on MySQL/TiDB) and database were left in place.

---

## 1. What the migration brought across

| Component | State | Evidence |
| --- | --- | --- |
| GitHub source | Intact, `main` at `02088de` | pushes deploy to production |
| Vercel project | Created, framework `vite`, production branch `main` | project settings |
| Build | Succeeds | deployment `dpl_4689cVPQ…` is `READY` |
| Static client | Served from the CDN | `/` returns the 1.5 kB shell |
| API function | Runs (`/api/health` → `200 {"status":"ok"}`) | live request |
| Domain | `agentplussystem.vercel.app` → this project, verified | project domains |
| Database | Reachable, **data intact** | read-only connection |
| Environment variables | **None — 0 variables** | project env API + runtime behaviour |
| Scheduled jobs | None defined (`crons.definitions: []`); the app registers no `/api/scheduled/*` routes | project settings, `server/_core/app.ts` |
| Vercel Analytics / Speed Insights | Present but not enabled, no client script loaded | project settings |
| Local link file | Pointed at the **old** project id | `.vercel/project.json` |

## 2. Findings

### C1 — Resolved 2026-12-07: production sign-in restored (was missing `DATABASE_URL`)

The project originally had **0 environment variables**, so `POST /api/auth/login` returned `503 {"error":"Sign-in is not configured on this deployment"}` and `/api/platform/config.js` reported `passwordAuth:false` (`passwordAuthEnabled()` is `Boolean(process.env.DATABASE_URL)`). `SESSION_SECRET` was missing too, so no session cookie could be signed. Every authenticated screen was unreachable, including the dashboard, finance, invoices, CRM, HR, research and the admin control room.

Five variables (`DATABASE_URL`, `SESSION_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) are now set for Production and Preview, and deployment `dpl_74meLxCB8xCX8h9WSq9o3jgHZBnc` was promoted. Verified on `https://agentplussystem.vercel.app` afterwards: `passwordAuth:true`, `POST /api/auth/login` with an unknown account answers `401 {"error":"Email or password is incorrect"}` (a real credential check against TiDB, not `503`), `GET /api/health` `200` in 0.7 s, `GET /` `200` with the hashed asset still `immutable`.

One trap found while restoring: the password inside `.env.production.local` had been rotated in TiDB Cloud and answered `ER_ACCESS_DENIED_ERROR`; the current credential was validated against the live database (TiDB 8.0.11-serverless, database `agentsplus`, 3 users) before upload. `SESSION_SECRET` is freshly generated for production — the local `MANUS_JWT_SECRET` is deliberately **not** reused, since it is a development value.

The database itself is healthy: TiDB `gateway01.ap-northeast-1`, 43 tables, schema complete through `0018`, with 3 users, 3 clients, 1 project, 2 documents (USD) and 3 transactions. Nothing was lost; the connection string just never reached the new project.

**Required variables** (set in Vercel → Settings → Environment Variables, Production + Preview):

| Variable | Source | Consequence if missing |
| --- | --- | --- |
| `DATABASE_URL` | the TiDB URL already in `.env.production.local` as `PROD_DATABASE_URL` | sign-in, and every data screen, unavailable |
| `SESSION_SECRET` | a long random string (the previous `MANUS_JWT_SECRET` keeps old cookies valid) | no signed session cookie |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | present in `.env.production.local` | web-push alerts silently skipped |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `INTEGRATION_ENCRYPTION_KEY` | not on this machine | Google Calendar/Drive connector reports “not configured” |
| `GROQ_API_KEY` | the owner's Groq key, set 2026-12-08 (Production + Preview) | AI news desk explanations and research “summarise” report “not configured”. Optional `GROQ_MODEL` (default `openai/gpt-oss-120b`) and `GROQ_BASE_URL`. |
| `OPENAI_API_KEY` (+ `OPENAI_BASE_URL`, `OPENAI_MODEL`) | optional alternative to Groq: any OpenAI-compatible endpoint | the same two features stay dormant |
| `MANUS_API_URL`, `MANUS_API_KEY` | not on this machine | used for text generation only when neither key above is set, and for Manus-hosted storage/maps/voice calls; the deterministic assistant still works |

A helper sits in the working tree at `.local/restore-vercel-env.mjs` (git-ignored) and reads the values from the local env files, generates a session secret if none exists, and posts them to the correct project. It prints only variable names and status codes.

```bash
npx vercel login                 # as agentplusstoreai-5439
node .local/restore-vercel-env.mjs
npx vercel --prod                # env changes need a new deployment
```

The `.vercel/project.json` link has been repointed at `prj_OvJY8O52sDTV9KEMW6UsuqnDp44N`, so the CLI no longer targets the suspended account's project.

### M1 — Migration bookkeeping: migration ledger is behind the schema

`__drizzle_migrations` holds 13 rows (last `0012_message_notifications`) while every table from `0013`–`0018` exists and is in use. The SQL files `0014`–`0018` are also absent from `drizzle/meta/_journal.json`, so `drizzle-kit migrate` would try to replay `0013` (already-applied `CREATE TABLE`) and fail, and `drizzle-kit generate` can regenerate those files.

No runtime impact today. Fixing it means running `scripts/sync-migration-ledger.mjs` against production and adding the missing journal entries — a separate, deliberate change, not done here.

### L1 — Static shell and assets were not cached at the edge

`index.html` is served with `max-age=0, must-revalidate` (correct) but no long-lived rule existed for hashed `/assets/*`. Added below.

### L2 — Crawler exposure

An internal business workspace was indexable. `robots.txt` and an `X-Robots-Tag` header now disallow it, which also removes a class of bot traffic that would otherwise invoke the function.

## 3. Fluid Active CPU audit

The connected account exposes projects, deployments, domains and env metadata, but not usage/billing metrics (team listing returns `403`), so **no CPU-hour figure was obtainable from here and none is claimed**. The findings below are derived from the code and from requests actually observed.

### What was driving invocations

1. **Background inbox polling — the main offender.** `AppShell` polled `business.notifications.list` every 30 s *and* `messages.overview` every 30 s with `refetchIntervalInBackground: true`. A hidden tab therefore kept invoking the function for as long as the laptop stayed open: 2 polls × 2/min = **240 invocations per hour per open tab**, each a full function start plus several SQL queries, with no user present.
2. **Message thread polling.** The Messages page polled the thread every 15 s and the overview again every 30 s (240 + 120 invocations/hour while open).
3. **Navigation refetches.** `QueryClient` used library defaults: no `staleTime`, `refetchOnWindowFocus: true`. Every page visit re-requested `business.session` plus the page's queries, and each return to the tab refetched all of them.
4. **No edge caching for hashed assets**, so repeat visitors revalidated them.

### Changes made

| File | Change |
| --- | --- |
| `client/src/main.tsx` | `staleTime: 60s`, `refetchOnWindowFocus: false`, `retry: 1` as defaults. Writes already invalidate the queries they affect, so totals stay correct after a payment, invoice or client edit. |
| `client/src/business/AppShell.tsx` | Notifications and message counters: 60 s while visible, 5 min while hidden (alerts still reach a laptop reading another app, without the 30 s bill). |
| `client/src/business/pages/Messages.tsx` | Thread 20 s, overview 60 s, visible-tab only. |
| `vercel.json` | `immutable, max-age=1y` for `/assets/*`; `no-store` for `/api/*`; `nosniff`, `SAMEORIGIN`, `Referrer-Policy`, `X-Robots-Tag: noindex` on everything. |
| `client/public/robots.txt` | `Disallow: /` for all crawlers. |

Net effect for an idle tab: **240 → 24 invocations/hour** when hidden, and 120 → 60/hour when visible — a 90% cut in the recurring background load, with the alert feature still working. Navigation no longer re-queries data fetched within the last minute.

### What was checked and deliberately not changed

- **Scheduled work:** there is no cron, no heartbeat registration and no `/api/scheduled/*` handler, so nothing is running unattended. `server/monitor.ts` probes run only when a person opens the Monitor page or presses “Check now”.
- **AI execution:** the assistant only runs on an explicit `ask` mutation; research summarisation is an explicit mutation. No agent runs on page load.
- **Webhooks:** the BKM alert receiver verifies its shared-secret signature and only writes a notification; it is not wired into any loop.
- **Database:** one connection pool per function instance; queries are per-request. No N+1 loop was found on the audited paths.
- **PDF generation** is CPU-heavy (pdf-lib) but is a user-triggered download.

### Monitoring

Fluid Active CPU is visible in **Vercel → the project → Usage → Fluid Active CPU**, with per-function invocation counts and duration under **Observability**. Vercel emails the team owner when included usage approaches its limits; confirm the address under **Settings → Notifications**. On Hobby there is no spend cap, so the practical guard is the invocation profile above: the dashboard shows whether the API function is still being called when nobody is using the app. `/api/health` is a cheap, unauthenticated endpoint usable from any external uptime monitor.

Target: staying under 3 hours of Fluid CPU. With auth restored, the only recurring caller left is a visible tab polling once a minute.

**Re-checked 2026-12-07, after sign-in was restored: the number is still not reachable from a terminal or an API token.** The connected Vercel integration can read and write this project's environment variables, but every usage route refuses on this Hobby team: `POST /v2/observability/query` answers `402 Observability Plus is required… available on Pro and Enterprise plans`, request-log search answers `403`, FOCUS billing charges answer `404 Plan not found` (Hobby has no FOCUS billing), and `GET /v2/teams` answers `403`. The metric names and scope are otherwise correct — `vercel.function_invocation.count`, `.function_cpu_time_ms` and `.function_duration_ms` are all accepted — so the block is the plan, not the query. Reading Fluid Active CPU therefore needs the signed-in dashboard session (Vercel → the project → Usage → Fluid Active CPU); nothing on this machine can substitute for it. This entry records the attempt so it is not repeated blindly.

### Measured 2026-12-07

Local measurements against the built function (`dist/vercel-api.mjs`, Node 26 on this machine), not figures from Vercel's meter — see the note above for why the meter is unreadable here.

| What | CPU | How it was measured |
| --- | --- | --- |
| Module initialisation (cold start) | 329–422 ms, best of five: **343 ms** | `process.cpuUsage()` around `import("dist/vercel-api.mjs")`, five fresh processes per variant |
| `GET /api/health` | **0.52 ms** per request | 300 keep-alive requests through the exported Vercel handler |
| `GET /api/platform/config.js` | **0.42 ms** per request | 300 requests |
| tRPC query, signed out | **1.14 ms** per request | `GET /api/trpc/business.session` ×300 |
| tRPC mutation, small JSON body | **1.64 ms** per request | `POST /api/trpc/business.notifications.markRead` ×200 |

What that means for the 3-hour allowance: at roughly 2 ms of CPU per invocation, 3 hours (10,800,000 ms) is on the order of five million invocations. The polling profile above — 24 invocations an hour with the tab hidden, ~120 with it visible — is a rounding error against that. The bigger per-event cost is a cold start at ~0.34 s, which is why the API ships as one bundled file rather than resolving `node_modules` at runtime; an earlier A/B with externals was measurably *slower* (656–719 ms) because requiring those packages at runtime costs more than parsing the bundle.

Bundle composition (esbuild metafile on the 5.5 MB output): pdf-lib ~0.99 MB, iconv-lite encoding tables ~0.7 MB (two copies, both wrapped so their bodies only run if that encoding is used), `mime-db` 0.21 MB, mysql2 error strings 0.20 MB, aws-ssl-profiles 0.17 MB. pdf-lib is the only deferrable one, and deferring it would mean restructuring `server/documentsPdf.ts`, whose colours are `rgb(...)` constants evaluated at module scope. That trade (a cold-start saving against a real risk of breaking every PDF's colours) was deliberately not made.

One per-request waste was found and fixed: `express.json` copied **every** request body into a UTF-8 string so the BKM receiver could sign the raw bytes — a copy no other route read, and a second retained copy of any large upload. The raw capture now happens only for `/api/bkm/alerts`. No server-side timers exist: the three `setTimeout` calls in the codebase are per-request (a race guard, a probe timeout, a retry backoff).

## 4. Verification performed

| Check | Command | Result |
| --- | --- | --- |
| Types | `node node_modules/typescript/bin/tsc --noEmit` | exit 0 |
| Unit tests | `node node_modules/vitest/vitest.mjs run` | 12 files, 85 tests passed |
| Client build | `vite build --outDir ../public --emptyOutDir` | exit 0 (existing >500 kB chunk warning) |
| Function bundle | `node scripts/build-vercel-api.mjs` | exit 0, `dist/vercel-api.mjs` 5.4 MB |
| Live API, local | `.local/e2e-autopick.mjs` | 8/8 passed |
| Live API, local | `.local/e2e-currency-summary.mjs` | 16/16 passed |
| Production health | `GET /api/health` | `200 {"status":"ok"}` |
| Production sign-in | `POST /api/auth/login` (non-existent account) | `401` — credentials checked against TiDB (C1 resolved) |
| Production shell | `GET /` | `200`, 1,548-byte SPA shell |

Not verified: signing in with a real account and the authenticated journeys behind it (dashboard, invoices, PDF generation, reports), because that needs the owner's production password. No browser click-through was performed; the UI changes are compile- and build-verified only.

## 5. Ordered next steps

1. ~~Add `DATABASE_URL` and `SESSION_SECRET` (plus the VAPID trio) to the Vercel project, then redeploy.~~ Done 2026-12-07.
2. Re-run the sign-in and journey checks on production.
3. Add the Google OAuth pair + redirect URI + encryption key to restore the Integrations screen. ~~AI text generation~~ Done 2026-12-08: `GROQ_API_KEY` drives the news desk and research summariser; `MANUS_API_URL`/`MANUS_API_KEY` are still needed only for Manus-hosted storage, maps, image and voice calls.
4. Repair migration ledger/journal drift (`0013`–`0018`) before the next schema change.
5. Optional: route-level code splitting to cut the >500 kB initial bundle.
