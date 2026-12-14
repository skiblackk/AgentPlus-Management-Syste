import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "./_core/trpc";
import { has } from "./access";
import { actor } from "./business";

/**
 * AgentPlus → BKM bridge.
 *
 * BKM issues a bridge key (`bkm_brg_…`) to a partner system. The key is not a
 * staff session: it carries three scopes, it can be revoked in one click, and it
 * is held only as a hash on the BKM side. AgentPlus keeps its copy in
 * `BKM_BRIDGE_KEY` and sends it as a bearer token.
 *
 * The read below is the connection check: BKM ranks what it has found wrong and
 * AgentPlus asks what to tackle first. It is a plain GET, so proving the link
 * costs one request and changes nothing.
 */

const DEFAULT_BASE_URL = "https://bkm-ug2g.vercel.app";
const TIMEOUT_MS = 8_000;

export function bridgeKey() {
  return (process.env.BKM_BRIDGE_KEY ?? "").trim();
}

export function bridgeBaseUrl() {
  return (process.env.BKM_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

export function bridgeConfigured() {
  return bridgeKey().length > 0;
}

/** One issue as BKM ranks it: severity first, then how often it happened. */
const issueSchema = z.object({
  title: z.string(),
  severity: z.string(),
  area: z.string().nullish(),
  occurrences: z.number(),
  lastSeen: z.string().nullish(),
  detail: z.string().nullish(),
});

const summarySchema = z.object({
  windowDays: z.number(),
  reports: z.number(),
  lastReportAt: z.string().nullish(),
  counts: z.record(z.string(), z.number()).default({}),
  tackleFirst: z.array(issueSchema).default([]),
  issues: z.array(issueSchema).default([]),
});

export type BridgeIssue = z.infer<typeof issueSchema>;
export type BridgeSummary = z.infer<typeof summarySchema>;

export type BridgeStatus =
  | { configured: false; reachable: false; baseUrl: string; message: string }
  | { configured: true; reachable: false; baseUrl: string; message: string }
  | { configured: true; reachable: true; baseUrl: string; summary: BridgeSummary };

/**
 * Asks BKM what to tackle first. Never returns the key, and turns every failure
 * into a sentence a person can act on rather than a stack trace.
 */
export async function readBridgeSummary(days = 7): Promise<BridgeSummary> {
  const key = bridgeKey();
  if (!key) throw new Error("The BKM bridge key is not configured on this deployment.");

  const windowDays = Math.min(Math.max(Math.trunc(days) || 7, 1), 90);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${bridgeBaseUrl()}/api/bridge/summary?days=${windowDays}`, {
      method: "GET",
      headers: { authorization: `Bearer ${key}`, accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
    });
    if (response.status === 401) {
      throw new Error("BKM did not accept the bridge key. Check BKM_BRIDGE_KEY, or issue a new key in BKM.");
    }
    if (!response.ok) {
      throw new Error(`BKM answered ${response.status} and could not report its diagnostics.`);
    }
    const parsed = summarySchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new Error("BKM answered with a shape AgentPlus does not understand.");
    return parsed.data;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`BKM did not answer within ${Math.round(TIMEOUT_MS / 1000)} seconds.`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The monitor screen asks for the bridge on every visit. BKM is another service, so the
 * answer is kept for half a minute and shared between callers instead of being fetched
 * again for each open tab.
 */
const BRIDGE_TTL_MS = 30_000;
let bridgeCache: { at: number; value: BridgeStatus } | null = null;
let bridgeInFlight: Promise<BridgeStatus> | null = null;

async function readBridgeStatus(): Promise<BridgeStatus> {
  const baseUrl = bridgeBaseUrl();
  if (!bridgeConfigured()) {
    return {
      configured: false,
      reachable: false,
      baseUrl,
      message: "Add BKM_BRIDGE_KEY to this deployment to connect the two systems.",
    };
  }
  try {
    const summary = await readBridgeSummary();
    return { configured: true, reachable: true, baseUrl, summary };
  } catch (error) {
    return {
      configured: true,
      reachable: false,
      baseUrl,
      message: error instanceof Error ? error.message : "The BKM bridge could not be reached.",
    };
  }
}

export const bkmRouter = router({
  /**
   * The state of the bridge. A status, not an error: the monitor screen already
   * shows which sites answer, and this answers for the link to BKM.
   */
  bridge: protectedProcedure.query(async ({ ctx }): Promise<BridgeStatus> => {
    const actorState = await actor(ctx);
    if (!has(actorState.access, "monitor")) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "You do not have access to the project monitor. Ask an owner or admin to grant it for you.",
      });
    }
    if (bridgeCache && Date.now() - bridgeCache.at < BRIDGE_TTL_MS) return bridgeCache.value;
    if (bridgeInFlight) return bridgeInFlight;
    bridgeInFlight = readBridgeStatus()
      .then(value => {
        bridgeCache = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        bridgeInFlight = null;
      });
    return bridgeInFlight;
  }),
});
