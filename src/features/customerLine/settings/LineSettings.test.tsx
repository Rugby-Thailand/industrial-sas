import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACCOUNT,
  address,
  askedNow,
  change,
  chat,
  closeDesk,
  commit,
  commitChat,
  DAY,
  desk,
  EVERYTHING,
  grant,
  held,
  NOON,
  openAt,
  openDesk,
  show,
} from "@tests/fixtures/chat-desk";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { nativeBack } from "@tests/fixtures/native-back";
import { chooseOption } from "@tests/fixtures/select-control";
import { lineActions, lineRefs, lineWrites, type Account } from "../lineApi";
import { LineSettingsScreen } from "./LineSettingsScreen";

const PAGE = "/en/master-data/customers/line/settings";
const OK = { ok: true, value: null } as const;
const CONNECTED = { ok: true, value: ACCOUNT } as const;
/** How an action of the account refuses; a mutation answers with the code. */
const refusal = (code: string) =>
  new ConvexError({ code, requestId: "request-1" });
const { testSentAt: _sent, ...untested } = ACCOUNT;
const SETUP: Account = { ...untested, state: "setup" };

beforeEach(() => {
  openDesk();
  openAt("", "/en/master-data/customers/line?list=ALL", PAGE);
});
afterEach(closeDesk);

const click = (element: HTMLElement) =>
  act(async () => {
    fireEvent.click(element);
  });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const secret = () => screen.getByLabelText<HTMLInputElement>(/Channel secret/);
const token = () =>
  screen.getByLabelText<HTMLInputElement>(/Channel access token/);
const fill = (field: HTMLElement, value: string) =>
  act(async () => {
    fireEvent.change(field, { target: { value } });
  });
/** Everything the browser would still have after the page is closed. */
const kept = () =>
  JSON.stringify([
    { ...window.sessionStorage },
    { ...window.localStorage },
    window.location.href,
    window.history.state,
  ]);

describe("the keys", () => {
  beforeEach(() => {
    desk.account = null;
  });

  it("are checked with LINE, and then nowhere on the page or in the browser", async () => {
    const answer = held<unknown>();
    const connect = registerTestMutation(
      lineActions.connect,
      vi.fn(() => answer.promise),
    );
    show(<LineSettingsScreen />);
    expect(secret()).toHaveAttribute("type", "password");
    expect(token()).toHaveAttribute("type", "password");
    expect(secret()).toHaveAttribute("autocomplete", "off");
    await fill(secret(), " secret-7 ");
    await fill(token(), " token-7 ");
    expect(kept()).not.toMatch(/secret-7|token-7/);
    await click(button("Check and connect"));
    expect(connect).toHaveBeenCalledExactlyOnceWith({
      channelSecret: "secret-7",
      accessToken: "token-7",
    });
    expect(kept()).not.toMatch(/secret-7|token-7/);
    await answer.give(CONNECTED);
    await change((now) => (now.account = SETUP));
    expect(document.body.innerHTML).not.toMatch(/secret-7|token-7/);
    for (const field of screen.queryAllByLabelText<HTMLInputElement>(/Channel/))
      expect(field.value).toBe("");
    expect(kept()).not.toMatch(/secret-7|token-7/);
  });

  it("are asked for both, and say what LINE did not take", async () => {
    const connect = registerTestMutation(
      lineActions.connect,
      vi.fn(async () => {
        throw refusal("LINE_BOT_VERIFICATION_FAILED");
      }),
    );
    show(<LineSettingsScreen />);
    await fill(secret(), "secret-7");
    await click(button("Check and connect"));
    expect(screen.getByRole("alert")).toHaveTextContent("Fill in both keys.");
    expect(connect).not.toHaveBeenCalled();
    await fill(token(), "token-7");
    await click(button("Check and connect"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "LINE did not take the access token",
    );
    // Only the wrong one is copied again.
    expect(secret()).toHaveValue("secret-7");
  });

  it("are not lost by a slip on Back", async () => {
    show(<LineSettingsScreen />);
    await fill(secret(), "secret-7");
    await nativeBack();
    expect(address()).toBe(PAGE);
    await click(button(/^Discard/));
    await waitFor(() =>
      expect(address()).toBe("/en/master-data/customers/line?list=ALL"),
    );
  });

  it("are changed under a button once the account works, and cleared then", async () => {
    desk.account = ACCOUNT;
    registerTestMutation(lineActions.connect, async () => CONNECTED);
    show(<LineSettingsScreen />);
    const open = button("Change the keys");
    expect(open).toHaveAttribute("aria-expanded", "false");
    await click(open);
    await fill(secret(), "secret-8");
    await fill(token(), "token-8");
    await click(button("Check and connect"));
    expect(open).toHaveAttribute("aria-expanded", "false");
    await click(open);
    expect(secret()).toHaveValue("");
    expect(token()).toHaveValue("");
  });
});

describe("the account", () => {
  it("shows its three steps and the address for LINE", () => {
    const { webhookVerifiedAt: _verified, ...account } = SETUP;
    desk.account = account;
    show(<LineSettingsScreen />);
    expect(screen.getByText("Not ready yet")).toBeInTheDocument();
    expect(screen.getAllByText("Not yet")).toHaveLength(2);
    expect(screen.getByTestId("line-webhook-url")).toHaveTextContent(
      "https://example.convex.site/webhooks/customer-line/1",
    );
    // Nothing can be tested before LINE knows that address.
    expect(screen.getByText("Possible after Verify.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send the test" })).toBeNull();
  });

  it("sends the test to a new chat only, and says when it is not sure", async () => {
    desk.account = SETUP;
    desk.chats = [
      chat("linked", { name: "Thai Box dock" }),
      chat("away", { state: "NEW", lineName: "Left", away: true }),
      chat("one", {
        state: "NEW",
        lineName: "Our test",
        customer: undefined,
      }),
      chat("two", {
        state: "NEW",
        lineName: "Other",
        customer: undefined,
      }),
    ];
    const test = registerTestMutation(
      lineActions.test,
      vi.fn(async () => {
        throw refusal("LINE_TEST_UNCONFIRMED");
      }),
    );
    show(<LineSettingsScreen />);
    expect(button("Send the test")).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText("Send a test message to"), {
      key: "Enter",
    });
    expect(
      screen.getAllByRole("option").map(({ textContent }) => textContent),
    ).toEqual(["Our test", "Other"]);
    fireEvent.keyDown(screen.getByRole("option", { name: "Our test" }), {
      key: "Enter",
    });
    await click(button("Send the test"));
    expect(test).toHaveBeenCalledExactlyOnceWith({
      connectionId: "account",
      chatId: "one",
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "LINE did not say whether the test arrived",
    );
    // It was linked meanwhile: no test goes to a customer.
    await change((now) => {
      now.chats = now.chats.map((one) =>
        one._id === "one" ? { ...one, state: "LINKED" } : one,
      );
    });
    chooseOption("Send a test message to", "Other");
    await click(button("Send the test"));
    expect(test).toHaveBeenLastCalledWith({
      connectionId: "account",
      chatId: "two",
    });
  });

  it("asks for no chats before LINE reached the app, or without the right to read them", async () => {
    const { webhookVerifiedAt: _verified, ...account } = SETUP;
    desk.account = account;
    desk.viewer = { ...EVERYTHING, canRead: false, canManageGroups: false };
    show(<LineSettingsScreen />);
    expect(screen.getByText("Possible after Verify.")).toBeInTheDocument();
    expect(askedNow(lineRefs.chats)).toEqual([]);

    await change((now) => (now.account = SETUP));
    expect(
      screen.getByText(/you also need the right to read the chats/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Add the account to a LINE group/)).toBeNull();
    expect(askedNow(lineRefs.chats)).toEqual([]);

    await change((now) => (now.viewer = EVERYTHING));
    expect(
      screen.getByText(/Add the account to a LINE group/),
    ).toBeInTheDocument();
  });

  it("says when the chats for a test did not load", () => {
    desk.account = SETUP;
    desk.viewer = { ...EVERYTHING, canManageGroups: false };
    desk.failed.add("customerLine/chats:list");
    show(<LineSettingsScreen />);
    expect(screen.getByText("The chats did not open")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send the test" })).toBeNull();
  });

  it("offers no test once it works", () => {
    show(<LineSettingsScreen />);
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send the test" })).toBeNull();
  });

  it("is disconnected after a question, which leaves no step behind", async () => {
    const answer = held<unknown>();
    const disconnect = registerTestMutation(
      lineWrites.disconnect,
      vi.fn(async () => {
        const said = await answer.promise;
        commit((now) => {
          now.account = { ...ACCOUNT, state: "disconnected" };
        });
        return said;
      }),
    );
    show(<LineSettingsScreen />);
    await click(button("Disconnect"));
    const dialog = within(screen.getByRole("dialog"));
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Disconnect Siam Care?",
    );
    expect(disconnect).not.toHaveBeenCalled();
    await click(dialog.getByRole("button", { name: "Disconnect" }));
    // It cannot be left while it goes on.
    await nativeBack();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await answer.give(OK);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(address()).toBe(PAGE));
    expect(disconnect).toHaveBeenCalledExactlyOnceWith({
      connectionId: "account",
    });
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
    expect(secret()).toBeInTheDocument();
    await nativeBack();
    expect(address()).toBe("/en/master-data/customers/line?list=ALL");
  });

  it("lists what has to be set at LINE", () => {
    show(<LineSettingsScreen />);
    const section = screen
      .getByRole("heading", { name: "Settings at LINE" })
      .closest("section")!;
    const line = (name: string) =>
      within(section).getByText(name).closest("div")!.textContent;
    for (const name of [
      "Use webhook",
      "Webhook redelivery",
      "Allow bot to join group chats",
    ])
      expect(line(name)).toBe(`${name}On`);
    for (const name of ["Chat", "Greeting message", "Auto-response messages"])
      expect(line(name)).toBe(`${name}Off`);
  });
});

describe("the first message in a new chat", () => {
  const words = () =>
    screen.getByRole<HTMLTextAreaElement>("textbox", { name: "What it says" });
  const setNote = vi.fn(async ({ note }: { note: string }) => {
    commit((now) => {
      now.account = { ...ACCOUNT, ...(note === "" ? {} : { note }) };
    });
    return OK;
  });
  beforeEach(() => {
    setNote.mockClear();
    registerTestMutation(lineWrites.setNote, setNote);
  });

  it("has the standard words until somebody writes others", async () => {
    show(<LineSettingsScreen />);
    expect(words()).toHaveValue(ACCOUNT.defaultNote);
    expect(
      screen.queryByRole("button", { name: "Use the standard words" }),
    ).toBeNull();
    expect(button("Save")).toBeDisabled();
    await fill(words(), "Hello");
    await click(button("Save"));
    expect(setNote).toHaveBeenLastCalledWith({
      connectionId: "account",
      note: "Hello",
    });
    expect(screen.getByText("Saved")).toBeInTheDocument();
    // Back to the app's own words, which may change one day.
    await click(button("Use the standard words"));
    expect(words()).toHaveValue(ACCOUNT.defaultNote);
    await click(button("Save"));
    expect(setNote).toHaveBeenLastCalledWith({
      connectionId: "account",
      note: "",
    });
  });

  it("asks before changed words are left", async () => {
    show(<LineSettingsScreen />);
    await fill(words(), "Hello");
    await nativeBack();
    expect(address()).toBe(PAGE);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("chats that are not a customer's", () => {
  beforeEach(() => {
    desk.chats = [
      chat("gone", {
        state: "NOT_CUSTOMER",
        customer: undefined,
        firstAt: NOON - 40 * DAY,
        version: 7,
      }),
    ];
  });

  it("can be used again", async () => {
    const again = registerTestMutation(
      lineWrites.useAgain,
      vi.fn(async () => {
        commitChat("gone", { state: "NEW" });
        return OK;
      }),
    );
    show(<LineSettingsScreen />);
    expect(screen.getByText("First message: Sun 18 Oct")).toBeInTheDocument();
    await click(button("Use again"));
    expect(again).toHaveBeenCalledExactlyOnceWith({
      chatId: "gone",
      expectedVersion: 7,
    });
    expect(screen.queryByText("Not a customer")).toBeNull();
  });
});

describe("who may do what", () => {
  it("has only the part that somebody may change", () => {
    desk.viewer = { ...EVERYTHING, canManageConnection: false };
    desk.chats = [chat("gone", { state: "NOT_CUSTOMER" })];
    show(<LineSettingsScreen />);
    expect(screen.getByText("Not a customer")).toBeInTheDocument();
    expect(screen.queryByText("Connected")).toBeNull();
    expect(askedNow(lineRefs.account)).toEqual([]);
  });

  it("is never an empty page for somebody who may only manage chats", async () => {
    desk.viewer = { ...EVERYTHING, canManageConnection: false };
    desk.silent.add("customerLine/chats:list");
    show(<LineSettingsScreen />);
    const title = () =>
      screen.queryByRole("heading", { name: "Not a customer" });
    expect(title()).toBeInTheDocument();
    expect(screen.getByText("Opening the chats")).toBeInTheDocument();

    await change((now) => {
      now.silent.clear();
      now.failed.add("customerLine/chats:list");
    });
    expect(title()).toBeInTheDocument();
    expect(screen.getByText("The chats did not open")).toBeInTheDocument();

    await change((now) => now.failed.clear());
    expect(title()).toBeInTheDocument();
    expect(screen.getByText(/^No chat is marked/)).toBeInTheDocument();

    // Beside the account it is there only when it has something to say.
    await change((now) => (now.viewer = EVERYTHING));
    expect(title()).toBeNull();
    await change((now) => now.failed.add("customerLine/chats:list"));
    expect(title()).toBeInTheDocument();
  });

  it("has nothing for a reader", () => {
    desk.viewer = {
      ...EVERYTHING,
      canManageConnection: false,
      canManageGroups: false,
    };
    show(<LineSettingsScreen />);
    expect(
      screen.getByText("You do not have the right to change this"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

it("leads to the chats with Back, when it was opened by a link", async () => {
  grant("customerLine.groups.read");
  openAt("", undefined, PAGE);
  show(<LineSettingsScreen />);
  await click(button("Back"));
  expect(address()).toBe("/en/master-data/customers/line");
});

it("leads to the customers with Back for somebody who may not read the chats", async () => {
  openAt("", undefined, PAGE);
  show(<LineSettingsScreen />);
  await click(button("Back"));
  expect(address()).toBe("/en/master-data/customers");
});

it("is in Thai", () => {
  show(<LineSettingsScreen />, "th");
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("LINE");
  expect(screen.queryByText("Connected")).toBeNull();
});
