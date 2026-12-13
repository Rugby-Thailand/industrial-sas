import type { ChatTopic } from "./topics";

/**
 * Chat actions (4.8): each calls one existing tenant mutation after a
 * Confirm tap. Pure: labels, postback data and parsing only. Button labels
 * are the web's; `verb` names the change on the confirm card.
 */
type Text = Readonly<Record<"en" | "th", string>>;
interface Action {
  readonly topic: ChatTopic;
  readonly agent: "purchasing" | "hr";
  /** Return and Reject need a reason, as on the web (4.10). */
  readonly reason: boolean;
  readonly button: Text;
  readonly verb: Text;
  readonly done: Text;
}

export const CHAT_ACTIONS = {
  "pr.approve": {
    topic: "purchaseApprovals",
    agent: "purchasing",
    reason: false,
    button: { en: "Approve", th: "อนุมัติ" },
    verb: { en: "Approve", th: "อนุมัติ" },
    done: { en: "Approved", th: "อนุมัติแล้ว" },
  },
  "pr.return": {
    topic: "purchaseApprovals",
    agent: "purchasing",
    reason: true,
    button: { en: "Return for changes", th: "ส่งกลับให้แก้ไข" },
    verb: { en: "Return", th: "ส่งกลับ" },
    done: { en: "Returned", th: "ส่งกลับแล้ว" },
  },
  "pr.reject": {
    topic: "purchaseApprovals",
    agent: "purchasing",
    reason: true,
    button: { en: "Reject", th: "ไม่อนุมัติ" },
    verb: { en: "Reject", th: "ไม่อนุมัติ" },
    done: { en: "Rejected", th: "ไม่อนุมัติแล้ว" },
  },
  "leave.approve": {
    topic: "teamLeave",
    agent: "hr",
    reason: false,
    button: { en: "Approve", th: "อนุมัติ" },
    verb: { en: "Approve", th: "อนุมัติ" },
    done: { en: "Approved", th: "อนุมัติแล้ว" },
  },
  "leave.return": {
    topic: "teamLeave",
    agent: "hr",
    reason: true,
    button: { en: "Return with reason", th: "ส่งคืนพร้อมเหตุผล" },
    verb: { en: "Return", th: "ส่งคืน" },
    done: { en: "Returned", th: "ส่งคืนแล้ว" },
  },
  "correction.certify": {
    topic: "teamLeave",
    agent: "hr",
    reason: false,
    button: { en: "Certify", th: "รับรองเวลา" },
    verb: { en: "Certify", th: "รับรองเวลา" },
    done: { en: "Certified", th: "รับรองเวลาแล้ว" },
  },
  "correction.return": {
    topic: "teamLeave",
    agent: "hr",
    reason: true,
    button: { en: "Return for changes", th: "ส่งกลับให้แก้ไข" },
    verb: { en: "Return", th: "ส่งกลับ" },
    done: { en: "Returned", th: "ส่งกลับแล้ว" },
  },
  "announcement.acknowledge": {
    topic: "myHr",
    agent: "hr",
    reason: false,
    button: { en: "Acknowledge", th: "ยืนยันรับทราบ" },
    verb: { en: "Acknowledge", th: "ยืนยันรับทราบ" },
    done: { en: "Acknowledged", th: "ยืนยันรับทราบแล้ว" },
  },
} as const satisfies Record<string, Action>;
export type ChatAction = keyof typeof CHAT_ACTIONS;
export const CHAT_ACTION_KEYS = Object.keys(CHAT_ACTIONS) as ChatAction[];
export const isChatAction = (key: unknown): key is ChatAction =>
  typeof key === "string" && Object.hasOwn(CHAT_ACTIONS, key);

/** Postback data: an action button, then the confirm card's two buttons. */
export const DO_PREFIX = "do=";
export const CONFIRM_PREFIX = "confirm=";
export const CANCEL_PREFIX = "cancel=";

/** Record ids, or `employeeId~YYYY-MM-DD` for an attendance day. */
const TARGET = /^[A-Za-z0-9_~-]{1,200}$/;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

export const doData = (action: ChatAction, target: string) =>
  `${DO_PREFIX}${action}:${target}`;

export type ParsedAct =
  | {
      readonly kind: "do";
      readonly action: ChatAction;
      readonly target: string;
    }
  | { readonly kind: "confirm" | "cancel"; readonly token: string };

export function parseAct(data: string): ParsedAct | null {
  if (data.startsWith(DO_PREFIX)) {
    const [action, target = ""] = data.slice(DO_PREFIX.length).split(":");
    return isChatAction(action) && TARGET.test(target)
      ? { kind: "do", action, target }
      : null;
  }
  for (const [prefix, kind] of [
    [CONFIRM_PREFIX, "confirm"],
    [CANCEL_PREFIX, "cancel"],
  ] as const) {
    const token = data.slice(prefix.length);
    if (data.startsWith(prefix) && TOKEN.test(token)) return { kind, token };
  }
  return null;
}

export const isActData = (data: string) =>
  [DO_PREFIX, CONFIRM_PREFIX, CANCEL_PREFIX].some((p) => data.startsWith(p));

/** Return and Reject open the keyboard with this text typed (4.10). */
export const REASON_PREFIX: Text = { en: "Reason: ", th: "เหตุผล: " };

/** The typed reason after either language's prefix, or null. */
export function reasonOf(text: string): string | null {
  for (const prefix of Object.values(REASON_PREFIX)) {
    const label = prefix.trim();
    if (text.trimStart().startsWith(label))
      return text.trimStart().slice(label.length).trim().slice(0, 500);
  }
  return null;
}

/** Confirm cards last 10 minutes (4.2). */
export const CONFIRM_TTL_MS = 10 * 60_000;
