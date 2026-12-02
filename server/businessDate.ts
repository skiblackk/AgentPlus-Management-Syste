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
