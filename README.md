# AgentPlus Management System

Internal business workspace for AgentPlus: clients, projects, payments, invoices, service pricing and reports in one place.

React + Vite client, Express + tRPC API, Drizzle ORM on MySQL.

## Running locally

```bash
pnpm install
pnpm dev            # http://127.0.0.1:3000
```

- `pnpm check` / `pnpm test`: types and application tests.
- `pnpm db:migrate`: apply checked-in migrations. `pnpm db:push`: generate and apply new schema changes.
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` with `dist/public/`.

## Configuration

Set these in `.env` locally and in the hosting provider's environment for a deployment:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | MySQL connection string (`mysql://user:pass@host:port/database`). |
| `SESSION_SECRET` | Signs the session cookie. Use a long random string. |
| `OWNER_EMAIL` | The single account allowed to sign in. |
| `OWNER_PASSWORD_HASH` | `scrypt$<salt>$<hash>` from `node scripts/hash-password.mjs "<password>"`. |
| `LOCAL_DEV_AUTH` | Set to `1` to enable the local-only sign-in button (never in production). |
| `PORT` | Port for the local server (default 3000). |

Sign-in is the application's own email + password form. The configured owner is granted the workspace `owner` role on login; every other authorization rule comes from workspace membership roles in the database.

## Deploying

The app deploys as one Serverless Function plus static assets:

- `api/[...all].ts` exports the Express app for every `/api/*` request.
- `pnpm run build:vercel` builds the client into `public/`, which the CDN serves.
- `vercel.json` sets the build command, the output directory and the SPA fallback to `index.html`.

Set `DATABASE_URL`, `SESSION_SECRET`, `OWNER_EMAIL` and `OWNER_PASSWORD_HASH` on the project before the first deploy, and make sure the MySQL host accepts TLS connections from the internet.
