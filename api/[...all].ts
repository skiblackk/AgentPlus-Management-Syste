// Vercel Serverless Function entry. Every request under /api is handed to the
// Express app, which owns the API, tRPC and auth routes. The built client in
// `public/` is served from Vercel's CDN, so nothing listens on a port here.
import { createApp } from "../server/_core/app";

const app = createApp();

export default app;
