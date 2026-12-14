/**
 * The 22 Staff LINE message types and their LINE Flex JSON, in Thai and
 * English. Pure: no I/O. Every message is a reply, and every lock-screen
 * preview reads only "Yongkit: new message", never names or numbers (7.2).
 * Staff LINE → Messages shows this catalogue read-only (7.5).
 */

export const MESSAGE_LANGUAGES = ["th", "en"] as const;
export type MessageLanguage = (typeof MESSAGE_LANGUAGES)[number];

export const ALT_TEXT: Readonly<Record<MessageLanguage, string>> = {
  en: "Yongkit: new message",
  th: "โยงกิจ: ข้อความใหม่",
};

export const MESSAGE_GROUPS = [
  "linking",
  "answers",
  "changes",
  "limits",
] as const;
export type MessageGroup = (typeof MESSAGE_GROUPS)[number];

export const BUTTON_LABELS = {
  linkToYongkit: { en: "Link to Yongkit", th: "เชื่อมบัญชีโยงกิจ" },
  menu: { en: "Menu", th: "เมนู" },
  tryAgain: { en: "Try again", th: "ลองอีกครั้ง" },
  openInYongkit: { en: "Open in Yongkit", th: "เปิดในโยงกิจ" },
  confirm: { en: "Confirm", th: "ยืนยัน" },
  cancel: { en: "Cancel", th: "ยกเลิก" },
  pickDate: { en: "Pick a date", th: "เลือกวันที่" },
} as const satisfies Record<string, Record<MessageLanguage, string>>;
export type ButtonKey = keyof typeof BUTTON_LABELS;

/** Buttons the catalogue lists; `choices` and `topics` are filled per message. */
export type CatalogueButton = ButtonKey | "choices" | "topics";

interface Wording {
  readonly title: string;
  /** `{name}` placeholders are filled when sent; `{lines}` expands to rows. */
  readonly lines: readonly string[];
}

interface CatalogueEntry {
  readonly group: MessageGroup;
  readonly buttons: readonly CatalogueButton[];
  readonly wording: Readonly<Record<MessageLanguage, Wording>>;
}

const entry = (
  group: MessageGroup,
  buttons: readonly CatalogueButton[],
  en: Wording,
  th: Wording,
): CatalogueEntry => ({ group, buttons, wording: { en, th } });

export const MESSAGE_CATALOGUE = {
  linkYourAccount: entry(
    "linking",
    ["linkToYongkit"],
    {
      title: "Link your Yongkit account",
      lines: [
        "Sign in once, then this chat knows you.",
        "The button works for 10 minutes.",
      ],
    },
    {
      title: "เชื่อมบัญชีโยงกิจของคุณ",
      lines: [
        "ลงชื่อเข้าใช้ครั้งเดียว แล้วแชตนี้จะรู้จักคุณ",
        "ปุ่มนี้ใช้ได้ 10 นาที",
      ],
    },
  ),
  linked: entry(
    "linking",
    ["menu"],
    {
      title: "Linked",
      lines: ["Hi {name}", "{organization}", "Your menu is below."],
    },
    {
      title: "เชื่อมแล้ว",
      lines: ["สวัสดี {name}", "{organization}", "เมนูของคุณอยู่ด้านล่าง"],
    },
  ),
  linkNotFinished: entry(
    "linking",
    ["tryAgain"],
    {
      title: "Link not finished",
      lines: ["The button expired or LINE didn't confirm."],
    },
    {
      title: "ยังเชื่อมไม่สำเร็จ",
      lines: ["ปุ่มหมดอายุ หรือ LINE ยังไม่ยืนยัน"],
    },
  ),
  noLongerLinked: entry(
    "linking",
    ["linkToYongkit"],
    {
      title: "This LINE isn't linked anymore",
      lines: ["Ask your admin, or link again."],
    },
    {
      title: "LINE นี้ไม่ได้เชื่อมกับโยงกิจแล้ว",
      lines: ["ถามผู้ดูแล หรือเชื่อมใหม่อีกครั้ง"],
    },
  ),
  switchedOrganization: entry(
    "linking",
    ["menu"],
    {
      title: "Now in {organization}",
      lines: ["Menu and answers use this organization."],
    },
    {
      title: "ตอนนี้อยู่ที่ {organization}",
      lines: ["เมนูและคำตอบจะใช้องค์กรนี้"],
    },
  ),
  menu: entry(
    "answers",
    ["topics"],
    { title: "What do you need?", lines: [] },
    { title: "ต้องการดูอะไร", lines: [] },
  ),
  answer: entry(
    "answers",
    ["openInYongkit"],
    { title: "{headline}", lines: ["{title}", "{lines}", "As of {time}"] },
    { title: "{headline}", lines: ["{title}", "{lines}", "ข้อมูล ณ {time}"] },
  ),
  clarify: entry(
    "answers",
    ["choices"],
    { title: "{question}", lines: [] },
    { title: "{question}", lines: [] },
  ),
  openInYongkit: entry(
    "answers",
    ["openInYongkit"],
    { title: "{action}?", lines: ["Opens Yongkit with {details} filled in."] },
    { title: "{action}?", lines: ["เปิดโยงกิจโดยกรอก{details}ไว้ให้แล้ว"] },
  ),
  textOnly: entry(
    "answers",
    ["menu"],
    {
      title: "Text only for now",
      lines: ["Type your question or use the menu."],
    },
    {
      title: "ตอนนี้รับเฉพาะข้อความ",
      lines: ["พิมพ์คำถาม หรือใช้เมนูด้านล่าง"],
    },
  ),
  confirm: entry(
    "changes",
    ["confirm", "cancel"],
    { title: "Confirm to save", lines: ["{action}?", "{lines}"] },
    { title: "ยืนยันเพื่อบันทึก", lines: ["{action}?", "{lines}"] },
  ),
  typeReason: entry(
    "changes",
    [],
    {
      title: "Type the reason for {action}",
      lines: ["Send it after “Reason:”."],
    },
    {
      title: "พิมพ์เหตุผลที่{action}",
      lines: ["พิมพ์ต่อจาก “เหตุผล:” แล้วส่ง"],
    },
  ),
  done: entry(
    "changes",
    ["openInYongkit"],
    { title: "{headline}", lines: ["{summary}", "History: {actor}, via LINE"] },
    {
      title: "{headline}",
      lines: ["{summary}", "ประวัติ: {actor} ผ่าน LINE"],
    },
  ),
  cancelled: entry(
    "changes",
    [],
    { title: "Cancelled", lines: ["Nothing was saved."] },
    { title: "ยกเลิกแล้ว", lines: ["ยังไม่ได้บันทึกอะไร"] },
  ),
  changedSince: entry(
    "changes",
    ["confirm", "cancel"],
    { title: "Changed since", lines: ["{summary}", "Nothing saved."] },
    { title: "มีการเปลี่ยนแปลง", lines: ["{summary}", "ยังไม่ได้บันทึก"] },
  ),
  cardExpired: entry(
    "changes",
    [],
    {
      title: "This card is no longer active",
      lines: [
        "If you already confirmed, check Yongkit.",
        "Ask again for a new one.",
      ],
    },
    {
      title: "การ์ดนี้หมดอายุแล้ว",
      lines: [
        "ถ้ายืนยันไปแล้ว ตรวจสอบในโยงกิจ",
        "ถามอีกครั้งเพื่อรับการ์ดใหม่",
      ],
    },
  ),
  notSaved: entry(
    "changes",
    ["openInYongkit"],
    { title: "Can't {action}", lines: ["{reason}"] },
    { title: "{action}ไม่ได้", lines: ["{reason}"] },
  ),
  noAccess: entry(
    "limits",
    [],
    { title: "No access", lines: ["{reason}", "Ask your admin."] },
    { title: "ไม่มีสิทธิ์", lines: ["{reason}", "ติดต่อผู้ดูแลระบบ"] },
  ),
  slowDown: entry(
    "limits",
    [],
    { title: "Too many messages", lines: ["Try again at {time}."] },
    { title: "ส่งข้อความถี่เกินไป", lines: ["ลองใหม่เวลา {time}"] },
  ),
  monthlyLimitReached: entry(
    "limits",
    ["openInYongkit"],
    {
      title: "Monthly chat limit reached",
      lines: ["Resets {date}. Use Yongkit on the web."],
    },
    {
      title: "ใช้แชตครบโควตาเดือนนี้แล้ว",
      lines: ["เริ่มใหม่ {date} ใช้โยงกิจบนเว็บได้"],
    },
  ),
  tryAgain: entry(
    "limits",
    ["tryAgain"],
    { title: "Couldn't answer just now", lines: ["Nothing was saved."] },
    { title: "ตอบไม่ได้ในตอนนี้", lines: ["ยังไม่ได้บันทึกอะไร"] },
  ),
  chatTurnedOff: entry(
    "limits",
    ["openInYongkit"],
    {
      title: "Chat is off for {organization}",
      lines: ["Use Yongkit on the web."],
    },
    {
      title: "แชตปิดอยู่สำหรับ {organization}",
      lines: ["ใช้โยงกิจบนเว็บได้"],
    },
  ),
} as const satisfies Record<string, CatalogueEntry>;

export type MessageType = keyof typeof MESSAGE_CATALOGUE;
export const MESSAGE_TYPES = Object.keys(MESSAGE_CATALOGUE) as MessageType[];

/** No access names the lock that stopped the request (1.14). */
export const NO_ACCESS_REASONS = {
  webRight: {
    en: "Your role doesn't include {topic}.",
    th: "บทบาทของคุณไม่มีสิทธิ์ {topic}",
  },
  chatLevel: {
    en: "Your role doesn't include {topic} in chat.",
    th: "บทบาทของคุณใช้ {topic} ในแชตไม่ได้",
  },
  agent: {
    en: "The {agent} assistant can't do this.",
    th: "ผู้ช่วย {agent} ทำรายการนี้ไม่ได้",
  },
} as const satisfies Record<string, Record<MessageLanguage, string>>;
export type ChatLock = keyof typeof NO_ACCESS_REASONS;

/** Postback data for buttons the catalogue defines. */
export const POSTBACK = {
  link: "link",
  menu: "menu",
  retry: "retry",
} as const;

type Postback = { readonly data: string; readonly label: string };
/** An action button on an answer card; `fillIn` opens the keyboard with it typed. */
export type ActionButton = Postback & { readonly fillIn?: string };

export type MessageInput =
  | { readonly type: "linkYourAccount"; readonly linkUrl: string }
  | {
      readonly type: "linked";
      readonly name: string;
      readonly organization: string;
    }
  | { readonly type: "linkNotFinished" }
  | { readonly type: "noLongerLinked"; readonly linkUrl: string }
  | { readonly type: "switchedOrganization"; readonly organization: string }
  | { readonly type: "menu"; readonly topics: readonly Postback[] }
  | {
      readonly type: "answer";
      readonly headline: string;
      readonly title: string;
      readonly lines: readonly string[];
      readonly time: string;
      readonly url: string;
      /** Up to 3 change buttons above Open in Yongkit (4.11). */
      readonly actions?: readonly ActionButton[];
    }
  | {
      readonly type: "clarify";
      readonly question: string;
      /** Up to 4 choices, or a date picker. */
      readonly choices?: readonly Postback[];
      readonly date?: { readonly data: string; readonly initial?: string };
    }
  | {
      readonly type: "openInYongkit";
      readonly action: string;
      readonly details: string;
      readonly url: string;
    }
  | { readonly type: "textOnly" }
  | {
      readonly type: "confirm";
      readonly action: string;
      readonly lines: readonly string[];
      readonly confirmData: string;
      readonly cancelData: string;
    }
  /** After Return or Reject: the keyboard opens with "Reason: " (4.10). */
  | { readonly type: "typeReason"; readonly action: string }
  | {
      readonly type: "done";
      readonly headline: string;
      readonly summary: string;
      readonly actor: string;
      readonly url: string;
    }
  | { readonly type: "cancelled" }
  | {
      readonly type: "changedSince";
      readonly summary: string;
      /** Present while the change is still possible. */
      readonly confirm?: {
        readonly confirmData: string;
        readonly cancelData: string;
      };
    }
  | { readonly type: "cardExpired" }
  | {
      readonly type: "notSaved";
      readonly action: string;
      readonly reason: string;
      readonly url: string;
    }
  | {
      readonly type: "noAccess";
      readonly lock: ChatLock;
      readonly topic: string;
      readonly agent: string;
    }
  | { readonly type: "slowDown"; readonly time: string }
  | {
      readonly type: "monthlyLimitReached";
      readonly date: string;
      readonly url: string;
    }
  | { readonly type: "tryAgain" }
  | {
      readonly type: "chatTurnedOff";
      readonly organization: string;
      readonly url: string;
    };

const COLOR = {
  accent: "#1D4ED8",
  text: "#0F172A",
  muted: "#64748B",
  surface: "#EFF6FF",
} as const;

type Json = Record<string, unknown>;

const LIMIT = { text: 2000, label: 40, data: 300 } as const;
const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

function fill(
  template: string,
  values: Readonly<Record<string, string>>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? values[key]! : match,
  );
}

const textBox = (text: string, style: Json = {}): Json => ({
  type: "text",
  text: clip(text, LIMIT.text) || " ",
  wrap: true,
  size: "sm",
  color: COLOR.text,
  ...style,
});

const uriAction = (label: string, uri: string): Json => ({
  type: "uri",
  label: clip(label, LIMIT.label),
  uri,
});
const postbackAction = (
  label: string,
  data: string,
  fillIn?: string,
): Json => ({
  type: "postback",
  label: clip(label, LIMIT.label),
  data: data.slice(0, LIMIT.data),
  ...(fillIn
    ? { inputOption: "openKeyboard", fillInText: clip(fillIn, 300) }
    : { displayText: clip(label, 300) }),
});

const button = (action: Json, primary: boolean): Json => ({
  type: "button",
  action,
  style: primary ? "primary" : "secondary",
  color: primary ? COLOR.accent : COLOR.surface,
  height: "sm",
});

function bubble(title: string, rows: readonly string[], buttons: Json[]) {
  const contents = [
    textBox(title, { weight: "bold", size: "md", color: COLOR.accent }),
    ...rows.map((row, index) =>
      textBox(row, index === 0 ? {} : { color: COLOR.muted }),
    ),
  ];
  return {
    type: "bubble",
    size: "kilo",
    body: { type: "box", layout: "vertical", spacing: "sm", contents },
    ...(buttons.length
      ? {
          footer: {
            type: "box",
            layout: "vertical",
            spacing: "sm",
            contents: buttons,
          },
        }
      : {}),
  };
}

/** Wording with its placeholders filled; `{lines}` expands in place. */
function words(
  type: MessageType,
  language: MessageLanguage,
  values: Readonly<Record<string, string>> = {},
  lines: readonly string[] = [],
) {
  const wording = MESSAGE_CATALOGUE[type].wording[language];
  return {
    title: fill(wording.title, values),
    rows: wording.lines
      .flatMap((line) => (line === "{lines}" ? lines : [fill(line, values)]))
      .filter((line) => line.length > 0),
  };
}

function buttonsFor(input: MessageInput, language: MessageLanguage): Json[] {
  const label = (key: ButtonKey) => BUTTON_LABELS[key][language];
  const confirmCancel = (confirmData: string, cancelData: string) => [
    button(postbackAction(label("confirm"), confirmData), true),
    button(postbackAction(label("cancel"), cancelData), false),
  ];
  switch (input.type) {
    case "linkYourAccount":
    case "noLongerLinked":
      return [button(uriAction(label("linkToYongkit"), input.linkUrl), true)];
    case "linked":
    case "switchedOrganization":
    case "textOnly":
      return [button(postbackAction(label("menu"), POSTBACK.menu), false)];
    case "linkNotFinished":
      return [button(postbackAction(label("tryAgain"), POSTBACK.link), true)];
    case "tryAgain":
      return [button(postbackAction(label("tryAgain"), POSTBACK.retry), true)];
    case "menu":
      return input.topics.map((topic) =>
        button(postbackAction(topic.label, topic.data), false),
      );
    case "clarify":
      return input.date
        ? [
            button(
              {
                type: "datetimepicker",
                label: label("pickDate"),
                data: input.date.data.slice(0, LIMIT.data),
                mode: "date",
                ...(input.date.initial ? { initial: input.date.initial } : {}),
              },
              true,
            ),
          ]
        : (input.choices ?? [])
            .slice(0, 4)
            .map((choice) =>
              button(postbackAction(choice.label, choice.data), false),
            );
    case "confirm":
      return confirmCancel(input.confirmData, input.cancelData);
    case "changedSince":
      return input.confirm
        ? confirmCancel(input.confirm.confirmData, input.confirm.cancelData)
        : [];
    case "answer":
      return [
        ...(input.actions ?? [])
          .slice(0, 3)
          .map((action, index) =>
            button(
              postbackAction(action.label, action.data, action.fillIn),
              index === 0,
            ),
          ),
        button(
          uriAction(label("openInYongkit"), input.url),
          !input.actions?.length,
        ),
      ];
    case "openInYongkit":
    case "done":
    case "notSaved":
    case "monthlyLimitReached":
    case "chatTurnedOff":
      return [button(uriAction(label("openInYongkit"), input.url), true)];
    case "typeReason":
    case "cancelled":
    case "cardExpired":
    case "noAccess":
    case "slowDown":
      return [];
  }
}

function wordsFor(input: MessageInput, language: MessageLanguage) {
  switch (input.type) {
    case "linked":
      return words(input.type, language, {
        name: input.name,
        organization: input.organization,
      });
    case "switchedOrganization":
    case "chatTurnedOff":
      return words(input.type, language, { organization: input.organization });
    case "answer":
      return words(
        input.type,
        language,
        { headline: input.headline, title: input.title, time: input.time },
        input.lines,
      );
    case "clarify":
      return words(input.type, language, { question: input.question });
    case "openInYongkit":
      return words(input.type, language, {
        action: input.action,
        details: input.details,
      });
    case "confirm":
      return words(input.type, language, { action: input.action }, input.lines);
    case "typeReason":
      return words(input.type, language, { action: input.action });
    case "done":
      return words(input.type, language, {
        headline: input.headline,
        summary: input.summary,
        actor: input.actor,
      });
    case "changedSince":
      return words(input.type, language, { summary: input.summary });
    case "notSaved":
      return words(input.type, language, {
        action: input.action,
        reason: input.reason,
      });
    case "noAccess":
      return words(input.type, language, {
        reason: fill(NO_ACCESS_REASONS[input.lock][language], {
          topic: input.topic,
          agent: input.agent,
        }),
      });
    case "slowDown":
      return words(input.type, language, { time: input.time });
    case "monthlyLimitReached":
      return words(input.type, language, { date: input.date });
    default:
      return words(input.type, language);
  }
}

/** One LINE Flex message for a message type, in the given language. */
export function buildMessage(input: MessageInput, language: MessageLanguage) {
  const { title, rows } = wordsFor(input, language);
  return {
    type: "flex",
    altText: ALT_TEXT[language],
    contents: bubble(title, rows, buttonsFor(input, language)),
  };
}
export type LineMessage = ReturnType<typeof buildMessage>;
