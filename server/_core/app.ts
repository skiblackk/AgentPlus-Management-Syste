import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerDevAuthRoutes } from "./devAuth";
import { registerPasswordAuthRoutes } from "./passwordAuth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { registerScheduledRoutes } from "./scheduled";
import { registerIntegrationRoutes } from "../integrations";
import { registerResearchRoutes } from "../research";
import { registerBkmAlertRoutes } from "../bkmAlerts";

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
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString("utf8");
      },
    })
  );
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerScheduledRoutes(app);
  // BKM watches itself and reports problems here (shared-secret header).
  registerBkmAlertRoutes(app);
  registerIntegrationRoutes(app);
  registerResearchRoutes(app);
  registerDevAuthRoutes(app);
  registerPasswordAuthRoutes(app);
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
