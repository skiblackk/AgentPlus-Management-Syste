// Vercel Serverless Function entry. Every request under /api is handed to the
// Express app, which owns the API, tRPC and auth routes. The built client in
// `public/` is served from Vercel's CDN, so nothing listens on a port here.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "../server/_core/app";

let app: ReturnType<typeof createApp> | undefined;

export default function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    // Built once per warm instance. If it cannot be built, answer with the
    // reason instead of an opaque FUNCTION_INVOCATION_FAILED page.
    app ??= createApp();
    app(req, res);
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error("[Vercel] API could not start:", error);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "API unavailable", detail }));
  }
}
