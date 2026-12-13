import type { MessageInput } from "../../model/chat/messages";
import { TAB_BUTTONS, type MenuLanguage } from "../../model/chat/menuLayout";
import {
  CHOICE_PREFIX,
  isHandoff,
  tools,
  type Tool,
  type Intent,
} from "../../model/chat/intent";
import { timezoneOffsetMinutes } from "../../model/hr/calendar";
import { businessDate } from "../../model/finishedGoods/dailyHistory";
import type { askAccess } from "../../authorization";
import type { ChatTopic } from "../../model/chat/topics";
import { handoff } from "./handoff";
import { people } from "./people";
import { inventory } from "./inventory";
import { purchases } from "./purchases";
import { Denied, type Input, type Card } from "./shared";

type Reply = {
  agent: "warehouse" | "hr" | "purchasing" | "yongkit";
  messages: MessageInput[];
};
export async function answer(
  scope: Pick<Input, "ctx" | "member"> & {
    language: MenuLanguage;
    origin: string;
    timezone: string;
    intent: Intent;
    access: Awaited<ReturnType<typeof askAccess>>;
    /** The Ask-and-do level; without it, answers carry no action buttons. */
    canDo?: (topic: ChatTopic) => { readonly allowed: boolean };
  },
): Promise<Reply> {
  const { language, origin, timezone, intent, access } = scope;
  const t = (en: string, th: string) => (language === "th" ? th : en);
  const label = (tool: Tool) =>
    Object.values(TAB_BUTTONS)
      .flat()
      .find((b) => b.id === tool)?.label[language] ??
    {
      "waiting.leave": t("Review leave", "ตรวจคำขอลา"),
      "handoff.leave": t("Request leave", "ขอลา"),
      "handoff.correction": t("Correct a time", "ขอแก้ไขเวลา"),
      "handoff.clock": t("Clock in or out", "ลงเวลา"),
      "handoff.purchaseRequest": t("New purchase request", "สร้างคำขอซื้อ"),
    }[tool as string] ??
    t("Corrections", "แก้ไขเวลา");

  if (intent.tool === "clarify")
    return {
      agent: "yongkit",
      messages: [
        {
          type: "clarify",
          question: intent.date
            ? t("Which delivery date?", "ต้องการดูวันส่งวันไหน")
            : t("What would you like to check?", "ต้องการตรวจสอบเรื่องไหน"),
          ...(intent.date
            ? { date: { data: CHOICE_PREFIX + "today.deliveries" } }
            : {
                choices: intent.choices.map((key) => ({
                  data: CHOICE_PREFIX + key,
                  label: label(key),
                })),
              }),
        },
      ],
    };
  const { tool, argument } = intent;
  const topic = tools[tool];
  const agent =
    topic === "today" || topic === "stock"
      ? "warehouse"
      : topic === "myHr" || topic === "teamLeave"
        ? "hr"
        : "purchasing";
  const gate = access(topic);
  const includeLeave =
    tool === "waiting.approvals" && access("teamLeave").allowed;
  const denied = (lock: "agent" | "chatLevel" | "webRight"): Reply => ({
    agent,
    messages: [
      {
        type: "noAccess",
        topic: label(tool),
        agent:
          agent === "warehouse"
            ? t("Warehouse", "คลังสินค้า")
            : agent === "hr"
              ? "HR"
              : t("Purchasing", "จัดซื้อ"),
        lock,
      },
    ],
  });
  if (!gate.allowed && !includeLeave) return denied(gate.lock);
  if (isHandoff(tool))
    return {
      agent,
      messages: [handoff(tool, argument, language, scope.origin)],
    };
  if (tool === "stock.find" && !argument)
    return {
      agent,
      messages: [
        {
          type: "clarify",
          question: t(
            "Which SKU? Type Stock: followed by the SKU.",
            "สินค้าอะไร พิมพ์ สต็อก: ตามด้วยรหัสสินค้า",
          ),
        },
      ],
    };
  const now = Date.now();
  const offset = timezoneOffsetMinutes(timezone);
  const time = new Date(now + (offset.ok ? offset.value : 420) * 60000)
    .toISOString()
    .slice(11, 16);
  const input: Input = {
    ...scope,
    t,
    tool,
    argument,
    today: businessDate(timezone, now),
    canDo: (key) => scope.canDo?.(key).allowed ?? false,
  };
  let cards: Card[] = [];
  try {
    if (gate.allowed)
      cards = await (agent === "warehouse"
        ? inventory(input)
        : agent === "hr"
          ? people(input)
          : purchases(input));
    if (includeLeave) {
      const leave = await people({ ...input, tool: "waiting.leave" });
      cards = [...cards.slice(0, leave.length ? 9 : 10), ...leave];
    }
  } catch (error) {
    if (error instanceof Denied) return denied("webRight");
    throw error;
  }
  const emptyPaths: Partial<Record<Tool, string>> = {
    "stock.find": "/finished-goods",
    "waiting.myRequest": "/purchasing?view=mine",
    "waiting.approvals": gate.allowed
      ? "/purchasing?view=approvals"
      : "/hr/leave/review",
    "waiting.arriving": "/purchasing?view=receiving",
    "waiting.leave": "/hr/leave/review",
    "myHr.announcements": "/hr/announcements",
    "myHr.corrections": "/hr/requests",
    "myHr.requests": "/hr/leave",
  };
  const path = emptyPaths[tool] ?? "/finished-goods/dashboard";
  if (!cards.length)
    cards.push({
      title: t("No matching items", "ไม่พบรายการ"),
      lines: [],
      path,
    });
  return {
    agent: !gate.allowed ? "hr" : agent,
    messages: cards.slice(0, 10).map((card) => ({
      type: "answer",
      title: card.title,
      headline: label(tool),
      lines: card.lines,
      time,
      url: origin + "/" + language + card.path,
      ...(card.actions?.length ? { actions: card.actions } : {}),
    })),
  };
}
