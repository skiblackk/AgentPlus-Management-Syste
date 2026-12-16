import { trpc } from "@/lib/trpc";
import { COOKIE_NAME, UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import { goToSignIn } from "./const";
import "./index.css";

// Serverless billing is billed per invocation and per active-CPU second, so the browser must not
// re-ask the API for data it already has. Five minutes of freshness removes the repeat requests
// every page-to-page navigation used to trigger; writes still invalidate the queries they touch.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 300_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;

  const isUnauthorized = error.message === UNAUTHED_ERR_MSG;

  if (!isUnauthorized) return;

  goToSignIn();
};

// A laptop that sleeps, or a phone that changes network, leaves open requests dead with no way
// back: the browser reports "Failed to fetch" and the page keeps that error until a reload.
// When the tab comes back or the network returns, only the failed queries are asked again.
const retryFailedQueries = () => {
  void queryClient.refetchQueries({
    type: "active",
    predicate: query => query.state.status === "error",
  });
};

if (typeof window !== "undefined") {
  window.addEventListener("online", retryFailedQueries);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") retryFailedQueries();
  });

  // A new deploy replaces the old page files, so an open tab that still runs the old
  // app file asks for a page file that no longer exists and fails with "Failed to fetch".
  // Reload once to pick up the new app file instead of leaving the screen broken.
  const reloadForNewVersion = () => {
    try {
      const key = "agentplus-reload-at";
      const last = Number(sessionStorage.getItem(key) || 0);
      if (Date.now() - last < 10_000) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      // sessionStorage unavailable
    }
    window.location.reload();
  };
  window.addEventListener("vite:preloadError", event => {
    event.preventDefault();
    reloadForNewVersion();
  });
}

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Mutation Error]", error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      headers() {
        // Fallback for browsers that block cookies (Safari ITP / private
        // browsing / WebView): the session is mirrored into sessionStorage and
        // forwarded as a Bearer token. The cookie keeps working and takes
        // priority server-side.
        try {
          const raw = sessionStorage.getItem("app-session");
          if (raw) {
            const prefix = `${COOKIE_NAME}=`;
            const pair = raw.split(";").find(s => s.trim().startsWith(prefix));
            const token = pair?.trim().slice(prefix.length);
            if (token) {
              return { Authorization: `Bearer ${token}` };
            }
          }
        } catch {
          // sessionStorage unavailable
        }
        return {};
      },
      fetch(input, init) {
        return globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: "include",
        }).catch(error => {
          // The browser's own words for this are "Failed to fetch" or "Load failed". Say what
          // happened and what the app will do about it, so the reader knows it is not their fault.
          if (error instanceof Error && /failed to fetch|load failed|network/i.test(error.message)) {
            throw new Error("The server could not be reached. Check your connection — the page will try again when you are back online.");
          }
          throw error;
        });
      },
    }),
  ],
});

// Register the service worker in the built app so AgentPlus can be installed on a phone,
// cached for offline use and receive web push. Development keeps it off: its cache-first
// strategy would otherwise serve stale modules instead of Vite's live ones.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(error => {
      console.warn("[AgentPlus] Service worker registration failed:", error);
    });
  });
}

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </trpc.Provider>
);
