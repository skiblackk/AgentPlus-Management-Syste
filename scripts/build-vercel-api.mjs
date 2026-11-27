// Bundle the Express app for Vercel.
//
// Vercel transpiles each file in `api/` on its own and runs it as plain Node
// ESM, so relative imports of TypeScript outside `api/` fail at runtime
// (`Cannot find module '/var/task/server/_core/app'`). Emitting one
// self-contained module removes that resolution step entirely.
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";

await mkdir("dist", { recursive: true });

await build({
  entryPoints: ["server/vercel.ts"],
  outfile: "dist/vercel-api.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  logLevel: "info",
  // Some bundled dependencies are CommonJS and call require() for Node
  // built-ins, which an ES module cannot do without a real require.
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});
