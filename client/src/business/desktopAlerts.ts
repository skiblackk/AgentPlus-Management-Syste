import { useEffect, useRef } from "react";

/**
 * Laptop alerts for workspace activity. The browser can only raise these while AgentPlus is open
 * in a tab, so the inbox poll keeps running in the background and the alert is what reaches the
 * person when they are reading something else.
 */

export type AlertRow = {
  id: number;
  title: string;
  body: string;
  link: string | null;
  actorUserId?: number | null;
};

const ICON = "/agentplus-logo.jpeg";
const STORAGE_PREFIX = "agentplus.desktopAlerts";

export const alertsSupported = (): boolean =>
  typeof window !== "undefined" && typeof window.Notification !== "undefined";

export function alertPermission(): NotificationPermission | "unsupported" {
  return alertsSupported() ? Notification.permission : "unsupported";
}

export async function askForAlerts(): Promise<NotificationPermission | "unsupported"> {
  if (!alertsSupported()) return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** Raises one system notification. Returns false when the browser refused it. */
export function showAlert(title: string, body: string, onClick?: () => void): boolean {
  if (!alertsSupported() || Notification.permission !== "granted") return false;
  try {
    const note = new Notification(title, { body, icon: ICON, tag: "agentplus-activity" });
    note.onclick = () => {
      window.focus();
      note.close();
      onClick?.();
    };
    window.setTimeout(() => note.close(), 20_000);
    return true;
  } catch {
    return false;
  }
}

export function alertsEnabled(userId: number): boolean {
  try {
    return localStorage.getItem(`${STORAGE_PREFIX}.enabled.${userId}`) === "1";
  } catch {
    return false;
  }
}

export function setAlertsEnabled(userId: number, enabled: boolean): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}.enabled.${userId}`, enabled ? "1" : "0");
  } catch {
    // A private window without storage still gets alerts for this visit.
  }
}

const readSeen = (key: string): number | null => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
};

const writeSeen = (key: string, value: number): void => {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Ignore: alerts still work for this session.
  }
};

/**
 * Alerts for notifications this person has not seen yet. Turning alerts on starts from the
 * current inbox instead of replaying it, and a person's own action never pops up on their laptop.
 */
export function useDesktopAlerts(
  rows: AlertRow[] | undefined,
  options: { enabled: boolean; userId: number | null; onOpen?: (link: string | null) => void }
): void {
  const { enabled, userId, onOpen } = options;
  const seen = useRef<number | null>(null);
  const seededFor = useRef<string | null>(null);
  const open = useRef(onOpen);
  open.current = onOpen;

  useEffect(() => {
    if (!enabled || !userId || !rows || rows.length === 0) return;
    const key = `${STORAGE_PREFIX}.seen.${userId}`;
    const newest = rows.reduce((max, row) => Math.max(max, row.id), 0);

    if (seededFor.current !== key) {
      seededFor.current = key;
      const stored = readSeen(key);
      seen.current = stored ?? newest;
      if (stored === null) writeSeen(key, newest);
      // First look with no history: start counting from here, do not replay the inbox.
      if (stored === null) return;
    }

    const last = seen.current ?? newest;
    const fresh = rows
      .filter(row => row.id > last && row.actorUserId !== userId)
      .sort((a, b) => a.id - b.id);
    if (fresh.length > 0) {
      // A tab that was closed for a while should not fire a dozen alerts at once.
      for (const row of fresh.slice(-3)) {
        showAlert(row.title, row.body, () => open.current?.(row.link));
      }
    }
    if (newest > last) {
      seen.current = newest;
      writeSeen(key, newest);
    }
  }, [rows, enabled, userId]);
}
