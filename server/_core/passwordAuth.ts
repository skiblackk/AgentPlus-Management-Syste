import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Express, Request } from "express";
import { and, eq, ne, sql } from "drizzle-orm";
import { COOKIE_NAME, ONE_YEAR_MS } from "../../shared/const";
import { users, workspaceMembers } from "../../drizzle/schema";
import * as db from "../db";
import { ensureWorkspace } from "../workspace";
import { getSessionCookieOptions } from "./cookies";
import { sdk } from "./sdk";

/**
 * The application's own email + password accounts.
 *
 * Anyone can create an account on the sign-in page. The first account created
 * becomes the workspace owner/admin; every later account joins the same shared
 * workspace as `staff` and can be promoted from the Team screen.
 */

const MAX_ATTEMPTS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 200;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const HASH_ALGORITHM = "scrypt";

/** Accounts live in the database, so this needs a database, not owner env vars. */
export function passwordAuthEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.DATABASE_URL);
}

/** Per-instance throttle. Serverless instances are short-lived, so this raises the
 * cost of guessing without pretending to be a distributed rate limiter. */
const attempts = new Map<string, { count: number; resetAt: number }>();

function attemptKey(req: Request, scope: "login" | "signup"): string {
  return `${scope}:${req.ip ?? req.socket.remoteAddress ?? "unknown"}`;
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

/** `scrypt$<salt-hex>$<derived-hex>`, the format stored in `users.passwordHash`. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${HASH_ALGORITHM}$${salt}$${derived}`;
}

function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return false;
  const [scheme, salt, derived] = stored.split("$");
  if (scheme !== HASH_ALGORITHM || !salt || !derived) {
    console.error("[Auth] Stored password hash is not readable");
    return false;
  }
  const expected = Buffer.from(derived, "hex");
  if (expected.length === 0) return false;
  const actual = scryptSync(password, salt, expected.length);
  return timingSafeEqual(actual, expected);
}

function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * Drizzle wraps driver failures, so the MySQL error (code, message) sits on `cause`.
 * Without walking it, a failed query logs only "Failed query: select ...".
 */
function describeError(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current instanceof Error && !seen.has(current)) {
    seen.add(current);
    const code = (current as { code?: unknown }).code;
    parts.push(typeof code === "string" ? `${code}: ${current.message}` : current.message);
    current = (current as { cause?: unknown }).cause;
  }
  return parts.length ? parts.join(" <- ") : String(error);
}

function normalizeName(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, 120) : "";
}

function normalizePassword(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must be at most ${MAX_PASSWORD_LENGTH} characters`;
  }
  return null;
}

async function issueSession(req: Request, res: import("express").Response, user: { openId: string; name: string | null }) {
  const token = await sdk.createSessionToken(user.openId, {
    name: user.name ?? "",
    expiresInMs: ONE_YEAR_MS,
  });
  res.cookie(COOKIE_NAME, token, {
    ...getSessionCookieOptions(req),
    maxAge: ONE_YEAR_MS,
  });
}

export function registerPasswordAuthRoutes(app: Express) {
  /**
   * Create an account. The lowest-numbered account that has a password is the
   * administrator, so a restored database or dev rows cannot steal the role from
   * the person who signs up first.
   */
  app.post("/api/auth/signup", async (req, res) => {
    if (!passwordAuthEnabled()) {
      res.status(503).json({ error: "Accounts are not available on this deployment" });
      return;
    }

    const key = attemptKey(req, "signup");
    if (throttled(key)) {
      res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
      return;
    }

    const body = req.body as { name?: unknown; email?: unknown; password?: unknown } | undefined;
    const name = normalizeName(body?.name);
    const email = normalizeEmail(body?.email);
    const password = normalizePassword(body?.password);

    if (!name) {
      res.status(400).json({ error: "Enter your full name" });
      return;
    }
    if (email.length > 320 || !EMAIL_PATTERN.test(email)) {
      res.status(400).json({ error: "Enter a valid email address" });
      return;
    }
    const problem = passwordProblem(password);
    if (problem) {
      res.status(400).json({ error: problem });
      return;
    }

    try {
      const existing = await db.getUserByEmail(email);
      if (existing?.passwordHash) {
        recordFailure(key);
        res.status(409).json({ error: "An account with this email already exists. Sign in instead." });
        return;
      }

      // A row without a password (for example one carried over from the old
      // owner-only sign-in) keeps its history: we attach the password to it.
      const user = existing
        ? await db.setAccountPassword(existing.id, hashPassword(password), existing.name ? null : name)
        : await db.createAccount({
            openId: `acct_${randomBytes(16).toString("hex")}`,
            name,
            email,
            passwordHash: hashPassword(password),
          });

      const firstAccountId = await db.firstPasswordAccountId();
      const isAdministrator = firstAccountId === user.id;

      const { db: businessDb, workspace } = await ensureWorkspace(user.id);
      await businessDb
        .insert(workspaceMembers)
        .values({ workspaceId: workspace.id, userId: user.id, role: isAdministrator ? "owner" : "staff" })
        .onDuplicateKeyUpdate({ set: { role: isAdministrator ? "owner" : "staff" } });

      if (isAdministrator) {
        await db.grantAdministrator(user.id);
        // Placeholder rows that never had a password keep their data but give up
        // the owner seat, so the first real account is the only administrator.
        await businessDb
          .update(workspaceMembers)
          .set({ role: "staff" })
          .where(
            and(
              eq(workspaceMembers.workspaceId, workspace.id),
              eq(workspaceMembers.role, "owner"),
              ne(workspaceMembers.userId, user.id),
              sql`${workspaceMembers.userId} in (select id from ${users} where ${users.passwordHash} is null)`
            )
          );
        user.role = "admin";
      }

      attempts.delete(key);
      await issueSession(req, res, { openId: user.openId, name: user.name });
      res.json({ ok: true, role: isAdministrator ? "owner" : "staff" });
    } catch (error) {
      if (error instanceof Error && error.name === "AccountExistsError") {
        res.status(409).json({ error: "An account with this email already exists. Sign in instead." });
        return;
      }
      console.error(
        "[Auth] Account creation failed:",
        describeError(error)
      );
      res.status(500).json({ error: "Account could not be created" });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    if (!passwordAuthEnabled()) {
      res.status(503).json({ error: "Sign-in is not configured on this deployment" });
      return;
    }

    const key = attemptKey(req, "login");
    if (throttled(key)) {
      res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
      return;
    }

    const body = req.body as { email?: unknown; password?: unknown } | undefined;
    const email = normalizeEmail(body?.email);
    const password = normalizePassword(body?.password);

    try {
      const user = email ? await db.getUserByEmail(email) : undefined;
      // Always run the password check so an unknown email and a wrong password
      // cost the same, and never reveal which accounts exist.
      const passwordOk = verifyPassword(password, user?.passwordHash ?? null);
      if (!user || !password || !passwordOk) {
        recordFailure(key);
        res.status(401).json({ error: "Email or password is incorrect" });
        return;
      }

      attempts.delete(key);
      await db.upsertUser({ openId: user.openId, lastSignedIn: new Date() });
      await issueSession(req, res, { openId: user.openId, name: user.name });
      res.json({ ok: true });
    } catch (error) {
      console.error("[Auth] Sign-in failed:", describeError(error));
      res.status(500).json({ error: "Sign-in failed" });
    }
  });
}
