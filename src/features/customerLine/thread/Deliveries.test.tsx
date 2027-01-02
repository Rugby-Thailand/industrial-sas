/** What the app says of a delivery by itself, on the page of the chats. */
import { act, fireEvent, screen, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  address,
  byApp,
  change,
  chat,
  closeDesk,
  DAY,
  desk,
  HOUR,
  message,
  MINUTE,
  NOON,
  onPhone,
  openAt,
  openDesk,
  ours,
  say,
  show,
} from "@tests/fixtures/chat-desk";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { nativeBack } from "@tests/fixtures/native-back";
import { ChatsScreen } from "../ChatsScreen";
import { lineWrites, type ChatMessage } from "../lineApi";

beforeEach(() => {
  openDesk();
  desk.chats = [chat("a", { name: "Dock" })];
  openAt("?chat=a");
});
afterEach(closeDesk);

const log = () => within(screen.getByRole("log"));
const row = (id: string) => document.querySelector(`[data-row="${id}"]`)!;
const click = (element: HTMLElement) =>
  act(async () => {
    fireEvent.click(element);
  });
const LEFT = { about: "LEFT" } as const;
const DELIVERED = { about: "DELIVERED" } as const;
/** The server sends it to who may open it. */
const page = { dispatchId: "s1", warehouseId: "w2" } as unknown as NonNullable<
  ChatMessage["delivery"]
>["page"] &
  object;

describe("a note", () => {
  beforeEach(() => {
    desk.messages = {
      a: [
        message("m1"),
        byApp("left", { ...LEFT, page }),
        byApp("there", { ...DELIVERED, pallets: 1 }, { at: NOON }),
      ],
    };
  });

  it("is one line with what happened, and leads to the delivery", async () => {
    const { container } = show(<ChatsScreen />);
    const left = log().getByRole("link", {
      name: "Truck left · S-0012 · 2 pallets · 11:50",
    });
    expect(left).toHaveAttribute(
      "href",
      "/storage-map/arrive?warehouseId=w2&sending=s1",
    );
    // Nobody wrote it, and it has no state of its own.
    expect(row("left")).toHaveTextContent(
      /^Truck left · S-0012 · 2 pallets · 11:50$/,
    );
    expect(row("there")).toHaveTextContent(
      /^Delivered · S-0012 · 1 pallet · 12:00$/,
    );
    expect((await axe(container)).violations).toEqual([]);
  });

  it("is only words for somebody who may not open it", () => {
    show(<ChatsScreen />, "th");
    expect(log().getAllByRole("link")).toHaveLength(1);
    expect(row("there").querySelector("a, .text-link")).toBeNull();
    expect(row("left")).toHaveTextContent(
      /^รถออกแล้ว · S-0012 · 2 พาเลท · 11:50$/,
    );
    expect(row("there")).toHaveTextContent(
      /^ส่งถึงแล้ว · S-0012 · 1 พาเลท · 12:00$/,
    );
  });

  it("goes back to the same chat, and from there to the list", async () => {
    onPhone();
    openAt("?list=ALL", "/en/dashboard");
    show(<ChatsScreen />);
    await click(screen.getByRole("button", { name: /Dock/ }));
    const link = log().getByRole("link", { name: /^Truck left/ });
    const chatNow = address();
    // What the link does in the app.
    await act(async () => {
      window.history.pushState({}, "", `/en${link.getAttribute("href")}`);
      window.dispatchEvent(new Event("test:address"));
    });
    await nativeBack();
    expect(address()).toBe(chatNow);
    expect(log().getByText("Words of m1")).toBeInTheDocument();
    await nativeBack();
    expect(address()).toBe("/en/master-data/customers/line?list=ALL");
  });
});

describe("the question", () => {
  const only = (...asked: Parameters<typeof byApp>) => {
    desk.messages = { a: [message("m1"), byApp(...asked)] };
    return show(<ChatsScreen />);
  };

  it("says that the app sent it, and not a person", () => {
    only("q");
    expect(row("q")).toHaveTextContent(
      /^The appDid everything arrive\?11:50Sent$/,
    );
  });

  it("says when it goes out, until it is on its way", async () => {
    only("q", { leavesAt: NOON + 20 * HOUR }, { state: "WAITING" });
    expect(row("q")).toHaveTextContent(/11:50Goes out: Tomorrow 08:00$/);
    await change((now) => {
      now.messages.a = [
        byApp("q", { leavesAt: NOON - MINUTE }, { state: "WAITING" }),
      ];
    });
    expect(row("q")).toHaveTextContent(/11:50On its way$/);
  });

  it.each([
    ["LINE_LIMIT_REACHED", /^Not sent11:50The company's LINE messages/],
    ["LINE_NOT_ALLOWED", /^Not sent11:50Whoever sent the goods no longer/],
    ["LINE_NOT_SURE", /^May not have arrived11:50LINE did not say whether/],
  ] as const)("says why it did not go: %s", (reason, words) => {
    // The server never gives it that time, and would refuse the tap.
    const late = { sendAgainUntil: NOON + HOUR };
    const { container } = only("q", {}, { state: "FAILED", reason, ...late });
    expect(row("q").textContent?.split("arrive?")[1]).toMatch(words);
    expect(log().queryByRole("button", { name: "Send again" })).toBeNull();
    expect(container).not.toHaveTextContent("before you send it again");
  });

  it("says what was answered, by whom, and when", () => {
    const at = NOON;
    const by = "Ann";
    const asked = (id: string, of: Parameters<typeof byApp>[1]) =>
      byApp(id, of, { at: NOON - 10 * MINUTE });
    desk.messages = {
      a: [
        asked("pressed", { answered: { at, by, counts: true } }),
        asked("somebody", { answered: { at, by: null, counts: true } }),
        asked("all", { said: { at, by: "Nok", all: true } }),
        asked("short", {
          answered: { at, by, counts: false },
          said: { at: NOON + DAY, by: "Nok", all: false },
        }),
      ],
    };
    show(<ChatsScreen />);
    const end = (id: string) => row(id).textContent?.split("Sent").at(-1);
    expect(end("pressed")).toBe("Ann pressed “All arrived” · 12:00");
    expect(end("somebody")).toBe(
      "Someone in the group pressed “All arrived” · 12:00",
    );
    expect(end("all")).toBe("Nok confirmed that all arrived · 12:00");
    // The last word, which is a day later.
    expect(end("short")).toBe("Nok said that not all arrived · Tomorrow 12:00");
  });

  it("only says what was pressed once it does not count any more", async () => {
    const pressed = (counts: boolean) =>
      byApp("q", { answered: { at: NOON, by: "Ann", counts } });
    desk.messages = { a: [pressed(true)] };
    show(<ChatsScreen />);
    const line = () => log().getByText(/^Ann pressed/).parentElement!;
    expect(line()).toHaveClass("text-success");
    expect(line().querySelector("svg")).not.toBeNull();
    await change((now) => {
      now.messages.a = [pressed(false)];
    });
    expect(line()).toHaveTextContent("Ann pressed “All arrived” · 12:00");
    expect(line()).toHaveClass("text-muted");
    expect(line()).not.toHaveClass("text-success");
    expect(line().querySelector("svg")).toBeNull();
  });

  it("does all of this in Thai", async () => {
    desk.messages = {
      a: [
        byApp("waits", { leavesAt: NOON + HOUR }, { state: "WAITING" }),
        byApp("pressed", { answered: { at: NOON, by: "Ann", counts: true } }),
        byApp("short", { said: { at: NOON, by: "Nok", all: false } }),
        byApp("late", {}, { state: "FAILED", reason: "LINE_NOT_ALLOWED" }),
      ],
    };
    const { container } = show(<ChatsScreen />, "th");
    expect(row("waits")).toHaveTextContent(/^ระบบ.*จะส่ง วันนี้ 13:00$/);
    expect(row("pressed")).toHaveTextContent(/Ann กด “ถึงครบ” · 12:00$/);
    expect(row("short")).toHaveTextContent(/Nok แจ้งว่าถึงไม่ครบ · 12:00$/);
    expect(row("late")).toHaveTextContent(
      /คนที่ปล่อยรถหรือแจ้งว่าส่งถึง ไม่มีสิทธิ์จัดการของแล้ว$/,
    );
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe("what somebody has read", () => {
  const NO_ANSWER = { ok: true, value: { waitedSince: NOON } } as const;
  const noAnswer = () =>
    registerTestMutation(
      lineWrites.noAnswer,
      vi.fn(async (_: { seen?: string }) => NO_ANSWER),
    );

  it("is never a line of the app, which can go away or move", async () => {
    desk.chats = [chat("a", { waitingSince: NOON - HOUR })];
    desk.messages = {
      a: [
        message("m1"),
        byApp("q", {}, { state: "WAITING" }),
        byApp("n", LEFT),
      ],
    };
    const taken = noAnswer();
    show(<ChatsScreen />);
    await click(screen.getByRole("button", { name: "No answer needed" }));
    expect(taken).toHaveBeenCalledWith({ chatId: "a", seen: "m1" });
  });

  it("is what the list has last in a chat where only the app wrote", async () => {
    const q = byApp("q");
    desk.chats = [
      chat("a", {
        ...{ waitingSince: NOON - HOUR, reminded: true },
        last: { ...q, messageId: q._id },
      }),
    ];
    desk.messages = { a: [q] };
    const taken = noAnswer();
    show(<ChatsScreen />);
    await click(screen.getByRole("button", { name: "No answer needed" }));
    expect(taken).toHaveBeenCalledWith({ chatId: "a", seen: "q" });
  });
});

describe("what is read out", () => {
  const spoken = () =>
    within(screen.getByRole("region", { name: "Dock" }))
      .getAllByRole("status")
      .map(({ textContent }) => textContent)
      .join("");

  it("is nothing from the app, and no old message when that goes away", async () => {
    desk.messages = { a: [message("m1")] };
    show(<ChatsScreen />);
    await say("a", byApp("n", DELIVERED));
    await say("a", byApp("q", {}, { state: "WAITING" }));
    expect(spoken()).toBe("");
    await change((now) => {
      now.messages.a = [message("m1")];
    });
    expect(spoken()).toBe("");
    await say("a", message("m2"));
    expect(spoken()).toBe("Wipa: Words of m2");
  });

  it("is no old message when a question that was there first goes away", async () => {
    desk.messages = {
      a: [message("m1"), byApp("q", {}, { state: "WAITING" })],
    };
    show(<ChatsScreen />);
    await change((now) => {
      now.messages.a = [message("m1")];
    });
    expect(spoken()).toBe("");
  });
});

describe("the line in the list", () => {
  const list = (last: Partial<ChatMessage>, locale?: "en" | "th") => {
    desk.messages = { a: [message("m1")] };
    const shown = byApp("q", {}, last);
    desk.chats = [
      chat("a", {
        ...{ kind: "PERSON", lineName: "Somchai", waitingSince: NOON },
        last: { ...shown, messageId: shown._id },
      }),
    ];
    show(<ChatsScreen />, locale);
    return screen.getByTestId("chat-row");
  };

  it("says that the app asked, as nobody else did", () => {
    expect(list({})).toHaveTextContent("The app: Did everything arrive?");
  });

  it("is never empty", () => {
    expect(list({ text: undefined as never })).toHaveTextContent(
      "The app: Asked whether all arrived",
    );
  });

  it("is so in Thai", () => {
    expect(list({ text: undefined as never }, "th")).toHaveTextContent(
      "ระบบ: ถามว่าของถึงครบไหม",
    );
  });
});

it("says that new messages came for what somebody wrote, not for the app", async () => {
  const q = byApp("q", {}, { state: "WAITING" });
  desk.messages = { a: [message("m1"), ours("m2"), q] };
  show(<ChatsScreen />);
  const scroller = document.querySelector<HTMLElement>("[data-thread]")!;
  Object.defineProperties(scroller, {
    scrollHeight: { configurable: true, value: 2_000 },
    clientHeight: { configurable: true, value: 400 },
  });
  await act(async () => {
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);
  });
  const nothingNew = () =>
    expect(
      screen.getByRole("button", { name: "Newest message" }),
    ).toBeInTheDocument();
  await say("a", byApp("n", LEFT));
  nothingNew();
  // The question is taken back, and another one comes.
  await change((now) => {
    now.messages.a = now.messages.a!.filter(({ _id }) => _id !== q._id);
  });
  nothingNew();
  await say("a", byApp("q2"));
  nothingNew();
  await say("a", message("m3"));
  expect(
    screen.getByRole("button", { name: "New messages" }),
  ).toBeInTheDocument();
});
