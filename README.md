# AgentPlus Management System

Internal business workspace for AgentPlus: clients, projects, payments, invoices, service pricing, reports, team messages, and integrations in one place.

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
| `GOOGLE_CLIENT_ID` | Google OAuth web-client ID for the read-only Calendar + Drive connector. |
| `GOOGLE_CLIENT_SECRET` | Server-only Google OAuth client secret. Never use a `VITE_` prefix. |
| `GOOGLE_REDIRECT_URI` | Exact callback URL: `https://<your-domain>/api/integrations/google/callback` (also add `http://localhost:3000/api/integrations/google/callback` for local development). |
| `INTEGRATION_ENCRYPTION_KEY` | Long random server-only secret (at least 32 characters) used to encrypt Google refresh/access tokens at rest. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Web-push keys for notifications that reach a phone or laptop while AgentPlus is closed. Push is skipped when they are unset. |
| `GROQ_API_KEY` | Simplest way to switch on AI text: the AI news desk explanations and the research summariser. Optional `GROQ_MODEL` (default `openai/gpt-oss-120b`, which Groq retires per account, so set it if the default is unavailable) and `GROQ_BASE_URL`. |
| `OPENAI_API_KEY` | Any OpenAI-compatible endpoint instead of Groq: set `OPENAI_BASE_URL` (default `https://api.openai.com/v1`, and it must include the version path) and `OPENAI_MODEL` (default `gpt-4o-mini`). |
| `VERCEL_TOKEN` | Vercel access token for the project monitor's deployment status. Server-only, never use a `VITE_` prefix. Optional `VERCEL_TEAM_ID` when the token belongs to a full account that must target a team. Without it the monitor says "Not connected". |
| `BKM_BRIDGE_KEY` | BKM bridge key (`bkm_brg_…`) for the partner link to BKM. Lets AgentPlus read BKM's ranked diagnostics. Optional `BKM_BASE_URL` (default `https://bkm-ug2g.vercel.app`). |
| `MANUS_API_URL` / `MANUS_API_KEY` | The Manus platform, used for text generation when neither key above is set, and for Manus-hosted storage, maps, image or voice calls. The deterministic assistant does not need any of these. |

## Accounts

People create their own accounts on the sign-in page with an email and password; accounts and password hashes live in the `users` table.

- **The first account created is the administrator**: it becomes the workspace `owner` and gets the `admin` role.
- **Every account created afterwards joins as `staff`**. The administrator changes roles in the app's Team screen; the role then governs access to finance, CRM, projects, team and catalogue.
- An existing user row that has no password yet (for example from the older owner-only sign-in) is claimed by the first account that signs up with that email, so its workspace history stays linked.

Passwords are hashed with scrypt and a per-account salt. Sign-in and sign-up are rate limited per instance.

## Integrations

The Integrations screen currently supports Google Workspace Calendar and Drive metadata. It requests only OpenID/email/profile, read-only Calendar events, and read-only Drive file metadata; it does not request Gmail or permission to edit Google content. OAuth tokens are encrypted with AES-256-GCM before storage, and only workspace owners/admins can connect or disconnect the account.

Before enabling it in production:

1. In Google Cloud Console, enable Google Calendar API and Google Drive API, configure the OAuth consent screen, and create a Web application OAuth client.
2. Add the exact deployment and local callback URLs listed above as authorized redirect URIs. If Google marks the app as Testing, add the connecting Google account as a test user.
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and `INTEGRATION_ENCRYPTION_KEY` in Vercel. Keep the client secret and encryption key server-only.
4. Apply `drizzle/0006_google_workspace_connections.sql` to the production MySQL database before deploying the feature.

The connector reads a short upcoming calendar window and recent Drive filenames/modified dates on demand; it does not download file contents or send email.

## Deploying

The app deploys as one Serverless Function plus static assets:

- Project `agentplussystem` on Vercel (team `agentplusstoreai-5439`), production branch `main`, production URL https://agentplussystem.vercel.app.
- `api/[...all].ts` exports the Express app for every `/api/*` request.
- `pnpm run build:vercel` builds the client into `public/`, which the CDN serves.
- `vercel.json` sets the build command, the output directory, cache/security headers and the SPA fallback to `index.html`.

Set `DATABASE_URL` and `SESSION_SECRET` on the project before the first deploy, and make sure the MySQL host accepts TLS connections from the internet: without `DATABASE_URL` the sign-in endpoint answers `503 Sign-in is not configured on this deployment`. Environment changes only reach the running site after a redeploy. The first account created on the deployed site becomes the administrator, so sign up yourself before sharing the URL with the team.

The 2026 account migration and its remaining actions are recorded in [`docs/VERCEL_MIGRATION_AUDIT.md`](docs/VERCEL_MIGRATION_AUDIT.md).
