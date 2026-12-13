import { describe, expect, it } from "vitest";

import {
  ALT_TEXT,
  MESSAGE_CATALOGUE,
  MESSAGE_LANGUAGES,
  MESSAGE_TYPES,
  NO_ACCESS_REASONS,
  buildMessage,
  type MessageInput,
  type MessageType,
} from "./messages";

const URL = "https://app.example.test/x";
/** One sample input per message type. */
const SAMPLES: {
  readonly [Type in MessageType]: MessageInput & { type: Type };
} = {
  linkYourAccount: { type: "linkYourAccount", linkUrl: URL },
  linked: { type: "linked", name: "Nattaya", organization: "Siam Steel" },
  linkNotFinished: { type: "linkNotFinished" },
  noLongerLinked: { type: "noLongerLinked", linkUrl: URL },
  switchedOrganization: {
    type: "switchedOrganization",
    organization: "Thai Auto Parts",
  },
  menu: {
    type: "menu",
    topics: [
      { label: "Today", data: "tab=today" },
      { label: "Stock", data: "tab=stock" },
    ],
  },
  answer: {
    type: "answer",
    headline: "3 late",
    title: "Late deliveries · Bang Na",
    lines: ["JOB-2611 · Thai Auto · 12 Dec", "JOB-2618 · KS Metal · 13 Dec"],
    time: "07:45",
    url: URL,
  },
  clarify: {
    type: "clarify",
    question: "Which warehouse?",
    choices: [
      { label: "Bang Na", data: "w=1" },
      { label: "Rayong", data: "w=2" },
      { label: "All", data: "w=*" },
    ],
  },
  openInYongkit: {
    type: "openInYongkit",
    action: "Request leave",
    details: "the leave type",
    url: URL,
  },
  textOnly: { type: "textOnly" },
  confirm: {
    type: "confirm",
    action: "Approve PR-000042",
    lines: ["Steel sheet 1.2 mm × 40 · ฿18,400", "Requested by Nattaya"],
    confirmData: "confirm=abc",
    cancelData: "cancel=abc",
  },
  typeReason: { type: "typeReason", action: "returning PR-000042" },
  done: {
    type: "done",
    headline: "Approved",
    summary: "PR-000042 approved",
    actor: "Somchai",
    url: URL,
  },
  cancelled: { type: "cancelled" },
  changedSince: {
    type: "changedSince",
    summary: "PR-000042 was returned by Preecha",
  },
  cardExpired: { type: "cardExpired" },
  notSaved: {
    type: "notSaved",
    action: "approve PR-000042",
    reason: "The request was already decided.",
    url: URL,
  },
  noAccess: {
    type: "noAccess",
    lock: "chatLevel",
    topic: "Purchase approvals",
    agent: "Purchasing",
  },
  slowDown: { type: "slowDown", time: "09:20" },
  monthlyLimitReached: {
    type: "monthlyLimitReached",
    date: "1 Jan",
    url: URL,
  },
  tryAgain: { type: "tryAgain" },
  chatTurnedOff: {
    type: "chatTurnedOff",
    organization: "Siam Steel Parts",
    url: URL,
  },
};

const placeholders = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("Staff LINE message catalogue", () => {
  it("has the 22 agreed message types", () => {
    expect(MESSAGE_TYPES).toHaveLength(22);
  });

  for (const type of MESSAGE_TYPES)
    for (const language of MESSAGE_LANGUAGES)
      it(`renders ${type} in ${language}`, () => {
        const message = buildMessage(SAMPLES[type], language);
        expect(message.altText).toBe(ALT_TEXT[language]);
        expect(message).toMatchSnapshot();
      });

  it("never puts names or numbers on the lock screen", () => {
    for (const type of MESSAGE_TYPES) {
      const text = JSON.stringify(buildMessage(SAMPLES[type], "en"));
      expect(text).toContain('"altText":"Yongkit: new message"');
    }
    expect(buildMessage(SAMPLES.linked, "th").altText).toBe(
      "โยงกิจ: ข้อความใหม่",
    );
  });

  it("keeps Thai and English wording on the same placeholders", () => {
    for (const type of MESSAGE_TYPES) {
      const { en, th } = MESSAGE_CATALOGUE[type].wording;
      expect(placeholders(th.title), type).toEqual(placeholders(en.title));
      expect(th.lines.length, type).toBe(en.lines.length);
      expect(th.lines.flatMap(placeholders), type).toEqual(
        en.lines.flatMap(placeholders),
      );
    }
    for (const reason of Object.values(NO_ACCESS_REASONS))
      expect(placeholders(reason.th)).toEqual(placeholders(reason.en));
  });

  it("names the lock in No access", () => {
    const text = (lock: "webRight" | "chatLevel" | "agent") =>
      JSON.stringify(buildMessage({ ...SAMPLES.noAccess, lock }, "en"));
    expect(text("webRight")).toContain(
      "Your role doesn't include Purchase approvals.",
    );
    expect(text("chatLevel")).toContain("in chat.");
    expect(text("agent")).toContain("The Purchasing assistant");
  });

  it("offers a date picker or at most 4 choices in Clarify", () => {
    const many = buildMessage(
      {
        type: "clarify",
        question: "Which?",
        choices: Array.from({ length: 6 }, (_, i) => ({
          label: `C${i}`,
          data: `c=${i}`,
        })),
      },
      "en",
    );
    expect(JSON.stringify(many).match(/"type":"postback"/g)).toHaveLength(4);
    const date = buildMessage(
      { type: "clarify", question: "Which day?", date: { data: "d" } },
      "th",
    );
    expect(JSON.stringify(date)).toContain('"type":"datetimepicker"');
    expect(JSON.stringify(date)).toContain("เลือกวันที่");
  });

  it("offers Confirm and Cancel in Changed since only while still possible", () => {
    const still = buildMessage(
      {
        ...SAMPLES.changedSince,
        confirm: { confirmData: "confirm=1", cancelData: "cancel=1" },
      },
      "en",
    );
    expect(JSON.stringify(still)).toContain("confirm=1");
    expect(
      buildMessage(SAMPLES.changedSince, "en").contents,
    ).not.toHaveProperty("footer");
  });
});
