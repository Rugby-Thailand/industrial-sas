import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  address,
  askedNow,
  change,
  changeChat,
  chat,
  closeDesk,
  DAY,
  desk,
  EVERYTHING,
  HOUR,
  message,
  MINUTE,
  NOON,
  onPhone,
  openAt,
  openChatNow,
  openDesk,
  show,
} from "@tests/fixtures/chat-desk";
import { nativeBack } from "@tests/fixtures/native-back";
import { ChatsScreen } from "./ChatsScreen";
import { lineRefs } from "./lineApi";

beforeEach(() => {
  openDesk();
  desk.chats = [
    chat("short", {
      name: "Loading dock",
      waitingSince: NOON - 5 * MINUTE,
      lastAt: NOON - 5 * MINUTE,
      last: {
        messageId: "m9" as never,
        at: NOON - 5 * MINUTE,
        from: "CUSTOMER",
        kind: "TEXT",
        text: "Where is the truck?",
        deleted: false,
        by: "Wipa",
        mine: false,
      },
    }),
    chat("long", {
      kind: "PERSON",
      lineName: "Somchai",
      waitingSince: NOON - 3 * HOUR,
      lastAt: NOON - 3 * HOUR,
    }),
    chat("later", { name: "Claims", remindAt: NOON + DAY }),
    chat("calm", { name: "Old group", lastAt: NOON - 2 * DAY }),
  ];
  desk.messages = { short: [message("m1")], long: [message("m2")] };
});
afterEach(closeDesk);

const rows = () => screen.queryAllByTestId("chat-row");
const row = (name: string) =>
  screen.getByRole("button", { name: new RegExp(name) });
const names = () => rows().map((one) => one.textContent);
const tab = (name: string) =>
  screen.getByRole("tab", { name: new RegExp(name) });
const click = (element: HTMLElement) =>
  act(async () => {
    element.focus();
    fireEvent.click(element);
  });
/** The list stays mounted under an open chat, which a browser does not show. */
const inView = (all: HTMLElement[]) =>
  all.find((one) => one.closest(".hidden") === null)!;
const title = () => inView(screen.getAllByRole("heading", { level: 1 }));
const back = async () => {
  await click(inView(screen.getAllByRole("button", { name: "Back" })));
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
};
const thread = () => document.querySelector("[data-thread]");

describe("the list of chats", () => {
  it("has who waits longest first, and says how many wait", () => {
    onPhone();
    show(<ChatsScreen />);
    expect(names()).toEqual([
      expect.stringContaining("3 h"),
      expect.stringContaining("Wipa: Where is the truck?"),
    ]);
    expect(names()[1]).toContain("Waiting 5 min");
    expect(tab("Needs you")).toHaveAttribute("aria-selected", "true");
    expect(tab("Needs you")).toHaveTextContent("2 chats");
    expect(tab("Follow up")).toHaveTextContent("1 chat");
    // Nothing is open, so nothing of a chat is asked for.
    expect(askedNow(lineRefs.messages)).toEqual([]);
  });

  it("keeps the tab in the address", async () => {
    onPhone();
    show(<ChatsScreen />);
    await act(async () => {
      fireEvent.mouseDown(tab("Follow up"));
      fireEvent.click(tab("Follow up"));
    });
    expect(address()).toBe("/en/master-data/customers/line?list=FOLLOW_UP");
    expect(names()).toEqual([expect.stringContaining("Tomorrow 12:00")]);
    await act(async () => {
      fireEvent.mouseDown(tab("Needs you"));
      fireEvent.click(tab("Needs you"));
    });
    expect(address()).toBe("/en/master-data/customers/line");
  });

  it("goes to the next page", async () => {
    onPhone();
    desk.pageSize = 2;
    openAt("?list=ALL");
    show(<ChatsScreen />);
    expect(rows()).toHaveLength(2);
    await click(screen.getByRole("button", { name: /next/i }));
    expect(names()).toEqual([
      expect.stringContaining("3 h"),
      expect.stringContaining("Old group"),
    ]);
  });

  it.each([
    ["", "Nobody is waiting"],
    ["?list=FOLLOW_UP", "Nothing to come back to"],
    ["?list=ALL", "No chats yet"],
    ["?customerId=customer-1", "This customer has no LINE chat here yet"],
  ])("says so when there is nothing in %s", (search, words) => {
    desk.chats = [];
    openAt(search);
    show(<ChatsScreen />);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByText("No messages yet")).toBeNull();
  });

  it("says when it could not ask", () => {
    desk.failed.add("customerLine/chats:list");
    show(<ChatsScreen />);
    expect(screen.getByText("The chats did not open")).toBeInTheDocument();
  });

  it("is in Thai", () => {
    onPhone();
    show(<ChatsScreen />, "th");
    expect(title()).toHaveTextContent("แชทลูกค้า");
    expect(names()[0]).toContain("3 ชม.");
  });
});

describe("who may do what", () => {
  it("shows nothing to somebody who may not read", () => {
    desk.viewer = { ...EVERYTHING, canRead: false };
    show(<ChatsScreen />);
    expect(
      screen.getByText("You do not have the right to read customer chats"),
    ).toBeInTheDocument();
    expect(askedNow(lineRefs.chats)).toEqual([]);
    expect(askedNow(lineRefs.counts)).toEqual([]);
  });

  it("starts a reader with all chats, and asks nothing of them", () => {
    onPhone();
    desk.viewer = { ...EVERYTHING, canSend: false, canManageGroups: false };
    show(<ChatsScreen />);
    expect(tab("All")).toHaveAttribute("aria-selected", "true");
    expect(rows()).toHaveLength(4);
    expect(screen.queryByRole("tab", { name: /Needs you/ })).toBeNull();
    expect(tab("Waiting")).toBeInTheDocument();
  });

  it("has the way to the settings only for whom it is", () => {
    const { unmount } = show(<ChatsScreen />);
    expect(
      screen.getByRole("link", { name: "LINE account settings" }),
    ).toHaveAttribute("href", "/master-data/customers/line/settings");
    unmount();
    desk.viewer = {
      ...EVERYTHING,
      canManageGroups: false,
      canManageConnection: false,
    };
    desk.account = null;
    show(<ChatsScreen />);
    expect(
      screen.queryByRole("link", { name: "LINE account settings" }),
    ).toBeNull();
    // Nothing comes in, which is for everybody to know.
    expect(
      screen.getByText("The company's LINE account is not connected"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Connect LINE" })).toBeNull();
  });

  it("offers to connect to somebody who can", () => {
    desk.account = null;
    show(<ChatsScreen />);
    expect(screen.getByRole("link", { name: "Connect LINE" })).toHaveAttribute(
      "href",
      "/master-data/customers/line/settings",
    );
  });
});

describe("on a computer", () => {
  it("opens who waits longest beside the list, and changes chats in place", async () => {
    openAt("", "/en/dashboard");
    show(<ChatsScreen />);
    await act(async () => {});
    expect(openChatNow()).toBe("long");
    expect(row("Somchai")).toHaveAttribute("aria-current", "true");
    await click(row("Loading dock"));
    expect(openChatNow()).toBe("short");
    expect(screen.getByText("Words of m1")).toBeInTheDocument();
    // The next key is for the answer.
    expect(screen.getByRole("textbox", { name: "Your answer" })).toHaveFocus();
    // One subscription for one chat, and none for the one before.
    expect(askedNow(lineRefs.messages)).toEqual([{ chatId: "short" }]);
    expect(askedNow(lineRefs.chat)).toEqual([{ chatId: "short" }]);
    await nativeBack();
    expect(address()).toBe("/en/dashboard");
  });

  it("keeps the chat open that left the list", async () => {
    show(<ChatsScreen />);
    await act(async () => {});
    await changeChat("long", { waitingSince: undefined });
    expect(rows()).toHaveLength(1);
    expect(openChatNow()).toBe("long");
    expect(screen.getByText("Words of m2")).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  beforeEach(onPhone);

  it("goes back from a chat to its row, and then to where the person came from", async () => {
    openAt("?list=ALL", "/en/dashboard?day=today#waiting");
    show(<ChatsScreen />);
    await act(async () => {});
    // It shows the list first.
    expect(openChatNow()).toBeNull();
    await click(row("Loading dock"));
    expect(openChatNow()).toBe("short");
    expect(title()).toHaveTextContent("Loading dock");
    // A keyboard over the messages is not what somebody opened it for.
    expect(title()).toHaveFocus();
    await nativeBack();
    expect(address()).toBe("/en/master-data/customers/line?list=ALL");
    expect(thread()).toBeNull();
    expect(row("Loading dock")).toHaveFocus();
    await nativeBack();
    expect(address()).toBe("/en/dashboard?day=today#waiting");
  });

  it("goes the same way with the Back of the page", async () => {
    openAt("", "/th/master-data/customers?status=ACTIVE#row-7");
    show(<ChatsScreen />);
    await click(row("Somchai"));
    await back();
    expect(address()).toBe("/en/master-data/customers/line");
    await back();
    expect(address()).toBe("/th/master-data/customers?status=ACTIVE#row-7");
  });

  it("leads from a link to the list, and from there to the customers", async () => {
    openAt("?list=ALL&chat=short");
    show(<ChatsScreen />);
    await back();
    expect(address()).toBe("/en/master-data/customers/line?list=ALL");
    await back();
    expect(address()).toBe("/en/master-data/customers");
  });

  it("puts the focus on the list when the chat is no longer in it", async () => {
    show(<ChatsScreen />);
    await click(row("Loading dock"));
    await changeChat("short", { waitingSince: undefined });
    await nativeBack();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toContainElement(row("Somchai"));
  });
});

describe("the chats of one customer", () => {
  it("has them all, whoever waits, and a way to the other chats", () => {
    onPhone();
    desk.chats.push(
      chat("other", {
        customer: {
          customerId: "customer-2" as never,
          name: "Nakhon Tools",
          archived: false,
        },
      }),
    );
    openAt("?customerId=customer-1");
    show(<ChatsScreen />);
    expect(rows()).toHaveLength(4);
    expect(screen.getByText("Chats with Thai Box")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.getByRole("link", { name: "All chats" })).toHaveAttribute(
      "href",
      "/master-data/customers/line",
    );
  });

  it("opens the only one at once, and Back leads to the customer", async () => {
    onPhone();
    desk.chats = [desk.chats[0]!];
    openAt("?customerId=customer-1", "/en/master-data/customers/customer-1");
    show(<ChatsScreen />);
    await act(async () => {});
    expect(openChatNow()).toBe("short");
    await nativeBack();
    expect(address()).toBe("/en/master-data/customers/customer-1");
  });
});

it("says when the chat of a link is not here any more", async () => {
  openAt("?chat=long");
  show(<ChatsScreen />);
  expect(screen.getByText("Words of m2")).toBeInTheDocument();
  await change((now) => {
    now.chats = now.chats.filter(({ _id }) => _id !== "long");
  });
  expect(
    screen.getByText("This chat is not here any more"),
  ).toBeInTheDocument();
  expect(screen.queryByText("Words of m2")).toBeNull();
});

it("names each row for a screen reader", () => {
  onPhone();
  show(<ChatsScreen />);
  const list = screen.getByRole("list", { name: "Customer chats" });
  expect(within(list).getAllByRole("button")[0]).toHaveAccessibleName(
    /One-to-one.*Thai Box/,
  );
});
