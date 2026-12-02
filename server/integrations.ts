import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { parse as parseCookie } from "cookie";
import { eq } from "drizzle-orm";
import { googleWorkspaceConnections } from "../drizzle/schema";
import { getDb } from "./db";
import { actor } from "./business";
import type { TrpcContext } from "./_core/context";
import { sdk } from "./_core/sdk";

const STATE_COOKIE = "agentplus_google_oauth_state";
const WORKSPACE_COOKIE = "agentplus_google_oauth_workspace";
const GOOGLE_SCOPES = ["openid", "email", "profile", "https://www.googleapis.com/auth/calendar.events.readonly", "https://www.googleapis.com/auth/drive.metadata.readonly"];

type GoogleTokens = { access_token: string; refresh_token?: string; expires_at: number; token_type?: string };
const config = () => ({ clientId: process.env.GOOGLE_CLIENT_ID || "", clientSecret: process.env.GOOGLE_CLIENT_SECRET || "", redirectUri: process.env.GOOGLE_REDIRECT_URI || "" });
const configured = () => { const c = config(); return Boolean(c.clientId && c.clientSecret && c.redirectUri && process.env.INTEGRATION_ENCRYPTION_KEY); };

function encrypt(value: GoogleTokens): string {
  const secret = process.env.INTEGRATION_ENCRYPTION_KEY || "";
  if (secret.length < 32) throw new Error("INTEGRATION_ENCRYPTION_KEY must be at least 32 characters");
  const key = createHash("sha256").update(secret).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}
function decrypt(value: string): GoogleTokens {
  const secret = process.env.INTEGRATION_ENCRYPTION_KEY || "";
  if (secret.length < 32) throw new Error("INTEGRATION_ENCRYPTION_KEY must be at least 32 characters");
  const [iv, tag, body] = value.split(".");
  const decipher = createDecipheriv("aes-256-gcm", createHash("sha256").update(secret).digest(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8")) as GoogleTokens;
}
function cookieOptions(req: Request) { return { httpOnly: true, secure: req.secure, sameSite: "lax" as const, path: "/", maxAge: 10 * 60 * 1000 }; }
function clearOAuthCookies(res: Response, req: Request) {
  const options = { httpOnly: true, secure: req.secure, sameSite: "lax" as const, path: "/" };
  res.clearCookie(STATE_COOKIE, options); res.clearCookie(WORKSPACE_COOKIE, options);
}
async function authenticate(req: Request, res: Response) {
  const user = await sdk.authenticateRequest(req);
  const ctx = { req, res, user } as TrpcContext;
  const membership = await actor(ctx);
  if (membership.role !== "owner" && membership.role !== "admin") throw new Error("Only workspace owners and admins can manage integrations");
  return { user, membership };
}
async function connectionFor(workspaceId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [row] = await db.select().from(googleWorkspaceConnections).where(eq(googleWorkspaceConnections.workspaceId, workspaceId)).limit(1);
  return { db, row };
}
async function freshTokens(row: typeof googleWorkspaceConnections.$inferSelect, db: NonNullable<Awaited<ReturnType<typeof getDb>>>) {
  const tokens = decrypt(row.encryptedTokens);
  if (tokens.expires_at > Date.now() + 60_000) return tokens;
  if (!tokens.refresh_token) throw new Error("Google authorization expired. Reconnect the account.");
  const c = config();
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, refresh_token: tokens.refresh_token, grant_type: "refresh_token" }) });
  const payload = await response.json() as { access_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !payload.access_token) throw new Error(payload.error || "Google token refresh failed");
  const updated = { ...tokens, access_token: payload.access_token, expires_at: Date.now() + (payload.expires_in || 3600) * 1000 };
  await db.update(googleWorkspaceConnections).set({ encryptedTokens: encrypt(updated) }).where(eq(googleWorkspaceConnections.id, row.id));
  return updated;
}
function safeErrorRedirect(res: Response, error: string) { res.redirect(`/integrations?google_error=${encodeURIComponent(error.slice(0, 160))}`); }

export function registerIntegrationRoutes(app: Express) {
  app.get("/api/integrations/google/status", async (req, res) => {
    try {
      const { membership } = await authenticate(req, res);
      const { row } = await connectionFor(membership.workspace.id);
      res.setHeader("Cache-Control", "no-store");
      res.json({ configured: configured(), connected: Boolean(row), accountEmail: row?.accountEmail ?? null, connectedAt: row?.createdAt ?? null, scopes: GOOGLE_SCOPES, readyToConnect: configured() });
    } catch (error) { res.status(401).json({ error: error instanceof Error ? error.message : "Sign in required" }); }
  });

  app.get("/api/integrations/google/start", async (req, res) => {
    try {
      if (!configured()) return res.status(503).json({ error: "Google OAuth setup is incomplete. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI and INTEGRATION_ENCRYPTION_KEY in Vercel." });
      const { membership } = await authenticate(req, res);
      const state = randomBytes(32).toString("hex");
      res.cookie(STATE_COOKIE, state, cookieOptions(req));
      res.cookie(WORKSPACE_COOKIE, String(membership.workspace.id), cookieOptions(req));
      const c = config();
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({ client_id: c.clientId, redirect_uri: c.redirectUri, response_type: "code", scope: GOOGLE_SCOPES.join(" "), state, access_type: "offline", prompt: "consent", include_granted_scopes: "true" }).toString();
      res.redirect(url.toString());
    } catch (error) { res.status(403).json({ error: error instanceof Error ? error.message : "Workspace access denied" }); }
  });

  app.get("/api/integrations/google/callback", async (req, res) => {
    try {
      const cookies = parseCookie(req.headers.cookie || "");
      const expected = cookies[STATE_COOKIE] || "";
      const received = typeof req.query.state === "string" ? req.query.state : "";
      const same = expected.length === received.length && expected.length > 0 && timingSafeEqual(Buffer.from(expected), Buffer.from(received));
      if (!same) { clearOAuthCookies(res, req); return safeErrorRedirect(res, "OAuth state check failed. Please try connecting again."); }
      if (typeof req.query.error === "string") { clearOAuthCookies(res, req); return safeErrorRedirect(res, "Google authorization was cancelled."); }
      if (typeof req.query.code !== "string") { clearOAuthCookies(res, req); return safeErrorRedirect(res, "Google did not return an authorization code."); }
      const { membership, user } = await authenticate(req, res);
      if (cookies[WORKSPACE_COOKIE] !== String(membership.workspace.id)) { clearOAuthCookies(res, req); return safeErrorRedirect(res, "Workspace changed during authorization. Try again."); }
      const c = config();
      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code: req.query.code, client_id: c.clientId, client_secret: c.clientSecret, redirect_uri: c.redirectUri, grant_type: "authorization_code" }) });
      const tokenPayload = await tokenResponse.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string };
      if (!tokenResponse.ok || !tokenPayload.access_token) throw new Error(tokenPayload.error || "Google token exchange failed");
      const who = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", { headers: { Authorization: `Bearer ${tokenPayload.access_token}` } });
      const profile = await who.json() as { email?: string };
      if (!profile.email) throw new Error("Google did not provide an account email");
      const { db, row: previous } = await connectionFor(membership.workspace.id);
      const previousTokens = previous ? decrypt(previous.encryptedTokens) : undefined;
      const tokens: GoogleTokens = { access_token: tokenPayload.access_token, refresh_token: tokenPayload.refresh_token || previousTokens?.refresh_token, expires_at: Date.now() + (tokenPayload.expires_in || 3600) * 1000 };
      const encryptedTokens = encrypt(tokens);
      await db.insert(googleWorkspaceConnections).values({ workspaceId: membership.workspace.id, accountEmail: profile.email, encryptedTokens, scopes: tokenPayload.scope || GOOGLE_SCOPES.join(" "), connectedBy: user.id }).onDuplicateKeyUpdate({ set: { accountEmail: profile.email, encryptedTokens, scopes: tokenPayload.scope || GOOGLE_SCOPES.join(" "), connectedBy: user.id } });
      clearOAuthCookies(res, req);
      res.redirect("/integrations?google=connected");
    } catch (error) { clearOAuthCookies(res, req); safeErrorRedirect(res, error instanceof Error ? error.message : "Google connection failed"); }
  });

  app.get("/api/integrations/google/overview", async (req, res) => {
    try {
      const { membership } = await authenticate(req, res);
      const { row, db } = await connectionFor(membership.workspace.id);
      if (!row) return res.status(404).json({ error: "Google Workspace is not connected" });
      const tokens = await freshTokens(row, db);
      const now = new Date(); const after = new Date(now.getTime() - 60 * 60 * 1000).toISOString(); const before = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
      const [calendarResponse, driveResponse] = await Promise.all([
        fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${new URLSearchParams({ timeMin: after, timeMax: before, maxResults: "6", singleEvents: "true", orderBy: "startTime" })}`, { headers: { Authorization: `Bearer ${tokens.access_token}` } }),
        fetch(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ pageSize: "6", orderBy: "modifiedTime desc", fields: "files(id,name,mimeType,modifiedTime,webViewLink)", q: "trashed=false" })}`, { headers: { Authorization: `Bearer ${tokens.access_token}` } }),
      ]);
      if (!calendarResponse.ok || !driveResponse.ok) return res.status(502).json({ error: "Google API request failed. Reconnect the account if access was revoked." });
      const [calendar, drive] = await Promise.all([calendarResponse.json(), driveResponse.json()]) as [{ items?: Array<Record<string, unknown>> }, { files?: Array<Record<string, unknown>> }];
      res.setHeader("Cache-Control", "no-store");
      res.json({ events: calendar.items ?? [], files: drive.files ?? [] });
    } catch (error) { res.status(500).json({ error: error instanceof Error ? error.message : "Could not load Google Workspace data" }); }
  });

  app.post("/api/integrations/google/disconnect", async (req, res) => {
    let revoked = false;
    try {
      const { membership } = await authenticate(req, res);
      const db = await getDb();
      if (!db) return res.status(503).json({ error: "Database is not available" });
      const [row] = await db.select().from(googleWorkspaceConnections).where(eq(googleWorkspaceConnections.workspaceId, membership.workspace.id)).limit(1);
      // Ask Google to revoke the grant as well. Forgetting the encrypted row alone would leave
      // AgentPlus listed in the account's permissions with a token still valid at Google.
      if (row) {
        try {
          const tokens = decrypt(row.encryptedTokens);
          const token = tokens.refresh_token || tokens.access_token;
          const response = await fetch("https://oauth2.googleapis.com/revoke", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token }),
          });
          revoked = response.ok;
          if (!response.ok) console.warn("[google] token revocation returned", response.status);
        } catch (error) {
          console.warn("[google] token revocation failed", error instanceof Error ? error.message : error);
        }
      }
      await db.delete(googleWorkspaceConnections).where(eq(googleWorkspaceConnections.workspaceId, membership.workspace.id));
      res.json({ disconnected: true, revoked });
    } catch (error) { res.status(403).json({ error: error instanceof Error ? error.message : "Could not disconnect Google" }); }
  });
}
