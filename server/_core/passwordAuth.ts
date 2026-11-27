import { createHash, scryptSync, timingSafeEqual } from "node:crypto";
import type { Express, Request } from "express";
import { COOKIE_NAME, ONE_YEAR_MS } from "../../shared/const";
import { workspaceMembers } from "../../drizzle/schema";
import * as db from "../db";
import { ensureWorkspace } from "../work";
import { getSessionCookieOptions } from "./cookies";
import { sdk } from "./sdk";

/**
 * Email + password sign-in for a deployment that does not have the Manus OAuth
 * portal (for example Vercel). It is enabled only when `OWNER_EMAIL` and one of
 * `OWNER_PASSWORD_HASH` / `OWNER_PASSWORD` are configured, and it can only ever
 * sign in the single owner account.
 */

const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const OWNER_NAME = "Workspace owner";

export function passwordAuthEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.OWNER_EMAIL && (env.OWNER_PASSWORD_HASH || env.OWNER_PASSWORD));
}

/** Per-instance throttle. Serverless instances are short-lived, so this raises the
 * cost of guessing without pretending to be a distributed rate limiter. */
const attempts = new Map<string, { count: number; resetAt: number }>();

function attemptKey(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

function throttled(key: string): boolean {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(key: string) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now > entry.resetAt) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  entry.count += 1;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * `OWNER_PASSWORD_HASH` holds `scrypt$<salt-hex>$<derived-hex>`, produced by
 * `node scripts/hash-password.mjs`. A plain `OWNER_PASSWORD` is also accepted and
 * compared through SHA-256 digests so the check stays constant-time.
 */
function verifyPassword(input: string, env: NodeJS.ProcessEnv): boolean {
  const stored = env.OWNER_PASSWORD_HASH?.trim();
  if (stored) {
    const [scheme, salt, derived] = stored.split("$");
    if (scheme !== "scrypt" || !salt || !derived) {
      console.error("[Auth] OWNER_PASSWORD_HASH must look like scrypt$<salt>$<hash>");
      return false;
    }
    const expected = Buffer.from(derived, "hex");
    if (expected.length === 0) return false;
    const actual = scryptSync(input, salt, expected.length);
    return timingSafeEqual(actual, expected);
  }
  const plain = env.OWNER_PASSWORD;
  if (!plain) return false;
  return timingSafeEqual(sha256(input), sha256(plain));
}

export function registerPasswordAuthRoutes(app: Express) {
  app.post("/api/auth/login", async (req, res) => {
    if (!passwordAuthEnabled()) {
      res.status(404).json({ error: "Not found" });
      return;
    }

    const key = attemptKey(req);
    if (throttled(key)) {
      res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
      return;
    }

    const body = req.body as { email?: unknown; password?: unknown } | undefined;
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const ownerEmail = (process.env.OWNER_EMAIL ?? "").trim().toLowerCase();

    // Always run the password check so a wrong email and a wrong password cost the same.
    const passwordOk = verifyPassword(password, process.env);
    if (!email || !password || email !== ownerEmail || !passwordOk) {
      recordFailure(key);
      res.status(401).json({ error: "Email or password is incorrect" });
      return;
    }

    attempts.delete(key);

    try {
      const openId = `owner:${email}`;
      await db.upsertUser({
        openId,
        name: OWNER_NAME,
        email,
        loginMethod: "password",
        role: "admin",
        lastSignedIn: new Date(),
      });

      // The configured owner owns the workspace even when it was created by
      // another account (for example a restored copy of an existing database).
      const user = await db.getUserByOpenId(openId);
      if (user) {
        const { db: businessDb, workspace } = await ensureWorkspace(user.id);
        await businessDb
          .insert(workspaceMembers)
          .values({ workspaceId: workspace.id, userId: user.id, role: "owner" })
          .onDuplicateKeyUpdate({ set: { role: "owner" } });
      }

      const token = await sdk.createSessionToken(openId, {
        name: OWNER_NAME,
        expiresInMs: ONE_YEAR_MS,
      });
      res.cookie(COOKIE_NAME, token, {
        ...getSessionCookieOptions(req),
        maxAge: ONE_YEAR_MS,
      });
      res.json({ ok: true });
    } catch (error) {
      console.error(
        "[Auth] Password sign-in failed:",
        error instanceof Error ? error.message : error
      );
      res.status(500).json({ error: "Sign-in failed" });
    }
  });
}
