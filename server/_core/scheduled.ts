import type { Express, Request, Response } from "express";
import { parse as parseCookieHeader } from "cookie";
import { jwtVerify } from "jose";
import { ENV } from "./env";
import { sdk } from "./sdk";
import { executeDigestForTaskUid } from "../work";

function unauthorized(res: Response) {
  return res.status(401).json({ error: "Invalid scheduled-task credential" });
}

export function registerScheduledRoutes(app: Express) {
  app.post("/api/scheduled/overdue-digest", async (req: Request, res: Response) => {
    const ticket = parseCookieHeader(req.headers.cookie ?? "").app_session_id;
    if (!ticket || !ENV.cookieSecret || !ENV.appId) return unauthorized(res);
    try {
      const { payload } = await jwtVerify(ticket, new TextEncoder().encode(ENV.cookieSecret), { algorithms: ["HS256"] });
      if (typeof payload.openId !== "string" || !payload.openId.startsWith("cron_") || payload.appId !== ENV.appId) return unauthorized(res);
      const identity = await sdk.getUserInfoWithJwt(ticket);
      if (!identity.taskUid) return unauthorized(res);
      const summary = await executeDigestForTaskUid(identity.taskUid);
      return res.status(200).json({ accepted: true, ...summary });
    } catch (error) {
      console.error("[Scheduled] Overdue digest callback failed", error);
      return res.status(500).json({ error: "Overdue digest execution failed" });
    }
  });
}
