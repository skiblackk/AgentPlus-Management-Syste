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
| `LOCAL_DEV_AUTH` | Set to `1` to enable the local-only sign-in button (never in production). |
| `PORT` | Port for the local server (default 3000). |

## Accounts

People create their own accounts on the sign-in page with an email and password; accounts and password hashes live in the `users` table.

- **The first account created is the administrator**: it becomes the workspace `owner` and gets the `admin` role.
- **Every account created afterwards joins as `staff`**. The administrator changes roles in the app's Team screen; the role then governs access to finance, CRM, projects, team and catalogue.
- An existing user row that has no password yet (for example from the older owner-only sign-in) is claimed by the first account that signs up with that email, so its workspace history stays linked.

Passwords are hashed with scrypt and a per-account salt. Sign-in and sign-up are rate limited per instance.

## Deploying

The app deploys as one Serverless Function plus static assets:

- `api/[...all].ts` exports the Express app for every `/api/*` request.
- `pnpm run build:vercel` builds the client into `public/`, which the CDN serves.
- `vercel.json` sets the build command, the output directory and the SPA fallback to `index.html`.

Set `DATABASE_URL` and `SESSION_SECRET` on the project before the first deploy, and make sure the MySQL host accepts TLS connections from the internet. The first account created on the deployed site becomes the administrator, so sign up yourself before sharing the URL with the team.
