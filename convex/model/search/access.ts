/**
 * Who may ask AI Search, shared by the action's gate and the search dialog.
 * Pure: no Convex runtime.
 */
import { NAVIGATION_PERMISSION } from "../authorization/navigationPermissions";
import { MODULE_ENTRY_PERMISSION } from "../home/quickMenu";

/**
 * The entry grants of the modules whose destinations AI Search can name: HR
 * pages and tasks, planner (warehouse) pages, and the customer pages, which
 * open on their own grant. A member holding none of them could not open a
 * single answer, so they are not offered AI Search and the action refuses
 * them before any provider call. A subset of the Home eligibility codes.
 *
 * AI Search began in HR as HR navigation, behind `hr.self.access`. That was
 * where it was built, not a privacy or cost rule: the action reads no
 * records and sends none to the provider, the per-actor quota bounds cost,
 * and every answer is resolved against the member's own grants. HR records
 * are only read through the HR queries, and HR destinations still need HR
 * access (`resolveIntent`).
 *
 * HR comes first: an OR gate audits its first code on denial.
 */
export const AI_SEARCH_PERMISSION_CODES: readonly string[] = Object.freeze([
  MODULE_ENTRY_PERMISSION.hr,
  MODULE_ENTRY_PERMISSION.planner,
  NAVIGATION_PERMISSION.customers,
]);

/** Whether these grants may use AI Search (display only; the action decides). */
export function canUseAiSearch(granted: readonly string[]): boolean {
  return AI_SEARCH_PERMISSION_CODES.some((code) => granted.includes(code));
}
