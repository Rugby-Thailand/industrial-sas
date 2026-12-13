import type { MutationCtx } from "../../_generated/server";
import type { TenantFunctionOutcome } from "../../lib/tenantFunctions";
import type { IsoDate } from "../../model/hr/calendar";
import type { Tool } from "../../model/chat/intent";
import type { ActionButton } from "../../model/chat/messages";
import type { ChatTopic } from "../../model/chat/topics";
import {
  CHAT_ACTIONS,
  REASON_PREFIX,
  doData,
  type ChatAction,
} from "../../model/chat/actions";
export interface Input {
  ctx: MutationCtx;
  member: { clerkUserId: string; clerkOrgId: string };
  today: IsoDate;
  tool: Tool;
  argument: string;
  t: (en: string, th: string) => string;
  /** The chat action level (Ask and do) for a topic. */
  canDo: (topic: ChatTopic) => boolean;
}
export interface Card {
  title: string;
  lines: string[];
  path: string;
  actions?: ActionButton[];
}
/** Action buttons for one record, when the topic's chat level allows them. */
export function actionButtons(
  input: Input,
  target: string,
  actions: readonly ChatAction[],
): Pick<Card, "actions"> {
  if (!actions.length || !input.canDo(CHAT_ACTIONS[actions[0]!].topic))
    return {};
  return {
    actions: actions.map((action) => {
      const { button, reason } = CHAT_ACTIONS[action];
      return {
        label: input.t(button.en, button.th),
        data: doData(action, target),
        ...(reason
          ? { fillIn: input.t(REASON_PREFIX.en, REASON_PREFIX.th) }
          : {}),
      };
    }),
  };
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
