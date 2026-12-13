import type { MutationCtx } from "../../_generated/server";
import type { TenantFunctionOutcome } from "../../lib/tenantFunctions";
import type { IsoDate } from "../../model/hr/calendar";
import type { Tool } from "../../model/chat/intent";
export interface Input {
  ctx: MutationCtx;
  member: { clerkUserId: string; clerkOrgId: string };
  today: IsoDate;
  tool: Tool;
  argument: string;
  t: (en: string, th: string) => string;
}
export interface Card {
  title: string;
  lines: string[];
  path: string;
}
export class Denied extends Error {}
export function unwrap<T>(result: TenantFunctionOutcome<T>) {
  if (!result.ok) throw new Denied();
  return result.value;
}
export function status(input: Input, key: string) {
  const labels: Record<string, string> = {
    DRAFT: "ฉบับร่าง",
    SUBMITTED: "ส่งแล้ว",
    APPROVED: "อนุมัติแล้ว",
    REJECTED: "ไม่อนุมัติ",
    WITHDRAWN: "ถอนคำขอแล้ว",
    RETURNED: "ส่งกลับ",
    PENDING: "รออนุมัติ",
    CANCELLATION_REQUESTED: "ขอยกเลิก",
    CANCELLED: "ยกเลิกแล้ว",
    CANCELED: "ยกเลิกแล้ว",
    AWAITING: "รอรับ",
    PARTIAL: "รับบางส่วน",
    CLOCKED_IN: "ลงเวลาเข้าแล้ว",
    CLOCKED_OUT: "ลงเวลาออกแล้ว",
    NOT_CLOCKED_IN: "ยังไม่ลงเวลาเข้า",
    NONWORKING: "วันหยุด",
    UNRESOLVED_OPEN: "มีรายการค้าง",
    NOT_LINKED: "ยังไม่เชื่อมพนักงาน",
    INACTIVE: "พนักงานไม่ใช้งาน",
    TIMEZONE_UNSUPPORTED: "ไม่รองรับเขตเวลา",
  };
  return input.t(key.replaceAll("_", " ").toLowerCase(), labels[key] ?? key);
}
