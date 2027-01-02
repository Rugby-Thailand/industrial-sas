/** “Save as problem”: from a customer's message to the form, and back. */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  byApp,
  address,
  change,
  changeChat,
  chat,
  chooseFrom,
  closeDesk,
  commit,
  DAY,
  desk,
  grant,
  message,
  MINUTE,
  NOON,
  openAt,
  openDesk,
  ours,
  say,
  show,
} from "@tests/fixtures/chat-desk";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { nativeBack } from "@tests/fixtures/native-back";
import { isGuardTraversal } from "@/lib/navigationGuard";
import { api } from "../../../../convex/_generated/api";
import { ChatsScreen } from "../ChatsScreen";
import type { ChatMessage } from "../lineApi";

const { problems, problemAi } = api.customers;
const YESTERDAY = NOON - DAY;
const photo = (id: string, fields: Partial<ChatMessage> = {}) => {
  const { text: _text, ...rest } = message(id, {
    kind: "IMAGE",
    files: [{ state: "READY", type: "image/jpeg" }],
    ...fields,
  });
  return rest;
};
/** Somebody sends words and photos in a row, and somebody else goes on. */
const AFTER_A_DELIVERY = [
  message("before", { at: YESTERDAY - 30 * MINUTE }),
  message("words", { at: YESTERDAY, text: "2 boxes are wet" }),
  photo("photo-1", { at: YESTERDAY + MINUTE }),
  photo("photo-2", { at: YESTERDAY + 2 * MINUTE }),
  message("more", { at: YESTERDAY + 3 * MINUTE, text: "Please look" }),
  message("colleague", {
    at: YESTERDAY + 4 * MINUTE,
    by: "Ann",
    personId: "person-2" as NonNullable<ChatMessage["personId"]>,
  }),
];

const propose = vi.fn(async (_args: object) => ({
  ok: true,
  value: {
    ok: true,
    value: {
      kind: { value: "BAD_QUALITY", sure: true },
      quantity: { value: 2, sure: true },
    },
  },
}));
const save = vi.fn(async (_args: object): Promise<object> => ({ ok: true }));
const SAVED = {
  ok: true,
  value: { ok: true, documentId: "problem-1", replayed: false },
};

beforeEach(() => {
  openDesk();
  grant("masterData.customer.manage");
  desk.chats = [chat("a", { name: "Dock" })];
  desk.messages = { a: AFTER_A_DELIVERY };
  openAt("?chat=a", "/en/dashboard");
  propose.mockClear();
  save.mockReset();
  save.mockResolvedValue(SAVED);
  registerTestMutation(problemAi.propose, propose);
  registerTestMutation(problems.save, save);
});
afterEach(closeDesk);

const MENU = /^Menu for the message/;
const menus = () =>
  screen
    .queryAllByRole("button", { name: MENU })
    .map((button) => button.closest("li")!.dataset.row);
/** Opens the form from this message, and waits for AI if it reads. */
async function open(id: string, language: "en" | "th" = "en") {
  const row = document.querySelector<HTMLElement>(`[data-row="${id}"]`)!;
  const menu = row.querySelector("button[aria-haspopup=menu]")!;
  await chooseFrom(
    menu.getAttribute("aria-label")!,
    language === "en" ? "Save as problem" : "บันทึกปัญหา",
  );
  return screen.findByRole("dialog");
}
const field = (name: RegExp) =>
  within(screen.getByRole("dialog")).getByRole("textbox", { name });
const words = () => field(/^What did the customer say/);
const photosOf = (sheet: HTMLElement) =>
  within(sheet)
    .queryAllByRole("img", { name: /^Photo \d/ })
    .map((image) => image.getAttribute("src"));
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name }),
    );
  });
const closed = () =>
  waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(isGuardTraversal()).toBe(false);
  });

describe("who can save one, and from what", () => {
  it("is on what the customer said, for people who may change customers", async () => {
    desk.messages = {
      a: [
        message("text"),
        photo("photo"),
        message("gone", { deleted: true }),
        message("sticker", { kind: "STICKER" }),
        message("place", { kind: "PLACE" }),
        ours("answer"),
        byApp("note", { about: "DELIVERED" }),
        byApp("question"),
      ],
    };
    show(<ChatsScreen />);
    expect(menus()).toEqual(["text", "photo"]);
    await change((now) => {
      now.messages.a = [message("text", { deleted: true }), photo("photo")];
    });
    expect(menus()).toEqual(["photo"]);
  });

  it("is not there for somebody who only reads them", () => {
    openDesk();
    desk.chats = [chat("a")];
    desk.messages = { a: AFTER_A_DELIVERY };
    openAt("?chat=a");
    show(<ChatsScreen />);
    expect(screen.getByText("2 boxes are wet")).toBeVisible();
    expect(menus()).toEqual([]);
  });
});

describe("the form", () => {
  it("is filled with what one person sent in a row, and saves it with one tap", async () => {
    show(<ChatsScreen />);
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), {
      target: { value: "We will look" },
    });
    const before = address();
    const sheet = await open("photo-1");
    expect(words()).toHaveValue("2 boxes are wet\nPlease look");
    expect(within(sheet).getByText("Thai Box")).toBeVisible();
    await waitFor(() =>
      expect(photosOf(sheet)).toEqual([
        "https://files.test/photo-1/0",
        "https://files.test/photo-2/0",
      ]),
    );
    // Its words are read, and no photo of the chat.
    expect(propose.mock.calls).toEqual([
      [{ text: "2 boxes are wet\nPlease look", customerId: "customer-1" }],
    ]);
    expect(field(/^Pieces/)).toHaveValue("2");

    await press("Remove Photo 1");
    expect(photosOf(sheet)).toEqual(["https://files.test/photo-2/0"]);
    await press("Save");
    await closed();
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        customerId: "customer-1",
        messageIds: ["words", "photo-2", "more"],
        kind: "BAD_QUALITY",
        words: "2 boxes are wet\nPlease look",
        quantity: 2,
        files: [],
        // The day they said it, not the day somebody saved it.
        receivedOn: "2026-11-26",
      }),
    );
    expect(address()).toBe(before);
    expect(screen.getByRole("textbox", { name: "Your answer" })).toHaveValue(
      "We will look",
    );
  });

  it("waits for a person when there are only photos", async () => {
    desk.messages = { a: [photo("photo-1")] };
    show(<ChatsScreen />);
    const sheet = await open("photo-1");
    expect(propose).not.toHaveBeenCalled();
    expect(within(sheet).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(within(sheet).getByText(/^Still needed/)).toBeVisible();
    fireEvent.change(words(), { target: { value: "Wet" } });
    await press("Bad quality");
    await press("Save");
    await closed();
    expect(save.mock.calls[0]![0]).toMatchObject({
      words: "Wet",
      messageIds: ["photo-1"],
    });
  });

  it("says that a video stays in the chat", async () => {
    desk.messages = {
      a: [
        message("words"),
        photo("video", {
          at: NOON - 9 * MINUTE,
          kind: "VIDEO",
          files: [{ state: "READY", type: "video/mp4" }],
        }),
      ],
    };
    show(<ChatsScreen />);
    const sheet = await open("words");
    expect(
      within(sheet).getByText(/^Another file stays in the chat/),
    ).toBeVisible();
    expect(photosOf(sheet)).toEqual([]);
  });

  it.each([
    ["nobody's yet", undefined],
    [
      "of somebody archived",
      { customerId: "customer-1", name: "Thai Box", archived: true },
    ],
  ])("asks for the customer when the chat is %s", async (_case, customer) => {
    desk.chats = [chat("a", { name: "Dock", customer: customer as never })];
    show(<ChatsScreen />);
    const sheet = await open("words");
    await waitFor(() =>
      expect(within(sheet).getByText(/^Still needed/)).toHaveTextContent(
        /: [a-z ]*customer$/,
      ),
    );
    expect(propose).toHaveBeenCalledExactlyOnceWith({
      text: "2 boxes are wet\nPlease look",
    });
  });

  it("closes with the first Back and no question, as the chat has it all", async () => {
    show(<ChatsScreen />);
    const before = address();
    await open("words");
    expect(address()).not.toBe(before);
    await nativeBack();
    await closed();
    expect(address()).toBe(before);
    expect(screen.getByRole("log")).toBeVisible();
    await waitFor(() =>
      expect(document.activeElement).toHaveAccessibleName(MENU),
    );
    expect(
      document.activeElement!.closest("[data-row]")!.getAttribute("data-row"),
    ).toBe("words");
  });

  it("asks before it drops what somebody typed", async () => {
    show(<ChatsScreen />);
    await open("words");
    fireEvent.change(words(), { target: { value: "3 boxes are wet" } });
    await nativeBack();
    const stay = await screen.findByRole("button", { name: "Keep editing" });
    await act(async () => {
      fireEvent.click(stay);
    });
    expect(words()).toHaveValue("3 boxes are wet");
  });

  it("leaves out what the customer deletes meanwhile", async () => {
    show(<ChatsScreen />);
    const sheet = await open("words");
    await waitFor(() => expect(photosOf(sheet)).toHaveLength(2));
    save.mockImplementationOnce(async () => {
      commit((now) => {
        now.messages.a = now.messages.a!.map((one) =>
          one._id === "photo-1" ? { ...one, files: [], deleted: true } : one,
        );
      });
      return { ok: true, value: { ok: false, code: "MESSAGE_NOT_THERE" } };
    });
    await press("Save");
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "A message is not in the chat any more",
    );
    expect(photosOf(sheet)).toEqual(["https://files.test/photo-2/0"]);
    await press("Save");
    await closed();
    expect(save.mock.calls.map(([args]) => args)).toMatchObject([
      { messageIds: ["words", "photo-1", "photo-2", "more"] },
      { messageIds: ["words", "photo-2", "more"] },
    ]);
  });

  it("goes on without a message that is gone, though the page still has it", async () => {
    show(<ChatsScreen />);
    const sheet = await open("words");
    await waitFor(() => expect(photosOf(sheet)).toHaveLength(2));
    await act(async () => {
      fireEvent.change(words(), { target: { value: "3 boxes are wet" } });
    });
    // Old pages are not live: only the server knows.
    save.mockResolvedValueOnce({
      ok: true,
      value: {
        ok: false,
        code: "MESSAGE_NOT_THERE",
        gone: ["words", "photo-1"],
      },
    });
    await press("Save");
    expect(photosOf(sheet)).toEqual(["https://files.test/photo-2/0"]);
    await press("Save");
    await closed();
    expect(save.mock.calls[1]![0]).toMatchObject({
      messageIds: ["photo-2", "more"],
      words: "3 boxes are wet",
    });
  });

  it("has 10 photos at most, also when a file turns out to be one", async () => {
    const at = (minute: number) => YESTERDAY + minute * (MINUTE / 2);
    const file = (fields: Partial<ChatMessage>) =>
      photo("file", { at: at(0), kind: "FILE", ...fields });
    const row = Array.from({ length: 10 }, (_, n) =>
      photo(`p-${n}`, { at: at(n + 1) }),
    );
    desk.messages = { a: [file({ files: [{ state: "LOADING" }] }), ...row] };
    show(<ChatsScreen />);
    const sheet = await open("p-9");
    await waitFor(() => expect(photosOf(sheet)).toHaveLength(10));
    await act(async () => {
      commit((now) => {
        now.messages.a = [
          file({ files: [{ state: "READY", type: "image/png" }] }),
          ...row,
        ];
      });
    });
    fireEvent.change(words(), { target: { value: "All wet" } });
    await waitFor(() => expect(photosOf(sheet)).toHaveLength(10));
  });

  it("stays as it is when more messages come, and the chat gets a customer", async () => {
    show(<ChatsScreen />);
    const sheet = await open("words");
    await say("a", message("later", { at: YESTERDAY + 5 * MINUTE }));
    await changeChat("a", { customer: undefined });
    expect(words()).toHaveValue("2 boxes are wet\nPlease look");
    expect(within(sheet).getByText("Thai Box")).toBeVisible();
  });
});

describe("what is saved already", () => {
  const MARK = "Saved as a problem";
  it("says so once for those that were saved together, and can be saved again", async () => {
    const kept = { savedAsProblem: true as const };
    desk.messages = {
      a: AFTER_A_DELIVERY.map((one) =>
        ["words", "photo-1", "photo-2"].includes(one._id)
          ? { ...one, ...kept }
          : one,
      ),
    };
    show(<ChatsScreen />);
    const marks = screen.getAllByText(MARK, { exact: false });
    expect(marks.map((one) => one.closest("li")!.dataset.row)).toEqual([
      "photo-2",
    ]);
    await open("photo-2");
    await press("Save");
    await closed();
    expect(save).toHaveBeenCalledOnce();
  });
});
