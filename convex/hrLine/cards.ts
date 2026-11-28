import type { Category, Target } from "./policy";

/**
 * Fixed Flex templates (§4.5). Cards carry only a category title, fixed text
 * and URI buttons; never names, dates, statuses, balances or typed text.
 */

export const TITLES: Readonly<Record<Category, string>> = Object.freeze({
  LEAVE: "ขอลา",
  PERSONAL_LEAVE: "ลากิจ",
  CORRECTION: "ขอแก้เวลา",
  REQUESTS: "คำขอของฉัน",
  TASKS: "งานที่ต้องทำ",
  TODAY: "วันนี้ของฉัน",
  MENU: "ทุกเมนู",
});

const DETAIL: Readonly<Record<Target, string>> = Object.freeze({
  LEAVE: "ตรวจรายละเอียดและส่งในโยงกิจ",
  PERSONAL_LEAVE: "ตรวจรายละเอียดและส่งในโยงกิจ",
  CORRECTION: "ตรวจรายละเอียดและส่งในโยงกิจ",
  REQUESTS: "ดูสถานะล่าสุดในโยงกิจ",
  TASKS: "เปิดงานค้างของคุณในโยงกิจ",
  TODAY: "เปิดหน้าวันนี้ของคุณในโยงกิจ",
});

const ACTION: Readonly<Record<Target, string>> = Object.freeze({
  LEAVE: "เปิดในโยงกิจ",
  PERSONAL_LEAVE: "เปิดในโยงกิจ",
  CORRECTION: "เปิดในโยงกิจ",
  REQUESTS: "ตรวจสถานะในโยงกิจ",
  TASKS: "เปิดงานในโยงกิจ",
  TODAY: "เปิดในโยงกิจ",
});

/** Rich-menu order; `MENU` and the linked card list these. */
export const MENU_TARGETS: readonly Target[] = [
  "LEAVE",
  "PERSONAL_LEAVE",
  "CORRECTION",
  "REQUESTS",
  "TASKS",
  "TODAY",
];

const ALT_OPEN = "ผู้ช่วย HR · แตะเพื่อเปิดในโยงกิจ";

export type Button = { readonly target: Target; readonly url: string };
export type LineMessage = Record<string, unknown>;

const text = (value: string, extra: Record<string, unknown> = {}) => ({
  type: "text",
  text: value,
  wrap: true,
  ...extra,
});

const uriButton = (label: string, uri: string, primary: boolean) => ({
  type: "button",
  style: primary ? "primary" : "secondary",
  height: "sm",
  action: { type: "uri", label, uri },
});

const quickReply = {
  items: (["LEAVE", "CORRECTION", "REQUESTS"] as const).map((category) => ({
    type: "action",
    action: {
      type: "postback",
      label: TITLES[category],
      data: `hr:${category}`,
      displayText: TITLES[category],
    },
  })),
};

function bubble(
  title: string,
  detail: string | undefined,
  buttons: readonly Record<string, unknown>[],
  altText: string,
): LineMessage {
  return {
    type: "flex",
    altText,
    contents: {
      type: "bubble",
      body: {
        type: "box",
        layout: "vertical",
        spacing: "sm",
        contents: [
          text(title, { weight: "bold", size: "lg" }),
          ...(detail ? [text(detail, { size: "sm", color: "#555555" })] : []),
        ],
      },
      ...(buttons.length > 0
        ? {
            footer: {
              type: "box",
              layout: "vertical",
              spacing: "sm",
              contents: buttons,
            },
          }
        : {}),
    },
    quickReply,
  };
}

/** One category card with its single handoff button. */
export function categoryCard(button: Button): LineMessage {
  return bubble(
    TITLES[button.target],
    DETAIL[button.target],
    [uriButton(ACTION[button.target], button.url, true)],
    ALT_OPEN,
  );
}

/** Every self-service target; also the linked-success card. */
export function menuCard(
  buttons: readonly Button[],
  title = TITLES.MENU,
): LineMessage {
  return bubble(
    title,
    "เลือกเรื่องที่ต้องการ แล้วตรวจและส่งในโยงกิจ",
    buttons.map((button) =>
      uriButton(TITLES[button.target], button.url, false),
    ),
    ALT_OPEN,
  );
}

export const linkedCard = (buttons: readonly Button[]) =>
  menuCard(buttons, "เชื่อมแล้ว");

export function unboundCard(url: string): LineMessage {
  return bubble(
    "ยังไม่ได้เชื่อมบัญชีโยงกิจ",
    "เชื่อมบัญชีครั้งเดียว แล้วเลือกเรื่องที่ต้องการได้จากเมนู",
    [uriButton("เชื่อมบัญชี", url, true)],
    "ผู้ช่วย HR · เชื่อมบัญชีโยงกิจ",
  );
}

export function disabledCard(): LineMessage {
  return bubble(
    "ยังไม่เปิดใช้ในองค์กรนี้",
    undefined,
    [],
    "ผู้ช่วย HR · ยังไม่เปิดใช้ในองค์กรนี้",
  );
}

/** Reply body; `replyToken` is added at send time and never stored here. */
export const replyBody = (message: LineMessage) =>
  JSON.stringify({ messages: [message] });
