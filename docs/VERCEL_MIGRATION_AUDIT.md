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

### C1 — Critical: production cannot sign anyone in (missing `DATABASE_URL`)

`POST /api/auth/login` returns `503 {"error":"Sign-in is not configured on this deployment"}`, and `/api/platform/config.js` reports `passwordAuth:false`. `passwordAuthEnabled()` is `Boolean(process.env.DATABASE_URL)`, so this is direct proof the variable is absent. `SESSION_SECRET` is missing too (`ENV.cookieSecret` would be empty, so no session cookie can be signed). Every authenticated screen is therefore unreachable, including the dashboard, finance, invoices, CRM, HR, research and the admin control room.

The database itself is healthy: TiDB `gateway01.ap-northeast-1`, 43 tables, schema complete through `0018`, with 3 users, 3 clients, 1 project, 2 documents (USD) and 3 transactions. Nothing was lost; the connection string just never reached the new project.

**Required variables** (set in Vercel → Settings → Environment Variables, Production + Preview):

| Variable | Source | Consequence if missing |
| --- | --- | --- |
| `DATABASE_URL` | the TiDB URL already in `.env.production.local` as `PROD_DATABASE_URL` | sign-in, and every data screen, unavailable |
| `SESSION_SECRET` | a long random string (the previous `MANUS_JWT_SECRET` keeps old cookies valid) | no signed session cookie |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | present in `.env.production.local` | web-push alerts silently skipped |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `INTEGRATION_ENCRYPTION_KEY` | not on this machine | Google Calendar/Drive connector reports “not configured” |
| `MANUS_API_URL`, `MANUS_API_KEY` | not on this machine | research “summarise” (LLM) and any Manus-hosted storage/maps/voice calls unavailable; the deterministic assistant still works |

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
| Production sign-in | `POST /api/auth/login` (non-existent account) | `503` — missing `DATABASE_URL` (finding C1) |
| Production shell | `GET /` | `200`, 1,548-byte SPA shell |

Not verified: production sign-in, dashboard, invoices, PDF generation and every other authenticated journey, because the deployment has no database or session secret. No browser click-through was performed; the UI changes are compile- and build-verified only.

## 5. Ordered next steps

1. Add `DATABASE_URL` and `SESSION_SECRET` (plus the VAPID trio) to the Vercel project, then redeploy.
2. Re-run the sign-in and journey checks on production.
3. Add the Google OAuth pair + redirect URI + encryption key to restore the Integrations screen; add `MANUS_API_URL`/`MANUS_API_KEY` only if research summarisation is needed.
4. Repair migration ledger/journal drift (`0013`–`0018`) before the next schema change.
5. Optional: route-level code splitting to cut the >500 kB initial bundle.
