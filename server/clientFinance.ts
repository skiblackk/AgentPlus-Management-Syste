/**
 * Which client money a member may receive.
 *
 * A project manager works the client relationship with CRM access but without the finance
 * module. The screen hides money in that case; these helpers make sure the API does not
 * send it in the first place, because UI hiding is not authorization.
 */
import { has, type Access } from "./access";

export function clientFinanceVisible(access: Access): boolean {
  return has(access, "finance");
}

/**
 * Removes invoices, payments, balances and project budgets from a client profile when the
 * caller may not see finance. Returning the input untouched when allowed keeps the shape
 * identical for permitted members.
 */
export function redactClientDetail<P extends { budgetMinor: number }, T, D>(
  visible: boolean,
  detail: {
    projects: P[];
    transactions: T[];
    documents: D[];
    totals: { receivedMinor: number; outstandingMinor: number };
  }
) {
  if (visible) return detail;
  return {
    projects: detail.projects.map(project => ({ ...project, budgetMinor: 0 })),
    transactions: [] as T[],
    documents: [] as D[],
    totals: { receivedMinor: 0, outstandingMinor: 0 },
  };
}
