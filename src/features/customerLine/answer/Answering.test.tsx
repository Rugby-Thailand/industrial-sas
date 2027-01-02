/** Writing and sending an answer, on the page of the chats. */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  change,
  chat,
  chooseFrom,
  closeDesk,
  commitChat,
  DAY,
  desk,
  EVERYTHING,
  changeChat,
  held,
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
  signedInAs,
} from "@tests/fixtures/chat-desk";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { clearActorDrafts } from "@/lib/browser/actorDrafts";
import type * as DateFormat from "@/lib/dateFormat";
import { formatTime } from "@/lib/dateFormat";
import { ChatsScreen } from "../ChatsScreen";
import { lineActions, lineWrites } from "../lineApi";
import { reloadBoxes } from "./answerStore";

vi.mock("@/lib/dateFormat", async (original) => {
  const real = await original<typeof DateFormat>();
  return { ...real, formatTime: vi.fn(real.formatTime) };
});

interface Sent {
  readonly chatId: string;
  readonly clientId: string;
  readonly text?: string;
  readonly seen?: string;
  readonly fileIds?: readonly string[];
  readonly remindAt?: number;
}
const DONE = { ok: true, value: { messageId: "sent" } } as const;
const refuse = (code: string, by?: string) =>
  ({ ok: true, value: { code, ...(by ? { by } : {}) } }) as const;
/** What the server does with an answer; each test says what it says. */
let onSend: (answer: Sent) => Promise<unknown>;
let sent: Sent[];

beforeEach(() => {
  openDesk();
  desk.chats = [
    chat("a", { name: "Dock", waitingSince: NOON - 10 * MINUTE }),
    chat("b", { name: "Claims", waitingSince: NOON - 5 * MINUTE }),
  ];
  desk.messages = { a: [message("m1")], b: [message("m2")] };
  sent = [];
  onSend = async () => DONE;
  registerTestMutation(lineWrites.send, (answer: Sent) => {
    sent.push(answer);
    return onSend(answer);
  });
  openAt("?chat=a");
});
afterEach(closeDesk);

const box = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your answer" });
const sendButton = () => screen.getByRole("button", { name: "Send" });
const type = (text: string) =>
  act(async () => {
    fireEvent.change(box(), { target: { value: text } });
  });
const press = (fields: object = {}) =>
  act(async () => {
    fireEvent.keyDown(box(), { key: "Enter", ...fields });
  });
const click = (element: HTMLElement) =>
  act(async () => {
    fireEvent.click(element);
  });
const open = (name: string) =>
  click(screen.getByRole("button", { name: new RegExp(name) }));
const log = () => within(screen.getByRole("log"));
/** As the chat has an answer that was just sent. */
const arrived = ({ clientId, text }: Sent) =>
  ours("sent", {
    at: NOON,
    mine: true,
    state: "WAITING",
    clientId,
    ...(text === undefined ? {} : { text }),
  });

describe("the keys", () => {
  it("send with Enter on a computer, and Shift+Enter is a new line", async () => {
    show(<ChatsScreen />);
    await type("On its way");
    await press({ shiftKey: true });
    expect(sent).toEqual([]);
    await press();
    expect(sent).toEqual([
      {
        chatId: "a",
        clientId: expect.any(String),
        text: "On its way",
        seen: "m1",
      },
    ]);
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])(
    "send nothing while a word is being composed (%o)",
    async (fields) => {
      show(<ChatsScreen />);
      await type("กำลังไป");
      await press(fields);
      expect(sent).toEqual([]);
      expect(box()).toHaveValue("กำลังไป");
    },
  );

  it("make a new line on a phone", async () => {
    onPhone();
    show(<ChatsScreen />);
    await type("On its way");
    await press();
    expect(sent).toEqual([]);
    await click(sendButton());
    expect(sent).toHaveLength(1);
  });

  it("send nothing without words", async () => {
    show(<ChatsScreen />);
    await type("  \n ");
    await press();
    expect(sent).toEqual([]);
    expect(sendButton()).toBeDisabled();
  });
});

describe("before the messages are there", () => {
  const MESSAGES = "customerLine/chatMessages:list";
  it.each(["silent", "failed"] as const)(
    "takes words and sends nothing while they are %s",
    async (how) => {
      desk[how].add(MESSAGES);
      show(<ChatsScreen />);
      await type("On its way");
      await press();
      await click(sendButton());
      expect(sent).toEqual([]);
      expect(sendButton()).toBeDisabled();
      expect(box()).toHaveValue("On its way");

      await change((now) => now[how].clear());
      await press();
      expect(sent).toEqual([expect.objectContaining({ seen: "m1" })]);
    },
  );

  it("sends to a chat that has none, and says so to the server", async () => {
    desk.messages = {};
    show(<ChatsScreen />);
    await type("Hello");
    await press();
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("seen");
  });
});

describe("a long chat", () => {
  it("is not drawn again with every key, nor for a dialog over it", async () => {
    const at = NOON - 42 * MINUTE;
    const remindAt = NOON + 42 * MINUTE;
    desk.chats = [chat("a", { name: "Dock", remindAt })];
    desk.messages["a"] = [message("m0", { at }), message("m1")];
    show(<ChatsScreen />);
    // A message, and the line over them that says when it comes back.
    const drawnAt = (one: number) =>
      vi.mocked(formatTime).mock.calls.filter(([time]) => time === one).length;
    const drawn = () => drawnAt(at);
    expect(drawn()).toBeGreaterThan(0);
    const before = drawn();
    await type("W");
    const around = drawnAt(remindAt);
    expect(around).toBeGreaterThan(0);
    await type("We");
    expect(box()).toHaveValue("We");
    expect(drawn()).toBe(before);
    expect(drawnAt(remindAt)).toBe(around);
    await chooseFrom("Remind me", "Another time");
    await screen.findByRole("dialog");
    expect(drawn()).toBe(before);
  });
});

describe("an answer on its way", () => {
  it("is in the chat at once, once, and stays in its place", async () => {
    const answer = held<unknown>();
    onSend = () => answer.promise;
    show(<ChatsScreen />);
    box().focus();
    await type("On its way to you");
    await act(async () => {
      // Two taps before anything was drawn.
      fireEvent.keyDown(box(), { key: "Enter" });
      fireEvent.click(sendButton());
    });
    expect(sent).toHaveLength(1);
    expect(box()).toHaveValue("");
    expect(box()).toHaveFocus();
    const row = log().getByText("On its way to you").closest("li")!;
    expect(row).toHaveTextContent("On its way");

    // The chat has it before the server said so.
    await say("a", arrived(sent[0]!));
    expect(log().getByText("On its way to you").closest("li")).toBe(row);
    await answer.give(DONE);
    expect(log().getByText("On its way to you").closest("li")).toBe(row);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not hold up the next one", async () => {
    onSend = () => new Promise(() => undefined);
    show(<ChatsScreen />);
    await type("First");
    await press();
    await type("Second");
    await press();
    expect(sent.map(({ text }) => text)).toEqual(["First", "Second"]);
    expect(
      log()
        .getAllByText(/First|Second/)
        .map(({ textContent }) => textContent),
    ).toEqual(["First", "Second"]);
  });
});

describe("the words", () => {
  it("stay with their chat, whatever becomes of them", async () => {
    const answer = held<unknown>();
    onSend = () => answer.promise;
    show(<ChatsScreen />);
    await type("Only for the dock");
    await press();
    await open("Claims");
    expect(box()).toHaveValue("");
    await type("Only for claims");
    await answer.give(refuse("LINE_CONNECTION_CLOSED"));
    expect(box()).toHaveValue("Only for claims");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(log().queryByText("Only for the dock")).toBeNull();

    await open("Dock");
    expect(box()).toHaveValue("Only for the dock");
    expect(screen.getByRole("alert")).toHaveTextContent("not connected");
    onSend = async () => DONE;
    await press();
    expect(sent.at(-1)).toMatchObject({
      chatId: "a",
      text: "Only for the dock",
    });
    await open("Claims");
    expect(box()).toHaveValue("Only for claims");
    await press();
    expect(sent.at(-1)).toMatchObject({ chatId: "b", text: "Only for claims" });
  });

  it("are there again after a reload, for the person who wrote them", async () => {
    const first = show(<ChatsScreen />);
    await type("Half an answer");
    first.unmount();
    reloadBoxes();
    const second = show(<ChatsScreen />);
    expect(box()).toHaveValue("Half an answer");
    second.unmount();
    signedInAs("user-b");
    show(<ChatsScreen />);
    expect(box()).toHaveValue("");
  });

  it("go when this person signs out, and only theirs", async () => {
    const words = async (userId: string, text: string) => {
      signedInAs(userId);
      const page = show(<ChatsScreen />);
      await type(text);
      page.unmount();
    };
    await words("user-b", "Of B");
    await words("user-a", "Of A");
    await clearActorDrafts("user-a");
    reloadBoxes();
    const first = show(<ChatsScreen />);
    expect(box()).toHaveValue("");
    first.unmount();
    signedInAs("user-b");
    show(<ChatsScreen />);
    expect(box()).toHaveValue("Of B");
  });

  it("come back when it did not work, and go again as the same message", async () => {
    onSend = async () => {
      throw new Error("offline");
    };
    show(<ChatsScreen />);
    await type("On its way");
    await press();
    expect(box()).toHaveValue("On its way");
    expect(screen.getByRole("alert")).toHaveTextContent("It did not work");
    onSend = async () => DONE;
    await press();
    expect(sent[1]!.clientId).toBe(sent[0]!.clientId);
    expect(box()).toHaveValue("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["arrived", "", 0],
    ["did not arrive", "Cut off", 1],
  ])("that a reload cut off and that %s", async (_what, text, alerts) => {
    onSend = () => new Promise(() => undefined);
    const first = show(<ChatsScreen />);
    await type("Cut off");
    await press();
    first.unmount();
    reloadBoxes();
    if (text === "") desk.messages["a"]!.push(arrived(sent[0]!));
    show(<ChatsScreen />);
    expect(box()).toHaveValue(text);
    expect(screen.queryAllByRole("alert")).toHaveLength(alerts);
    expect(log().queryAllByText("Cut off")).toHaveLength(1 - alerts);
  });

  it("say when there are too many of them, before they go", async () => {
    show(<ChatsScreen />);
    await type("a".repeat(5_001));
    await press();
    expect(sent).toEqual([]);
    expect(screen.getByRole("alert")).toHaveTextContent("5,000 characters");
  });
});

describe("when a colleague was faster", () => {
  it("shows their answer, keeps the words, and sends with the next tap", async () => {
    show(<ChatsScreen />);
    await type("It comes at 3");
    onSend = async () => {
      // Theirs is in the chat already, and nobody had the time to read it.
      return refuse("ANSWERED_ALREADY", "Nok");
    };
    await say("a", ours("theirs", { text: "At 3 o'clock", at: NOON }));
    await press();
    expect(sent[0]).toMatchObject({ seen: "m1" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Nok answered already. Read it, then send yours",
    );
    expect(log().getByText("At 3 o'clock")).toBeInTheDocument();
    expect(box()).toHaveValue("It comes at 3");

    onSend = async () => DONE;
    await press();
    expect(sent[1]).toMatchObject({
      seen: "theirs",
      text: "It comes at 3",
      clientId: sent[0]!.clientId,
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("counts an answer as read after a moment on the screen", async () => {
    show(<ChatsScreen />);
    await say("a", ours("theirs", { at: NOON }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 1_100)));
    await type("And thank you");
    await press();
    expect(sent[0]).toMatchObject({ seen: "theirs" });
  });
});

describe("files", () => {
  const photo = new File(["x"], "box.png", { type: "image/png" });
  const choose = (...files: File[]) =>
    act(async () => {
      fireEvent.change(screen.getByTestId("answer-files"), {
        target: { files },
      });
    });
  let put: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.stubGlobal("URL", URL);
    URL.createObjectURL = () => "blob:picture";
    URL.revokeObjectURL = () => undefined;
    put = vi.fn(async () => new Response(null));
    vi.stubGlobal("fetch", put);
    let files = 0;
    registerTestMutation(lineWrites.startFile, async () => ({
      ok: true,
      value: {
        fileId: `file-${(files += 1)}`,
        uploadUrl: "https://storage.test/put",
      },
    }));
    registerTestMutation(lineWrites.finishFile, async () => ({
      ok: true,
      value: null,
    }));
  });

  it("go up at once, and then with the answer", async () => {
    onSend = () => new Promise(() => undefined);
    show(<ChatsScreen />);
    await choose(photo);
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(put).toHaveBeenCalledWith(
      "https://storage.test/put",
      expect.objectContaining({ body: photo, method: "PUT" }),
    );
    const files = screen.getByRole("list", { name: "Files to send" });
    expect(files).toHaveTextContent("box.png");
    await press();
    expect(sent).toEqual([
      {
        chatId: "a",
        clientId: expect.any(String),
        fileIds: ["file-1"],
        seen: "m1",
      },
    ]);
    expect(screen.queryByRole("list", { name: "Files to send" })).toBeNull();
    // Our own picture, until the chat has an address for it.
    expect(
      log().getByRole("button", { name: /Open the photo/ }).firstChild,
    ).toHaveAttribute("src", "blob:picture");
  });

  it("do not let an answer go without them", async () => {
    const going = held<Response>();
    put.mockReturnValue(going.promise);
    show(<ChatsScreen />);
    await type("Look");
    await choose(photo);
    await press();
    expect(sent).toEqual([]);
    expect(sendButton()).toBeDisabled();
    await going.give(new Response(null));
    await press();
    expect(sent[0]).toMatchObject({ text: "Look", fileIds: ["file-1"] });
  });

  it("stay with the chat they were chosen in, also while they go up", async () => {
    const going = held<Response>();
    put.mockReturnValue(going.promise);
    show(<ChatsScreen />);
    await type("For the dock");
    await choose(photo);
    await open("Claims");
    const list = () => screen.queryByRole("list", { name: "Files to send" });
    expect(list()).toBeNull();
    await type("For claims");
    await going.give(new Response(null));
    expect(list()).toBeNull();
    await press();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ chatId: "b", text: "For claims" });
    expect(sent[0]).not.toHaveProperty("fileIds");

    await open("Dock");
    expect(list()).toHaveTextContent("box.png");
    await press();
    expect(sent[1]).toMatchObject({
      chatId: "a",
      text: "For the dock",
      fileIds: ["file-1"],
    });
  });

  it("say why one cannot go, and can be tried again", async () => {
    put.mockRejectedValueOnce(new Error("offline"));
    show(<ChatsScreen />);
    await choose(photo, new File(["x"], "notes.txt", { type: "text/plain" }));
    await screen.findByText("The file did not upload.");
    expect(
      screen.getByText("Only photos and PDFs can be sent."),
    ).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Upload box.png again" }));
    await click(screen.getByRole("button", { name: "Remove notes.txt" }));
    await waitFor(() => expect(sendButton()).toBeEnabled());
  });

  it("can be dropped and pasted", async () => {
    show(<ChatsScreen />);
    await act(async () => {
      fireEvent.drop(screen.getByRole("log"), {
        dataTransfer: { types: ["Files"], files: [photo] },
      });
      fireEvent.paste(box(), { clipboardData: { files: [photo] } });
    });
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Remove box.png" }),
      ).toHaveLength(2),
    );
  });
});

describe("what somebody has to know before", () => {
  const person = (fields: Parameters<typeof chat>[1]) => {
    desk.chats = [
      chat("a", { kind: "PERSON", lineName: "Somchai", ...fields }),
    ];
  };
  const warning = () =>
    screen.queryByText("LINE may not deliver this")?.parentElement;

  it("is that LINE may not deliver it to somebody who is no friend", async () => {
    person({ lastInAt: NOON - 8 * DAY });
    show(<ChatsScreen />);
    expect(warning()).toHaveTextContent("Somchai has not added");
    await type("Hello");
    await press();
    expect(sent).toHaveLength(1);
  });

  it.each([
    ["a friend", { friend: true, lastInAt: NOON - 8 * DAY }],
    ["somebody who wrote lately", { lastInAt: NOON - 6 * DAY }],
  ])("is not about %s", (_who, fields) => {
    person(fields);
    show(<ChatsScreen />);
    expect(warning()).toBeUndefined();
  });

  it("is how little is left, which is asked once for a chat", async () => {
    const check = registerTestMutation(
      lineActions.checkLimit,
      vi.fn(async () => ({
        ok: true,
        value: { room: "ENOUGH", left: 30, needs: 7 },
      })),
    );
    show(<ChatsScreen />);
    expect(check).not.toHaveBeenCalled();
    await act(async () => box().focus());
    expect(
      screen.getByText("30 LINE messages left this month"),
    ).toBeInTheDocument();
    expect(screen.getByText("One answer here uses 7.")).toBeInTheDocument();
    await type("Hello");
    await act(async () => box().blur());
    await act(async () => box().focus());
    expect(check).toHaveBeenCalledTimes(1);
    await press();
    expect(sent).toHaveLength(1);
  });

  it("is that too little is left for one answer, which may be tried", async () => {
    registerTestMutation(lineActions.checkLimit, async () => ({
      ok: true,
      value: { room: "NOT_ENOUGH", left: 3, needs: 7 },
    }));
    show(<ChatsScreen />);
    await act(async () => box().focus());
    expect(
      screen.getByText("Not enough LINE messages left this month"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("3 are left, and one answer here uses 7."),
    ).toBeInTheDocument();
    // LINE decides: its count may be newer than ours.
    await type("Hello");
    expect(sendButton()).toBeEnabled();
  });

  it("is nothing while enough is left", async () => {
    show(<ChatsScreen />);
    await act(async () => box().focus());
    expect(screen.queryByText(/left this month/)).toBeNull();
  });
});

describe("somebody who cannot answer", () => {
  it("has no box, and no button that is for those who can", () => {
    desk.viewer = { ...EVERYTHING, canSend: false, canManageGroups: false };
    desk.messages["a"]!.push(
      ours("failed", { state: "FAILED", reason: "LINE_BUSY" }),
    );
    show(<ChatsScreen />);
    expect(screen.queryByRole("textbox")).toBeNull();
    for (const name of ["Send again", "No answer needed", "More"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(
      screen.getByText(
        "You can read this chat. Answering needs another right.",
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [{ away: true, problem: "LINE_CHAT_CLOSED" }, "not in this group any more"],
    [
      { kind: "PERSON", away: true, problem: "LINE_CHAT_CLOSED" },
      "blocked the company's LINE account",
    ],
    [{ problem: "LINE_CUSTOMER_CHANGED" }, "This customer is archived"],
    [{ problem: "LINE_CONNECTION_CLOSED" }, "You cannot answer now"],
  ] as const)("is told why: %o", (fields, words) => {
    desk.chats = [chat("a", fields)];
    show(<ChatsScreen />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(
      within(screen.getByRole("log").closest("section")!).getByText(
        new RegExp(words),
      ),
    ).toBeInTheDocument();
  });

  it("keeps the words that were there, and sends nothing", async () => {
    show(<ChatsScreen />);
    await type("Almost done");
    await changeChat("a", { away: true, problem: "LINE_CHAT_CLOSED" });
    expect(box()).toHaveValue("Almost done");
    expect(sendButton()).toBeDisabled();
    await press();
    expect(sent).toEqual([]);
    // Nor does anything go up that cannot be sent.
    const start = registerTestMutation(
      lineWrites.startFile,
      vi.fn(() => new Promise(() => undefined)),
    );
    await act(async () => {
      fireEvent.paste(box(), {
        clipboardData: {
          files: [new File(["x"], "offer.pdf", { type: "application/pdf" })],
        },
      });
    });
    expect(start).not.toHaveBeenCalled();
    expect(screen.queryByText("offer.pdf")).toBeNull();
  });

  it("sets a time for the chat itself, as the words cannot take it along", async () => {
    const remind = registerTestMutation(
      lineWrites.remind,
      vi.fn(async () => ({ ok: true, value: null })),
    );
    show(<ChatsScreen />);
    await type("Almost done");
    await chooseFrom("Remind me", "Tomorrow 09:00");
    expect(screen.getByText("Remind me: Tomorrow 09:00")).toBeInTheDocument();
    expect(remind).not.toHaveBeenCalled();
    await changeChat("a", { away: true, problem: "LINE_CHAT_CLOSED" });
    // It was in the box, and the box goes nowhere.
    expect(screen.queryByText(/^Remind me:/)).toBeNull();
    await chooseFrom("Remind me", "Tomorrow 09:00");
    expect(remind).toHaveBeenCalledExactlyOnceWith({
      chatId: "a",
      remindAt: NOON + 21 * HOUR,
    });
  });

  it("does not offer to upload a file again", async () => {
    registerTestMutation(lineWrites.startFile, async () => {
      throw new Error("Offline");
    });
    show(<ChatsScreen />);
    await act(async () => {
      fireEvent.change(screen.getByTestId("answer-files"), {
        target: {
          files: [new File(["x"], "offer.pdf", { type: "application/pdf" })],
        },
      });
    });
    const again = { name: "Upload offer.pdf again" };
    expect(await screen.findByRole("button", again)).toBeInTheDocument();
    await changeChat("a", { away: true, problem: "LINE_CHAT_CLOSED" });
    expect(screen.queryByRole("button", again)).toBeNull();
  });

  it("is told that a person blocked the account, when it ends there", async () => {
    desk.chats = [chat("a", { kind: "PERSON", friend: true })];
    onSend = async () => refuse("LINE_CHAT_CLOSED");
    show(<ChatsScreen />);
    await type("Hello");
    await press();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This person blocked the company's LINE account.",
    );
  });
});

describe("a time to come back to the chat", () => {
  const remind = vi.fn<(args: object) => Promise<unknown>>();
  beforeEach(() => {
    remind.mockReset().mockResolvedValue({ ok: true, value: null });
    registerTestMutation(lineWrites.remind, remind);
  });
  const choose = (time: string) => chooseFrom("Remind me", time);

  it("counts at once without words, is said once, and goes with a later answer", async () => {
    const remindAt = NOON + 21 * HOUR;
    remind.mockImplementation(async () => {
      commitChat("a", { waitingSince: undefined, remindAt });
      return { ok: true, value: null };
    });
    show(<ChatsScreen />);
    await choose("Tomorrow 09:00");
    expect(remind).toHaveBeenCalledWith({ chatId: "a", remindAt });
    expect(screen.getByText(/^Back on the list:/)).toBeInTheDocument();
    expect(screen.queryByText(/^Remind me:/)).toBeNull();
    // An answer clears the time that was saved, so this one brings it again.
    await type("We look into it");
    expect(screen.getByText("Remind me: Tomorrow 09:00")).toBeInTheDocument();
    await press();
    expect(sent[0]).toMatchObject({ remindAt });
  });

  it("is not there when it was not saved, and no answer takes it along", async () => {
    const saving = held<unknown>();
    remind.mockReturnValue(saving.promise);
    show(<ChatsScreen />);
    await choose("Tomorrow 09:00");
    await type("We look into it");
    expect(screen.queryByText(/^Remind me:/)).toBeNull();
    await saving.give(refuse("INVALID_TIME"));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(/^Remind me:/)).toBeNull();
    await press();
    expect(sent[0]).not.toHaveProperty("remindAt");
  });

  it("does not stay without the words it was to go with", async () => {
    show(<ChatsScreen />);
    await type("We look into it");
    await choose("Tomorrow 09:00");
    await type("");
    expect(screen.queryByText(/^Remind me:/)).toBeNull();
    await type("Done");
    expect(screen.queryByText(/^Remind me:/)).toBeNull();
    expect(remind).not.toHaveBeenCalled();
  });

  it("can be taken off an answer that brings a saved one again", async () => {
    remind.mockImplementation(async (args) => {
      const { remindAt } = args as { remindAt: number | null };
      commitChat("a", {
        waitingSince: undefined,
        remindAt: remindAt ?? undefined,
      });
      return { ok: true, value: null };
    });
    show(<ChatsScreen />);
    await choose("Tomorrow 09:00");
    await type("We look into it");
    await click(screen.getByRole("button", { name: "Remove the reminder" }));
    expect(remind).toHaveBeenLastCalledWith({ chatId: "a", remindAt: null });
    expect(screen.queryByText(/^(Remind me|Back on the list):/)).toBeNull();
    await press();
    expect(sent[0]).not.toHaveProperty("remindAt");
  });

  it("waits for the file that the answer waits for", async () => {
    const going = held<unknown>();
    registerTestMutation(lineWrites.startFile, () => going.promise);
    show(<ChatsScreen />);
    await act(async () => {
      fireEvent.change(screen.getByTestId("answer-files"), {
        target: {
          files: [new File(["x"], "offer.pdf", { type: "application/pdf" })],
        },
      });
    });
    await choose("Tomorrow 09:00");
    expect(remind).not.toHaveBeenCalled();
    expect(screen.getByText("Remind me: Tomorrow 09:00")).toBeInTheDocument();
    // The file is the whole answer, so without it there is no time either.
    await click(screen.getByRole("button", { name: "Remove offer.pdf" }));
    expect(screen.queryByText(/^Remind me:/)).toBeNull();
  });

  it("goes with the words, and can be taken back before", async () => {
    show(<ChatsScreen />);
    await type("We look into it");
    await choose("Tomorrow 09:00");
    expect(screen.getByText("Remind me: Tomorrow 09:00")).toBeInTheDocument();
    expect(remind).not.toHaveBeenCalled();
    await click(screen.getByRole("button", { name: "Remove the reminder" }));
    expect(screen.queryByText("Remind me: Tomorrow 09:00")).toBeNull();
    await choose("Tomorrow 09:00");
    await press();
    expect(sent[0]).toMatchObject({ remindAt: NOON + 21 * HOUR });
    expect(remind).not.toHaveBeenCalled();
  });

  it("is any other one that is still to come", async () => {
    show(<ChatsScreen />);
    await choose("Another time");
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText(/Day/), {
      target: { value: "2026-11-27" },
    });
    fireEvent.change(dialog.getByLabelText(/Time/), {
      target: { value: "11:00" },
    });
    await click(dialog.getByRole("button", { name: "Remind me then" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("still to come");
    fireEvent.change(dialog.getByLabelText(/Time/), {
      target: { value: "15:30" },
    });
    await click(dialog.getByRole("button", { name: "Remind me then" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(remind).toHaveBeenCalledWith({
        chatId: "a",
        remindAt: NOON + 3.5 * HOUR,
      }),
    );
    expect(window.location.search).toBe("?chat=a");
  });
});
