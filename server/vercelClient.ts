// Vercel reads for the project monitor.
//
// Server-only: the token lives in `VERCEL_TOKEN` and never reaches the client bundle.
// Only two documented endpoints are used:
//   GET /v9/projects/{idOrName}  resolve a project id or name
//   GET /v7/deployments          a project's newest deployments
//
// Per-project Fluid Active CPU and invocation counts are not on a public, stable Vercel
// endpoint: the dashboard shows usage, and the metrics API needs Observability Plus.
// So this client never guesses those numbers; `usageNote` says they are unavailable.

const BASE_URL = (process.env.VERCEL_API_BASE_URL?.trim() || "https://api.vercel.com").replace(/\/+$/, "");
const TIMEOUT_MS = 8_000;

export function vercelToken(): string {
  return (process.env.VERCEL_TOKEN ?? "").trim();
}

export function vercelTeamId(): string {
  return (process.env.VERCEL_TEAM_ID ?? "").trim();
}

export function vercelConfigured(): boolean {
  return vercelToken().length > 0;
}

/** What the pages show for CPU and invocations until a token proves otherwise. */
export const VERCEL_USAGE_NOTE =
  "Fluid Active CPU and invocation counts are not on Vercel's public API; the dashboard shows them, and the metrics API needs Observability Plus.";

export class VercelError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "VercelError";
    this.status = status;
  }
}

function messageFor(status: number, body: string, what: string): string {
  if (status === 401 || status === 403) return `Vercel rejected the token (${status}). Check VERCEL_TOKEN and the team it can read.`;
  if (status === 404) return `${what} was not found in this Vercel account. Check the project id or name.`;
  if (status === 429) return "Vercel rate-limited this request. Try again in a minute.";
  const snippet = body.replace(/\s+/g, " ").trim().slice(0, 160);
  return `Vercel answered ${status}${snippet ? `: ${snippet}` : ""}`;
}

async function read<T>(path: string, params: Record<string, string | number | undefined>, what: string): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  // A full-account token needs the team; a team- or project-scoped token already knows it.
  if (vercelTeamId() && !url.searchParams.has("teamId")) url.searchParams.set("teamId", vercelTeamId());

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
      headers: { authorization: `Bearer ${vercelToken()}`, accept: "application/json" },
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new VercelError(messageFor(response.status, body, what), response.status);
    }
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof VercelError) throw error;
    const aborted = error instanceof Error && error.name === "AbortError";
    throw new VercelError(
      aborted ? `Vercel did not answer within ${Math.round(TIMEOUT_MS / 1000)}s.` : "Vercel could not be reached from the server."
    );
  } finally {
    clearTimeout(timer);
  }
}

const text = (value: unknown, max = 200): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim().slice(0, max) : null;
const stamp = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

export type VercelDeployment = {
  id: string;
  url: string | null;
  state: string;
  target: string | null;
  createdAt: number;
  readyAt: number | null;
  commitRef: string | null;
  commitMessage: string | null;
  creator: string | null;
};

/** A deployment as Vercel sends it, kept only where this app shows it. */
function toDeployment(raw: unknown): VercelDeployment | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const meta = (row.meta && typeof row.meta === "object" ? row.meta : {}) as Record<string, unknown>;
  const id = text(row.uid, 64) ?? text(row.id, 64);
  if (!id) return null;
  return {
    id,
    url: text(row.url, 1024),
    state: (text(row.state, 24) ?? "UNKNOWN").toUpperCase(),
    target: text(row.target, 32),
    createdAt: stamp(row.createdAt) ?? Date.now(),
    readyAt: stamp(row.ready),
    commitRef: text(meta.githubCommitRef, 120),
    commitMessage: text(meta.githubCommitMessage, 300),
    creator: text((row.creator as Record<string, unknown> | undefined)?.username, 80),
  };
}

/** Confirms a project exists and gives back its id, so a name can be stored as well. */
export async function resolveVercelProject(project: string): Promise<{ id: string; name: string }> {
  const data = await read<Record<string, unknown>>(`/v9/projects/${encodeURIComponent(project)}`, {}, "That Vercel project");
  return { id: String(data.id ?? project), name: String(data.name ?? project) };
}

/** A project's newest deployments, newest first. */
export async function listVercelDeployments(projectId: string, limit = 8): Promise<VercelDeployment[]> {
  const data = await read<{ deployments?: unknown }>("/v7/deployments", { projectId, limit }, "That Vercel project");
  const rows = Array.isArray(data.deployments) ? data.deployments : [];
  return rows.map(toDeployment).filter((row): row is VercelDeployment => row !== null);
}
