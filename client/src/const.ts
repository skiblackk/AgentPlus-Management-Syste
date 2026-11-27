export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

/** The application's own sign-in page. */
export const SIGN_IN_PATH = "/";

/**
 * Send the browser to the sign-in page. Call it from event handlers and error
 * subscribers, never during render.
 */
export const goToSignIn = () => {
  if (typeof window === "undefined") return;
  if (window.location.pathname !== SIGN_IN_PATH) window.location.replace(SIGN_IN_PATH);
};

// Development-only sign-in. The server exposes this route only when it runs
// outside production with LOCAL_DEV_AUTH=1; anywhere else it 404s.
export const devLogin = async () => {
  const response = await fetch("/api/dev/login", { method: "POST" });
  if (!response.ok) throw new Error("Local dev sign-in is unavailable");
};
