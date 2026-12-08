import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerDevAuthRoutes } from "./devAuth";
import { registerPasswordAuthRoutes } from "./passwordAuth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { registerIntegrationRoutes } from "../integrations";
import { registerResearchRoutes } from "../research";
import { registerMessageRoutes } from "../messages";
import { registerBkmAlertRoutes } from "../bkmAlerts";
import { getSharedWorkspace } from "../workspace";
import { registerWebsiteRoutes } from "../website";

/**
 * Every HTTP route the application serves, without a port listener and without
 * static-file serving. `index.ts` adds Vite or the built client and listens on a
 * port; the Vercel entry (`api/[...all].ts`) exports this app as a Function.
 */
export function createApp() {
  const app = express();
  // Vercel terminates TLS in front of the Function; trust its forwarded headers.
  app.set("trust proxy", 1);
  // Configure body parser with larger size limit for file uploads
  // The raw bytes are kept alongside the parsed body so the BKM alert receiver
  // can verify its signature over exactly what was sent (re-serialising the
  // parsed object would not reproduce the sender's byte sequence).
  app.use(
    express.json({
      limit: "50mb",
      verify: (req, _res, buf) => {
        // Only the BKM receiver signs the bytes it was sent. Copying every body to a
        // string cost CPU and held a second copy of large uploads in memory for
        // requests that never read it.
        if ((req.url ?? "").startsWith("/api/bkm/alerts")) {
          (req as express.Request & { rawBody?: string }).rawBody = buf.toString("utf8");
        }
      },
    })
  );
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  // The workspace logo is stored as a data URL. Serving it as an image keeps a few hundred
  // kilobytes out of every session response and lets the browser cache it.
  app.get("/api/branding/logo", async (_req, res) => {
    try {
      const workspace = await getSharedWorkspace();
      const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(workspace?.logoUrl ?? "");
      if (!match) {
        res.status(404).end();
        return;
      }
      res.set("Cache-Control", "public, max-age=3600").type(match[1]).send(Buffer.from(match[2], "base64"));
    } catch (error) {
      console.warn("[branding] logo could not be served", error);
      res.status(500).end();
    }
  });
  // BKM watches itself and reports problems here (shared-secret header).
  registerBkmAlertRoutes(app);
  registerIntegrationRoutes(app);
  registerResearchRoutes(app);
  registerMessageRoutes(app);
  registerDevAuthRoutes(app);
  registerPasswordAuthRoutes(app);
  registerWebsiteRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  return app;
}
