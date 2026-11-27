// The request handler Vercel runs. `scripts/build-vercel-api.mjs` bundles this
// (and everything it imports) into `dist/vercel-api.mjs`, because @vercel/node
// transpiles the files in `api/` one by one and runs them as plain Node ESM:
// it does not bundle imports that reach outside `api/`, so the Express app has
// to arrive as a single self-contained module.
import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "./_core/app";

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
