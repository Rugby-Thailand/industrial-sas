/** Reading a chat, on the page of the chats. */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  address,
  askedNow,
  byApp,
  change,
  chooseFrom,
  commitChat,
  chat,
  closeDesk,
  DAY,
  desk,
  grant,
  held,
  HOUR,
  message,
  MINUTE,
  NOON,
  onPhone,
  onTablet,
  openAt,
  openDesk,
  ours,
  say,
  show,
  withoutWarehouse,
} from "@tests/fixtures/chat-desk";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { chooseOption } from "@tests/fixtures/select-control";
import { nativeBack } from "@tests/fixtures/native-back";
import { isGuardTraversal } from "@/lib/navigationGuard";
import { ChatsScreen } from "../ChatsScreen";
import { lineRefs, lineWrites, type ChatMessage } from "../lineApi";

beforeEach(() => {
  openDesk();
  desk.chats = [chat("a", { name: "Dock" })];
  desk.messages = { a: [message("m1")] };
  openAt("?chat=a");
});
afterEach(closeDesk);

const click = (element: HTMLElement) =>
  act(async () => {
    fireEvent.click(element);
  });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const log = () => within(screen.getByRole("log"));
const person = (n: number) => `person-${n}` as ChatMessage["personId"] & string;
const file = (fields: Partial<ChatMessage["files"][number]> = {}) => ({
  state: "READY" as const,
  ...fields,
});
const OK = { ok: true, value: null } as const;

/**
 * Rows have a height here, as in a browser: 100 px each, unless `tall` says
 * otherwise, under 40 px of the line above them.
 */
function layout() {
  const tall = new Map<string, number>();
  const observers = new Set<() => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly changed: () => void) {}
      observe() {
        observers.add(this.changed);
      }
      unobserve() {}
      disconnect() {
        observers.delete(this.changed);
      }
    },
  );
  const scroller = () => document.querySelector<HTMLElement>("[data-thread]")!;
  const rowsOf = () => [
    ...document.querySelectorAll<HTMLElement>("[data-row]"),
  ];
  const height = (row: HTMLElement) => tall.get(row.dataset.row!) ?? 100;
  const topOf = (row: HTMLElement) => {
    let top = 40;
    for (const one of rowsOf()) {
      if (one === row) return top;
      top += height(one);
    }
    return top;
  };
  const total = () => 40 + rowsOf().reduce((sum, row) => sum + height(row), 0);
  const stub = (name: string, read: (element: HTMLElement) => number) =>
    vi
      .spyOn(HTMLElement.prototype, name as "offsetTop", "get")
      .mockImplementation(function (this: HTMLElement) {
        return read(this);
      });
  const spies = [
    stub("offsetTop", (one) => (one.dataset.row ? topOf(one) : 0)),
    stub("offsetHeight", (one) => (one.dataset.row ? height(one) : 0)),
  ];
  // These two belong to every element, so only the chat has them here.
  const give = (name: string, read: () => number) =>
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return this.dataset.thread === undefined ? 0 : read();
      },
    });
  give("clientHeight", () => 400);
  give("scrollHeight", total);
  return {
    /** How far from the top of the chat's window this message is. */
    place: (id: string) =>
      topOf(rowsOf().find((row) => row.dataset.row === id)!) -
      Math.min(scroller().scrollTop, total() - 400),
    scrollTo: (top: number) =>
      act(async () => {
        scroller().scrollTop = top;
        fireEvent.scroll(scroller());
      }),
    grow: (id: string, to: number) =>
      act(async () => {
        tall.set(id, to);
        for (const changed of observers) changed();
      }),
    undo: () => {
      for (const spy of spies) spy.mockRestore();
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
    },
  };
}

describe("scrolling", () => {
  let page: ReturnType<typeof layout>;
  const many = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) =>
      message(`n${from + i}`, {
        at: NOON - 5 * HOUR + (from + i) * MINUTE,
      }),
    );
  beforeEach(() => {
    page = layout();
    desk.messages = { a: many(1, 100) };
  });
  afterEach(() => page.undo());

  it("opens at the newest, and stays there while new ones come and grow", async () => {
    show(<ChatsScreen />);
    expect(page.place("n100")).toBe(300);
    await say("a", message("new", { at: NOON }));
    expect(page.place("new")).toBe(300);
    await page.grow("new", 250);
    expect(page.place("new")).toBe(150);
    expect(
      screen.queryByRole("button", { name: /Newest|New messages/ }),
    ).toBeNull();
  });

  it("leaves somebody alone who reads older ones, and says that new ones came", async () => {
    show(<ChatsScreen />);
    await page.scrollTo(1_000);
    const before = page.place("n85");
    expect(button("Newest message")).toBeInTheDocument();
    await say("a", message("new", { at: NOON }));
    expect(page.place("n85")).toBe(before);
    await click(button("New messages"));
    expect(page.place("new")).toBe(300);
    expect(
      screen.queryByRole("button", { name: /Newest|New messages/ }),
    ).toBeNull();
  });

  it("loads older ones above without a jump, also when their photos grow", async () => {
    show(<ChatsScreen />);
    expect(log().queryByText("Words of n70")).toBeNull();
    await page.scrollTo(300);
    expect(log().getByText("Words of n41")).toBeInTheDocument();
    // What was in view is where it was: the third message, 60 px down.
    expect(page.place("n73")).toBe(-60);
    await page.grow("n50", 300);
    expect(page.place("n73")).toBe(-60);
  });

  /** Without these, and with these at the end. */
  const swap = (gone: readonly string[], ...more: ChatMessage[]) =>
    change((now) => {
      now.messages.a = [
        ...now.messages.a!.filter(({ _id }) => !gone.includes(_id)),
        ...more,
      ];
    });
  /** The chat with these after its 90th message, and the first one on top. */
  const readingAt = async (...rows: readonly ChatMessage[]) => {
    desk.messages = { a: [...many(1, 90), ...rows, ...many(91, 100)] };
    show(<ChatsScreen />);
    await page.scrollTo(1_000);
    const { _id: first } = rows[0]!;
    await page.scrollTo(1_000 + page.place(first) + 50);
    expect(page.place(first)).toBe(-50);
  };
  const soon = NOON - 5 * HOUR + 90 * MINUTE;

  it("stays where somebody reads when a note goes away", async () => {
    await readingAt(byApp("note", { about: "LEFT" }, { at: soon }));
    const before = page.place("n91");
    await swap(["note"]);
    expect(page.place("n91")).toBe(before);
  });

  it("stays there when a question moves down to when it leaves", async () => {
    const q = byApp("q", {}, { at: soon, state: "WAITING" });
    await readingAt(q);
    const before = page.place("n91");
    await swap(["q"], { ...q, at: NOON, state: "SENT" });
    expect(page.place("n91")).toBe(before);
  });

  it("stays there when the message on top is deleted, each time", async () => {
    await readingAt(message("x", { at: soon }), message("y", { at: soon }));
    const before = page.place("n91");
    await swap(["x"]);
    expect(page.place("n91")).toBe(before);
    // Something comes between, and then all above it go at once.
    await change((now) => {
      const rows = now.messages.a!;
      const place = rows.findIndex(({ _id }) => _id === "n92");
      rows.splice(place, 0, byApp("between", { about: "LEFT" }, { at: soon }));
      now.messages.a = [...rows];
    });
    expect(page.place("n91")).toBe(before);
    const below = page.place("n92");
    await swap(["n90", "y", "n91"]);
    expect(page.place("n92")).toBe(below);
  });

  it("stays there when all that is in view is from the app", async () => {
    const notes = Array.from({ length: 8 }, (_, i) =>
      byApp(`note${i}`, { about: "LEFT" }, { at: soon }),
    );
    await readingAt(...notes);
    const before = page.place("note5");
    await swap(["note0", "note1"]);
    expect(page.place("note5")).toBe(before);
  });

  it("asks for two pages at most, however far somebody reads", async () => {
    show(<ChatsScreen />);
    for (const _ of [1, 2, 3, 4]) await page.scrollTo(0);
    expect(log().getByText("Words of n1")).toBeInTheDocument();
    expect(log().getByText("Start of the chat")).toBeInTheDocument();
    expect(log().getAllByText(/^Words of n/)).toHaveLength(100);
    expect(askedNow(lineRefs.messages)).toHaveLength(2);
  });

  it("offers the older ones again when they did not load", async () => {
    show(<ChatsScreen />);
    await change((now) => now.failed.add("customerLine/chatMessages:list"));
    // What is there stays.
    expect(log().getByText("Words of n100")).toBeInTheDocument();
    await page.scrollTo(0);
    expect(button("Older messages did not load")).toBeEnabled();
  });

  it("asks once more at a tap, and not by itself", async () => {
    show(<ChatsScreen />);
    desk.failed.add("customerLine/chatMessages:list");
    await page.scrollTo(0);
    await click(button("Older messages did not load"));
    expect(button("Older messages did not load")).toBeEnabled();

    desk.failed.clear();
    await page.scrollTo(10);
    expect(log().queryByText("Words of n70")).toBeNull();
    await click(button("Older messages did not load"));
    expect(log().getByText("Words of n70")).toBeInTheDocument();
  });

  it("lets go of them when so much came that they are not next to it", async () => {
    show(<ChatsScreen />);
    await page.scrollTo(0);
    expect(askedNow(lineRefs.messages)).toHaveLength(2);
    await page.scrollTo(5_000);
    await say(
      "a",
      ...Array.from({ length: 40 }, (_, index) => message(`x${index}`)),
    );
    expect(log().queryByText("Words of n100")).toBeNull();
    expect(askedNow(lineRefs.messages)).toEqual([{ chatId: "a" }]);
  });
});

describe("who wrote", () => {
  it("tells two people with one name apart, and somebody LINE did not name", () => {
    const { personId: _nobody, ...unnamed } = message("m4", { by: null });
    desk.messages = {
      a: [
        message("m1", { by: "Ann", personId: person(1) }),
        message("m2", { by: "Ann", personId: person(2) }),
        message("m3", { by: "Wipa", personId: person(3) }),
        unnamed,
        ours("m5"),
        ours("m6", { mine: true }),
      ],
    };
    show(<ChatsScreen />);
    const senders = log()
      .getAllByText(/^(Ann|Wipa|Someone|Nok|You)/)
      .map(({ textContent }) => textContent);
    expect(senders).toEqual([
      "Ann (1)",
      "Ann (2)",
      "Wipa",
      "Someone in the group",
      "Nok",
      "You",
    ]);
  });

  it("reads out what others write while it is open, and only that", async () => {
    show(<ChatsScreen />);
    const spoken = () =>
      within(screen.getByRole("region", { name: "Dock" }))
        .getAllByRole("status")
        .map(({ textContent }) => textContent)
        .join("");
    expect(spoken()).toBe("");
    await say("a", ours("mine", { mine: true }));
    expect(spoken()).toBe("");
    await say("a", message("m2", { text: "Thank you" }));
    expect(spoken()).toBe("Wipa: Thank you");
  });
});

describe("what a message has", () => {
  const only = (fields: Partial<ChatMessage>) => {
    desk.messages = { a: [message("m1", fields)] };
  };

  it("is links that open safely, and never a script", () => {
    only({ text: "See https://a.test/x. Or javascript:alert(1)" });
    show(<ChatsScreen />);
    const links = log().getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://a.test/x");
    expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");
    expect(links[0]).toHaveAttribute("target", "_blank");
  });

  it("is a file that is coming, too large or gone", () => {
    desk.messages = {
      a: (["LOADING", "TOO_LARGE", "GONE"] as const).map((state) =>
        message(state, {
          kind: "FILE",
          text: undefined as never,
          files: [file({ state, name: `${state}.pdf` })],
        }),
      ),
    };
    show(<ChatsScreen />);
    expect(log().getByText("LOADING.pdf").parentElement).toHaveTextContent(
      "Loading",
    );
    expect(log().getByText("TOO_LARGE.pdf").parentElement).toHaveTextContent(
      "Over 50 MB. Open it in LINE.",
    );
    expect(log().getByText("GONE.pdf").parentElement).toHaveTextContent(
      "LINE does not have this file any more",
    );
    expect(log().queryByRole("link")).toBeNull();
  });

  it("is a file that opens, and a photo that opens large", async () => {
    desk.messages = {
      a: [
        message("doc", {
          kind: "FILE",
          files: [file({ name: "order.pdf", type: "application/pdf" })],
        }),
        message("pic", {
          kind: "IMAGE",
          files: [file({ type: "image/jpeg" })],
        }),
      ],
    };
    show(<ChatsScreen />);
    const link = await log().findByRole("link", { name: "Open order.pdf" });
    expect(link).toHaveAttribute("href", "https://files.test/doc/0");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await click(button(/Open the photo/));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("img")).toHaveAttribute(
      "src",
      "https://files.test/pic/0",
    );
    // Back closes the photo and not the chat.
    await nativeBack();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(address()).toBe("/en/master-data/customers/line?chat=a");
  });

  it("is asked for only near the screen", async () => {
    const rows: Element[] = [];
    let seen: (entries: object[]) => void = () => undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(changed: typeof seen) {
          seen = changed;
        }
        observe(row: Element) {
          rows.push(row);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    const files = registerTestMutation(
      lineWrites.files,
      vi.fn(async () => ({ ok: true, value: [] })),
    );
    desk.messages = {
      a: ["p1", "p2"].map((id) =>
        message(id, { kind: "IMAGE", files: [file({ type: "image/png" })] }),
      ),
    };
    show(<ChatsScreen />);
    await act(async () => {});
    expect(rows).toHaveLength(2);
    expect(files).not.toHaveBeenCalled();
    await act(async () => seen([{ target: rows[1], isIntersecting: true }]));
    expect(files).toHaveBeenCalledWith({ chatId: "a", messageIds: ["p2"] });
    expect(files).toHaveBeenCalledTimes(1);
  });

  it("is a note that it was deleted or changed", () => {
    desk.messages = {
      a: [
        message("m1", { deleted: true, text: "Gone words" }),
        message("m2", { editedAt: NOON, at: NOON }),
      ],
    };
    show(<ChatsScreen />);
    expect(log().getByText("Wipa deleted a message")).toBeInTheDocument();
    expect(log().queryByText("Gone words")).toBeNull();
    expect(log().getByText(/^Edited/)).toBeInTheDocument();
  });

  it("is a place on the map, and a quotation for those who may open it", () => {
    desk.messages = {
      a: [
        message("m1", {
          kind: "PLACE",
          place: { title: "Gate 4", latitude: 13.5, longitude: 100.25 },
        }),
        ours("m2", {
          kind: "PAPER",
          paper: {
            quotationId: "q1" as never,
            number: "QT-7",
            versionNo: 2,
          },
        }),
      ],
    };
    const { unmount } = show(<ChatsScreen />);
    expect(log().getByRole("link", { name: /Gate 4/ })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/search/?api=1&query=13.5%2C100.25",
    );
    expect(log().getByText("Quotation QT-7")).toBeInTheDocument();
    expect(log().queryByRole("link", { name: /QT-7/ })).toBeNull();
    unmount();
    grant("sales.quotation.contact");
    show(<ChatsScreen />);
    expect(log().getByRole("link", { name: /QT-7/ })).toBeInTheDocument();
  });
});

describe("an answer that did not go", () => {
  const again = vi.fn<(args: object) => Promise<unknown>>();
  beforeEach(() => {
    again.mockReset().mockResolvedValue(OK);
    registerTestMutation(lineWrites.again, again);
    desk.messages = {
      a: [
        ours("f1", { state: "FAILED", reason: "LINE_BUSY" }),
        ours("f2", { state: "FAILED", reason: "LINE_REFUSED" }),
      ],
    };
  });
  const buttons = () => log().getAllByRole("button", { name: "Send again" });

  it("says that the person blocked the account, where there is only one", async () => {
    desk.chats = [chat("a", { kind: "PERSON", lineName: "Dock" })];
    desk.messages = {
      a: [ours("f1", { state: "FAILED", reason: "LINE_CHAT_CLOSED" })],
    };
    registerTestMutation(lineWrites.again, async () => ({
      ok: true,
      value: { code: "LINE_CHAT_CLOSED" },
    }));
    show(<ChatsScreen />);
    const words = "This person blocked the company's LINE account.";
    expect(log().getByText(words)).toBeInTheDocument();
    await click(button("Send again"));
    expect(log().getByText(words)).toBeInTheDocument();
    expect(log().queryByText(/is not in this chat any more/)).toBeNull();
  });

  it("says why, and goes again one at a time", async () => {
    const answer = held<unknown>();
    again.mockReturnValue(answer.promise);
    show(<ChatsScreen />);
    expect(log().getByText("LINE was too busy.")).toBeInTheDocument();
    await act(async () => {
      for (const one of buttons()) {
        fireEvent.click(one);
        fireEvent.click(one);
      }
    });
    expect(again.mock.calls).toEqual([
      [{ chatId: "a", messageId: "f1", seen: "f2" }],
    ]);
    await answer.give(OK);
  });

  it("waits for another tap when a colleague answered meanwhile", async () => {
    again.mockResolvedValueOnce({
      ok: true,
      value: { code: "ANSWERED_ALREADY", by: "Nok" },
    });
    show(<ChatsScreen />);
    await say("a", ours("theirs", { at: NOON }));
    await click(buttons()[0]!);
    expect(log().getByText(/^Nok answered already/)).toBeInTheDocument();
    await click(buttons()[0]!);
    expect(again).toHaveBeenLastCalledWith({
      chatId: "a",
      messageId: "f1",
      seen: "theirs",
    });
    expect(log().queryByText(/^Nok answered already/)).toBeNull();
  });

  it("does not go again when it may have arrived, and too much time passed", () => {
    desk.messages = {
      a: [
        ours("unsure", {
          state: "FAILED",
          reason: "LINE_NOT_SURE",
          sendAgainUntil: NOON + HOUR,
        }),
      ],
    };
    const { unmount } = show(<ChatsScreen />);
    expect(log().getByText("May not have arrived")).toBeInTheDocument();
    expect(buttons()).toHaveLength(1);
    unmount();
    desk.messages = {
      a: [ours("unsure", { state: "FAILED", reason: "LINE_NOT_SURE" })],
    };
    show(<ChatsScreen />);
    expect(log().queryByRole("button", { name: "Send again" })).toBeNull();
    expect(
      log().getByText("Look in LINE before you send it again"),
    ).toBeInTheDocument();
  });
});

describe("whether somebody waits", () => {
  it("goes off the list with one tap, and back with Undo", async () => {
    desk.chats = [chat("a", { waitingSince: NOON - HOUR })];
    const noAnswer = registerTestMutation(
      lineWrites.noAnswer,
      vi.fn(async ({ undo }: { undo?: number }) => {
        commitChat("a", { waitingSince: undo });
        return { ok: true, value: { waitedSince: undo ? null : NOON - HOUR } };
      }),
    );
    show(<ChatsScreen />);
    await click(button("No answer needed"));
    expect(noAnswer).toHaveBeenLastCalledWith({ chatId: "a", seen: "m1" });
    expect(screen.getByText("Off the list")).toBeInTheDocument();
    await click(button("Undo"));
    expect(noAnswer).toHaveBeenLastCalledWith({
      chatId: "a",
      seen: "m1",
      undo: NOON - HOUR,
    });
    expect(screen.queryByText("Off the list")).toBeNull();
    expect(button("No answer needed")).toBeInTheDocument();
  });

  it("leaves `seen` out of a chat without any message", async () => {
    desk.chats = [chat("a", { waitingSince: NOON - HOUR, reminded: true })];
    desk.messages = {};
    const noAnswer = registerTestMutation(
      lineWrites.noAnswer,
      vi.fn(async () => ({ ok: true, value: { waitedSince: null } })),
    );
    show(<ChatsScreen />);
    expect(screen.getByText("No messages yet")).toBeInTheDocument();
    await click(button("No answer needed"));
    expect(noAnswer).toHaveBeenCalledWith({ chatId: "a" });
  });

  it("says when the chat comes back, which can be cancelled", async () => {
    desk.chats = [chat("a", { remindAt: NOON + DAY })];
    const remind = registerTestMutation(
      lineWrites.remind,
      vi.fn(async () => OK),
    );
    show(<ChatsScreen />);
    expect(
      screen.getByText("Back on the list: Tomorrow 12:00"),
    ).toBeInTheDocument();
    await click(button("Cancel the reminder"));
    expect(remind).toHaveBeenCalledWith({ chatId: "a", remindAt: null });
  });
});

describe("whose chat it is", () => {
  const menu = (action: string) => chooseFrom("More", action);
  const closed = async () => {
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(window.location.search).not.toContain("overlay"),
    );
  };

  it("is said with one choice for a new chat, without a warehouse too", async () => {
    withoutWarehouse();
    desk.chats = [chat("a", { state: "NEW", customer: undefined })];
    const link = registerTestMutation(
      lineWrites.link,
      vi.fn(async () => {
        commitChat("a", {
          state: "LINKED",
          customer: {
            customerId: "customer-2" as never,
            name: "Nakhon Tools",
            archived: false,
          },
        });
        return OK;
      }),
    );
    show(<ChatsScreen />);
    await click(button("Choose a customer"));
    chooseOption("Customer", "Nakhon Tools (C-2)");
    await closed();
    expect(link).toHaveBeenCalledExactlyOnceWith({
      chatId: "a",
      expectedVersion: 3,
      customerId: "customer-2",
    });
    expect(address()).toBe("/en/master-data/customers/line?chat=a");
    expect(screen.queryByText("Which customer is this?")).toBeNull();
  });

  it("is changed with a second tap, and says when somebody was faster", async () => {
    onTablet();
    const link = registerTestMutation(
      lineWrites.link,
      vi.fn(async () => ({ ok: true, value: { code: "VERSION_CONFLICT" } })),
    );
    show(<ChatsScreen />);
    await menu("Change the customer");
    chooseOption("Customer", "Nakhon Tools (C-2)");
    expect(link).not.toHaveBeenCalled();
    await click(button("Save"));
    expect(
      within(screen.getByRole("dialog")).getByRole("alert"),
    ).toHaveTextContent("Somebody changed this chat");
    // While it was saved the page could not be left; that step goes first.
    await waitFor(() => expect(isGuardTraversal()).toBe(false));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    await nativeBack();
    await closed();
    expect(address()).toBe("/en/master-data/customers/line?chat=a");
  });

  it("is not asked of somebody who cannot say it", () => {
    desk.viewer = { ...desk.viewer, canManageGroups: false };
    desk.chats = [chat("a", { state: "NEW", customer: undefined })];
    show(<ChatsScreen />);
    expect(
      screen.getByText("Nobody has said yet which customer this is"),
    ).toBeInTheDocument();
    for (const name of ["Choose a customer", "Not a customer", "More"])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("has a name of our own", async () => {
    const rename = registerTestMutation(
      lineWrites.rename,
      vi.fn(async ({ name }: { name: string }) => {
        commitChat("a", { name });
        return OK;
      }),
    );
    show(<ChatsScreen />);
    await menu("Rename");
    fireEvent.change(
      screen.getByRole("textbox", { name: "Name of this chat" }),
      {
        target: { value: " Dock 2 " },
      },
    );
    await click(button("Save"));
    await closed();
    expect(rename).toHaveBeenCalledWith({
      chatId: "a",
      expectedVersion: 3,
      name: "Dock 2",
    });
    expect(screen.getByRole("heading", { name: "Dock 2" })).toBeInTheDocument();
  });

  it("is nobody's: it asks first, deletes, and goes back to the list", async () => {
    onPhone();
    openAt("?list=ALL", "/en/dashboard");
    const gone = registerTestMutation(
      lineWrites.notCustomer,
      vi.fn(async () => {
        commitChat("a", { state: "NOT_CUSTOMER" });
        return OK;
      }),
    );
    show(<ChatsScreen />);
    await click(button(/Dock/));
    await act(async () => {
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "Words" },
      });
    });
    await menu("Not a customer");
    expect(gone).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toHaveTextContent("leaves the group");
    await click(button("Delete the chat"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(address()).toBe("/en/master-data/customers/line?list=ALL"),
    );
    expect(screen.queryByText("This chat is not here any more")).toBeNull();
    expect(screen.getByText("No chats yet")).toBeInTheDocument();
    // Its words are gone from the browser too.
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain("Words");
    // Opening the chat was a step of its own, and it is over.
    await waitFor(() => expect(isGuardTraversal()).toBe(false));
    await nativeBack();
    expect(address()).toBe("/en/dashboard");
  });

  it.each([
    ["a link", "?list=ALL&chat=a", "/en/dashboard"],
    ["a link outside the app", "?list=ALL&chat=a", undefined],
  ])(
    "leaves the list behind when it was opened by %s",
    async (_by, to, from) => {
      onPhone();
      openAt(to, from);
      registerTestMutation(lineWrites.notCustomer, async () => {
        commitChat("a", { state: "NOT_CUSTOMER" });
        return OK;
      });
      show(<ChatsScreen />);
      await menu("Not a customer");
      await click(button("Delete the chat"));
      await waitFor(() =>
        expect(address()).toBe("/en/master-data/customers/line?list=ALL"),
      );
      expect(screen.getByText("No chats yet")).toBeInTheDocument();
      if (from === undefined) return;
      await waitFor(() => expect(isGuardTraversal()).toBe(false));
      await nativeBack();
      expect(address()).toBe(from);
    },
  );
});

describe("the customer", () => {
  it("is beside the chat where there is room, with what went wrong", async () => {
    desk.problems = [{ words: "Wet boxes" }];
    show(<ChatsScreen />);
    const facts = within(
      screen.getByRole("complementary", { name: "Customer" }),
    );
    expect(facts.getByText("1 open")).toBeInTheDocument();
    expect(facts.getByText("Wet boxes")).toBeInTheDocument();
    expect(
      facts.getByRole("link", { name: "Open the customer" }),
    ).toHaveAttribute("href", "/master-data/customers/customer-1");
    expect(facts.queryByText("Late")).toBeNull();
    // The reader has no warehouse, so nothing is said about jobs.
    expect(facts.queryByText("Open jobs")).toBeNull();
    await change((now) => {
      now.moreProblems = true;
    });
    expect(facts.getByText("More than 1 open")).toBeInTheDocument();
  });

  it("says what left last, to somebody who sees a warehouse", async () => {
    show(<ChatsScreen />);
    const facts = within(
      screen.getByRole("complementary", { name: "Customer" }),
    );
    expect(facts.queryByText("Last delivery")).toBeNull();
    await change((now) => (now.delivery = { last: null }));
    const part = () => facts.getByText("Last delivery").closest("section")!;
    expect(part()).toHaveTextContent("None");
    await change((now) => {
      now.delivery = {
        last: {
          at: NOON - DAY,
          jobs: 5,
          factoryOrders: ["FO-1", "FO-2", "FO-3"],
        },
      };
    });
    expect(part()).toHaveTextContent("FO-1, FO-2, FO-3 and 2 more");
    expect(part()).toHaveTextContent("Yesterday 12:00");
  });

  it("opens over the chat where there is none, and Back closes it", async () => {
    onTablet();
    show(<ChatsScreen />);
    expect(screen.queryByRole("complementary")).toBeNull();
    await click(button("About the customer"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Thai Box");
    await nativeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(address()).toBe("/en/master-data/customers/line?chat=a");
  });

  it("is marked when they are archived", () => {
    desk.chats = [
      chat("a", {
        customer: {
          customerId: "customer-1" as never,
          name: "Thai Box",
          archived: true,
        },
        problem: "LINE_CUSTOMER_CHANGED",
      }),
    ];
    show(<ChatsScreen />);
    expect(screen.getAllByText("Archived").length).toBeGreaterThan(0);
  });
});

it("stays above the keyboard of a phone, and fills the page again after", async () => {
  onPhone();
  const viewport = Object.assign(new EventTarget(), {
    scale: 1,
    height: 740,
    offsetTop: 0,
  });
  vi.stubGlobal("visualViewport", viewport);
  const page = vi
    .spyOn(document.documentElement, "clientHeight", "get")
    .mockReturnValue(740);
  const resize = (height: number, offsetTop: number) =>
    act(async () => {
      Object.assign(viewport, { height, offsetTop });
      viewport.dispatchEvent(new Event("resize"));
    });
  show(<ChatsScreen />);
  const { style } = screen.getByRole("region", { name: "Dock" });
  // The toolbar of a browser is no keyboard.
  await resize(680, 0);
  expect(style.position).toBe("");
  await resize(400, 60);
  expect(style).toMatchObject({
    position: "fixed",
    top: "60px",
    height: "400px",
  });
  await resize(740, 0);
  expect(style.position).toBe("");
  expect(style.height).toBe("");
  page.mockRestore();
});
