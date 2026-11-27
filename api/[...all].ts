// Vercel Serverless Function entry. Every request under /api is handed to the
// Express app, which owns the API, tRPC and auth routes. The built client in
// `public/` is served from Vercel's CDN, so nothing listens on a port here.
//
// The app is imported lazily: if a deployment is missing a variable or a module
// cannot load, the function still answers with a JSON error we can read from the
// response instead of an opaque FUNCTION_INVOCATION_FAILED page.
import type { IncomingMessage, ServerResponse } from "node:http";

type RequestListener = (req: IncomingMessage, res: ServerResponse) => void;

let appPromise: Promise<RequestListener> | undefined;

function loadApp(): Promise<RequestListener> {
  appPromise ??= import("../server/_core/app")
    .then((module) => module.createApp() as unknown as RequestListener)
    .catch((error: unknown) => {
      appPromise = undefined;
      throw error;
    });
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const app = await loadApp();
    app(req, res);
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.error("[Vercel] API could not start:", error);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "API unavailable", detail }));
  }
}
