import type { MessageInput } from "../../model/chat/messages";
import type { HandoffTool } from "../../model/chat/intent";

type Text = Readonly<Record<"en" | "th", string>>;

/**
 * Changes chat never makes (4.9): each answers with Open in Yongkit on the
 * screen that does it, filled in as far as the web allows.
 */
const HANDOFFS: Record<
  HandoffTool,
  { action: Text; details: Text; path: (argument: string) => string }
> = {
  "handoff.leave": {
    action: { en: "Request leave", th: "ขอลา" },
    details: { en: "your leave balance", th: "ยอดวันลาของคุณ" },
    path: () => "/hr/requests?kind=leave",
  },
  "handoff.correction": {
    action: { en: "Ask to correct a time", th: "ขอแก้ไขเวลา" },
    details: { en: "that day's recorded times", th: "เวลาที่บันทึกของวันนั้น" },
    path: (date) => (date ? "/hr/time/" + date : "/hr/time"),
  },
  "handoff.clock": {
    action: { en: "Clock in or out", th: "ลงเวลาเข้าหรือออก" },
    details: { en: "today's site", th: "สถานที่ทำงานวันนี้" },
    path: () => "/hr/today",
  },
  "handoff.purchaseRequest": {
    action: { en: "Create a purchase request", th: "สร้างคำขอซื้อ" },
    details: { en: "a new request", th: "คำขอซื้อใหม่" },
    path: () => "/purchasing/requests/new",
  },
};

export function handoff(
  tool: HandoffTool,
  argument: string,
  language: "en" | "th",
  origin: string,
): MessageInput {
  const { action, details, path } = HANDOFFS[tool];
  return {
    type: "openInYongkit",
    action: action[language],
    details: details[language],
    url: origin + "/" + language + path(argument),
  };
}
