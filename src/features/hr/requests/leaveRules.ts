/** Rules of the leave types the form has to know before the server answers. */
import type { LeaveType } from "../../../../convex/model/hr/policy";

const EVENT_TYPES: readonly LeaveType[] = [
  "SPOUSE",
  "NEWBORN_CARE",
  "MATERNITY",
  "UNPAID_MATERNITY",
];
/** Leave around a birth needs its date. */
export const needsEvent = (type: LeaveType): boolean =>
  EVENT_TYPES.includes(type);
/** Three days or more of sick leave ask for a certificate or an explanation. */
export const CERTIFICATE_DAYS = 3;
export const takesCertificate = (type: LeaveType): boolean =>
  type === "SICK" || type === "UNPAID_SICK";
/** Types whose account counts paid days; the leave itself has no such limit. */
export const countsPaidDays = (type: LeaveType): boolean =>
  type === "SICK" || type === "MILITARY";
