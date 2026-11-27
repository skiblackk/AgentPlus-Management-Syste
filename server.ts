// Vercel entry point. Vercel detects this file as an Express app and serves the
// whole application (API, tRPC and auth routes) as one Function; the built client
// in `public/` is served from the CDN. Nothing listens on a port here.
import { createApp } from "./server/_core/app";

const app = createApp();

export default app;
