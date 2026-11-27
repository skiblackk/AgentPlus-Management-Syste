import type { CookieOptions, Request } from "express";

export function getSessionCookieOptions(_req: Request): CookieOptions {
  // Local development is served over plain http://127.0.0.1, where a `Secure`
  // cookie is never stored. Every other mode keeps the cross-site policy.
  if (process.env.NODE_ENV === "development") {
    return { httpOnly: true, path: "/", sameSite: "lax", secure: false };
  }
  // Preview is public HTTPS in a cross-site frame even when the upstream request is HTTP.
  return { httpOnly: true, path: "/", sameSite: "none", secure: true };
}
