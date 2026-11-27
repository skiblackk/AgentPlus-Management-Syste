// Relative import: this module is also loaded by vite.config.ts, where the
// `@shared` alias is not available yet.
import { COOKIE_NAME, ONE_YEAR_MS } from "../../shared/const";
import type { Express } from "express";
import * as db from "../db";
import { getSessionCookieOptions } from "./cookies";
import { sdk } from "./sdk";

/**
 * Local-only sign-in, used to develop without the Manus OAuth service.
 *
 * It is enabled only when the server is NOT in production and `LOCAL_DEV_AUTH=1`
 * is set explicitly, so a deployed build can never mint a session without the
 * platform token exchange.
 */
export const DEV_USER = {
  openId: "local-dev-owner",
  name: "Local Developer",
  email: "dev@localhost",
  loginMethod: "local-dev",
};

export function devLoginEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== "production" && env.LOCAL_DEV_AUTH === "1";
}

export function registerDevAuthRoutes(app: Express) {
  app.post("/api/dev/login", async (req, res) => {
    if (!devLoginEnabled()) {
      res.status(404).json({ error: "Not found" });
      return;
    }

    try {
      await db.upsertUser({ ...DEV_USER, lastSignedIn: new Date() });
      const token = await sdk.createSessionToken(DEV_USER.openId, {
        name: DEV_USER.name,
        expiresInMs: ONE_YEAR_MS,
      });
      res.cookie(COOKIE_NAME, token, {
        ...getSessionCookieOptions(req),
        maxAge: ONE_YEAR_MS,
      });
      res.json({ ok: true });
    } catch (error) {
      console.error(
        "[DevAuth] Local sign-in failed:",
        error instanceof Error ? error.message : error
      );
      res.status(500).json({ error: "Local sign-in failed" });
    }
  });
}
