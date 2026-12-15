/**
 * One definition of "today" for the whole workspace.
 *
 * AgentPlus trades from Nairobi, so the business day ends at midnight East Africa Time
 * (UTC+3). The server clock is UTC and several screens used to derive the date in
 * Asia/Singapore, which is five hours ahead: from 19:00 Nairobi the app believed it was
 * already tomorrow, so invoices were issued with the next day's date, due dates slipped,
 * and the month rolled over early.
 */
export const BUSINESS_TIME_ZONE = "Africa/Nairobi";

/** The calendar date (YYYY-MM-DD) at the Nairobi office for a given instant. */
export function businessToday(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find(value => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * The instant the current Nairobi day began, as UTC.
 *
 * Anything stamped after this belongs to today's business day, so it answers "how much
 * have we done today?" without a counter in memory. The zone offset is read from the
 * formatter rather than assumed, so a daylight-saving country would still be right.
 */
export function businessDayStart(date: Date = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const part = (type: string) => Number(parts.find(value => value.type === type)?.value ?? 0);
  // Some Node/ICU builds report midnight as hour 24. Date.UTC turns 24 into the next day,
  // which moves the start of the business day a full day back, so fold it to 0 first.
  const hour = part("hour") % 24;
  const wallClockAsUtc = Date.UTC(part("year"), part("month") - 1, part("day"), hour, part("minute"), part("second"));
  const offsetMs = Math.round((wallClockAsUtc - date.getTime()) / 1000) * 1000;
  return new Date(Date.UTC(part("year"), part("month") - 1, part("day")) - offsetMs);
}
