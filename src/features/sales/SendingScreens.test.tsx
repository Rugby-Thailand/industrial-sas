/** How a quotation reaches the customer, what they do with it, and their answer. */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { pricedOffer, quotation } from "@tests/fixtures/quotation";
import {
  GET,
  LINE,
  LINK,
  oneQuotation,
  refusedWith,
  savedAs,
  screenAnswers,
  showQuotation,
} from "@tests/fixtures/sales-screen";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { salesActions, salesWrites } from "./salesApi";

const mocks = vi.hoisted(() => ({ answers: {} as Record<string, unknown> }));
vi.mock("@/lib/convex/react", async () => {
  const { getFunctionName } = await import("convex/server");
  const { getTestMutation } = await import("@tests/fixtures/convex-mutation");
  const { answerRead } = await import("@tests/fixtures/sales-reads");
  return {
    useAction: getTestMutation,
    useQuery_experimental: (read: Parameters<typeof answerRead>[2]) =>
      answerRead(mocks.answers, getFunctionName, read),
  };
});
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/sales/quotations",
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) =>
  expect(screen.queryByRole("button", { name })).toBeNull();
const CODE = "c".repeat(43);

const chat = (chatId: string, name: string, problem?: string) => ({
  chatId,
  name,
  ...(problem ? { problem } : {}),
});
const line = (over: object = {}) => ({
  chats: [chat("g1", "Rayong buyers")],
  text: "เรียน Rayong\nใบเสนอราคา QT-0001",
  hasLink: true,
  messages: [],
  ...over,
});
const message = (over: object = {}) => ({
  messageId: "m1",
  chatId: "g1",
  chatName: "Rayong buyers",
  state: "SENT",
  by: "Nok",
  queuedAt: 1,
  canTakeBack: false,
  ...over,
});
const link = (over: object = {}) => ({
  linkNo: 2,
  open: true,
  mayChange: true,
  madeAt: 1,
  madeBy: "Nok",
  ...over,
});
const ready = () =>
  quotation({
    status: "READY",
    waitsFor: "CONTACT",
    request: { what: "Mailer box", cameBy: "LINE" },
    actions: ["send"],
    costs: undefined,
    offer: { ...pricedOffer, readyAt: 1 },
  });
const sent = (over: Parameters<typeof quotation>[0] = {}, ways = ["LINE"]) =>
  quotation({
    status: "SENT",
    waitsFor: "CUSTOMER",
    actions: ["send", "answer"],
    versions: [{ versionNo: 1, sentAt: 1 }],
    costs: undefined,
    offer: {
      ...pricedOffer,
      readyAt: 1,
      sentAt: 1,
      sentWays: ways as ["LINE"],
    },
    ...over,
  });
const room = (value: object = { room: "ENOUGH" }) =>
  registerTestMutation(
    salesActions.checkLineLimit,
    vi.fn(async (_: unknown) => ({ ok: true, requestId: "r", value })),
  );
const makes = (...answers: unknown[]) => {
  const make = vi.fn(async (_: unknown): Promise<unknown> => ({
    ok: true,
    requestId: "r",
    value: { ok: true, linkNo: 2, replayed: false, linkCode: CODE },
  }));
  for (const answer of answers) make.mockResolvedValueOnce(answer);
  registerTestMutation(salesActions.makeLink, make);
  return make;
};
const sends = (...answers: unknown[]) => {
  const send = vi.fn(async (_: unknown): Promise<unknown> => savedAs("SENT"));
  for (const answer of answers) send.mockResolvedValueOnce(answer);
  registerTestMutation(salesWrites.send, send);
  return send;
};
const openMenu = (name: string) =>
  fireEvent.keyDown(button(name), { key: "Enter" });

const print = vi.fn();
beforeEach(() => {
  mocks.answers = screenAnswers();
  print.mockReset();
  vi.stubGlobal("print", print);
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the Send button", () => {
  it("remembers how this customer got the last one", () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line({ lastWay: "EMAIL" });
    const view = showQuotation("CONTACT");
    expect(button("I sent it by email")).toBeEnabled();
    mocks.answers[LINE] = line({ lastWay: "LINE" });
    view.rerender(oneQuotation("CONTACT"));
    expect(button("Send on LINE")).toBeEnabled();
  });

  it("waits until it knows which way that is", () => {
    mocks.answers[GET] = ready();
    delete mocks.answers[LINE];
    showQuotation("CONTACT");
    expect(button("Send on LINE")).toBeDisabled();
  });

  it("is no dead button when the state of LINE could not be read", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = null;
    showQuotation("CONTACT");
    expect(button("Print and hand over")).toBeEnabled();
    openMenu("Another way");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Send on LINE" }),
    );
    expect(await screen.findByTestId("sales-line-sheet")).toHaveTextContent(
      /LINE cannot be used now/,
    );
  });

  it("says why LINE cannot be used, and offers the other ways", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line({ chats: [], problem: "LINE_NO_CHAT" });
    showQuotation("CONTACT");
    expect(button("Print and hand over")).toBeEnabled();
    expect(
      screen.getByText(
        /LINE cannot be used now. This customer has no LINE chat/,
      ),
    ).toBeVisible();
    // Choosing it all the same is no dead end.
    openMenu("Another way");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Send on LINE" }),
    );
    const sheet = await screen.findByTestId("sales-line-sheet");
    expect(within(sheet).getByText(/no LINE chat here yet/)).toBeVisible();
    expect(
      within(sheet).getByRole("button", { name: "Send now" }),
    ).toBeDisabled();
    expect(
      within(sheet).getByRole("button", { name: "I sent it by email" }),
    ).toBeEnabled();
  });
});

describe("a second version", () => {
  // The first one went by all three ways. This one went by none yet.
  const second = () =>
    quotation({
      ...ready(),
      versionNo: 2,
      versions: [{ versionNo: 2 }, { versionNo: 1, sentAt: 1 }],
    });

  it.each([
    ["EMAIL", "I sent it by email"],
    ["PRINT", "Print and hand over"],
  ] as const)("is marked as sent by %s", async (way, name) => {
    mocks.answers[GET] = second();
    mocks.answers[LINE] = line({ lastWay: way });
    makes();
    const send = sends();
    showQuotation("CONTACT");
    fireEvent.click(button(name));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]![0]).toMatchObject({ way });
  });

  it("is sent by LINE", async () => {
    mocks.answers[GET] = second();
    mocks.answers[LINE] = line({ lastWay: "LINE" });
    room();
    const send = sends();
    showQuotation("CONTACT");
    fireEvent.click(button("Send on LINE"));
    await screen.findByTestId("sales-line-sheet");
    fireEvent.click(button("Send now"));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]![0]).toMatchObject({
      way: "LINE",
      chatId: "g1",
    });
  });
});

describe("by LINE", () => {
  it("shows the words, then sends in one tap", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line();
    const check = room();
    const send = sends(refusedWith("LINE_CHAT_CLOSED"));
    showQuotation("CONTACT");
    fireEvent.click(button("Send on LINE"));
    const sheet = await screen.findByTestId("sales-line-sheet");
    expect(sheet).toHaveTextContent("Send to Rayong buyers");
    expect(sheet).toHaveTextContent("ใบเสนอราคา QT-0001");
    expect(sheet).toHaveTextContent("The customer's link is added to it.");
    expect(screen.queryByText("Which chat gets it?")).toBeNull();
    await waitFor(() => expect(check).toHaveBeenCalledOnce());
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(button("Send now"));
    // A refusal stays here, with the words.
    expect(
      await within(sheet).findByText(/not in this chat any more/),
    ).toBeVisible();
    fireEvent.click(button("Send now"));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1]![0]).toMatchObject({
      way: "LINE",
      chatId: "g1",
    });
    await waitFor(() =>
      expect(screen.queryByTestId("sales-line-sheet")).toBeNull(),
    );
  });

  it("asks for the chat only when more than one can be used", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line({
      hasLink: false,
      chats: [
        chat("g1", "Buyers"),
        chat("g2", "Factory"),
        chat("g3", "Old", "LINE_CHAT_CLOSED"),
      ],
    });
    room();
    const send = sends();
    showQuotation("CONTACT");
    fireEvent.click(button("Send on LINE"));
    expect(await screen.findByText("Which chat gets it?")).toBeVisible();
    expect(screen.getByText(/without the customer's link/)).toBeVisible();
    expect(button("Send now")).toBeDisabled();
    expect(
      screen.getByRole("radio", { name: /Old.*not in this chat/ }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Factory" }));
    fireEvent.click(button("Send now"));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]![0]).toMatchObject({ chatId: "g2" });
  });

  it("says that the month has no room, and offers the other ways", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line();
    room({ room: "NOT_ENOUGH", left: 2, needs: 4 });
    showQuotation("CONTACT");
    fireEvent.click(button("Send on LINE"));
    expect(
      await screen.findByText(/counts as 4, one for each person.*2 are left/),
    ).toBeVisible();
    expect(button("Send now")).toBeDisabled();
    expect(
      within(screen.getByTestId("sales-line-sheet")).getByRole("button", {
        name: "Print and hand over",
      }),
    ).toBeEnabled();
  });

  it("can be undone while the server holds it, also after a reload", async () => {
    mocks.answers[GET] = sent();
    mocks.answers[LINE] = line({
      messages: [message({ state: "WAITING", canTakeBack: true })],
    });
    const back = vi.fn(async (_: unknown) => refusedWith("LINE_ALREADY_LEFT"));
    registerTestMutation(salesWrites.takeSendingBack, back);
    const view = showQuotation("CONTACT");
    expect(
      screen.getByText("Going to Rayong buyers in a few seconds"),
    ).toBeVisible();
    expect(screen.queryByText(/went out/)).toBeNull();
    fireEvent.click(button("Undo"));
    expect(await screen.findByText(/Too late/)).toBeVisible();
    expect(back.mock.calls[0]![0]).toMatchObject({
      messageId: "m1",
      expectedRevision: 3,
    });
    mocks.answers[LINE] = line({ messages: [message({ state: "WAITING" })] });
    view.rerender(oneQuotation("CONTACT"));
    noButton("Undo");
    expect(screen.getByText("On its way to Rayong buyers")).toBeVisible();
  });

  it("says why it did not go, and sends it again to the same chat", async () => {
    mocks.answers[GET] = sent({ waitsFor: "CONTACT" }, []);
    mocks.answers[LINE] = line({
      messages: [message({ state: "FAILED", reason: "LINE_BUSY" })],
    });
    // The failed try opened the link, and nobody has it.
    mocks.answers[LINK] = link();
    const send = sends();
    showQuotation("CONTACT");
    expect(screen.getByText("Not sent to Rayong buyers")).toBeVisible();
    expect(screen.getByText("LINE was too busy each time.")).toBeVisible();
    expect(
      screen.getByText("Version 1 did not reach the customer yet."),
    ).toBeVisible();
    expect(
      screen.getByText("The link is open. Nobody looked at it yet."),
    ).toBeVisible();
    fireEvent.click(button("Send again"));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]![0]).toMatchObject({
      way: "LINE",
      chatId: "g1",
    });
  });

  it("sends to look in the chat first when nobody knows", () => {
    const unsure = (sendAgainUntil: number) =>
      line({
        messages: [
          message({ state: "FAILED", reason: "LINE_NOT_SURE", sendAgainUntil }),
        ],
      });
    mocks.answers[GET] = sent();
    mocks.answers[LINE] = unsure(Date.now() + 60_000);
    const view = showQuotation("CONTACT");
    expect(screen.getByText("It may be in Rayong buyers")).toBeVisible();
    expect(screen.getByText(/Look in the chat first/)).toBeVisible();
    expect(button("It is not there, send again")).toBeEnabled();
    mocks.answers[LINE] = unsure(1);
    view.rerender(oneQuotation("CONTACT"));
    noButton(/send again/);
    expect(screen.getByText(/send it another way/)).toBeVisible();
  });
});

describe("the customer's link", () => {
  it("is made by a tap and never by opening the page", async () => {
    mocks.answers[GET] = sent();
    mocks.answers[LINK] = link();
    const write = vi.fn(async (_: unknown[]) => {});
    vi.stubGlobal(
      "ClipboardItem",
      class {
        constructor(readonly parts: object) {}
      },
    );
    vi.stubGlobal("navigator", { ...navigator, clipboard: { write } });
    const make = makes();
    showQuotation("CONTACT");
    expect(make).not.toHaveBeenCalled();
    fireEvent.click(button("Copy link"));
    expect(await screen.findByText(/^Copied/)).toBeVisible();
    expect(make).toHaveBeenCalledOnce();
    expect(make.mock.calls[0]![0]).toMatchObject({ linkNo: 2 });
    expect(document.body).not.toHaveTextContent(CODE);
    fireEvent.click(button("Copy link"));
    await waitFor(() => expect(make).toHaveBeenCalledTimes(2));
  });

  it("shows the address when the browser refuses to copy", async () => {
    mocks.answers[GET] = sent();
    mocks.answers[LINK] = link();
    makes();
    showQuotation("CONTACT");
    fireEvent.click(button("Copy link"));
    expect(
      await screen.findByRole("textbox", { name: "The customer's link" }),
    ).toHaveValue(`${window.location.origin}/quotation#${CODE}`);
  });

  it("asks for another code when the first went lost with its answer", async () => {
    mocks.answers[GET] = sent();
    mocks.answers[LINK] = link();
    const make = makes({
      ok: true,
      requestId: "r",
      value: { ok: true, linkNo: 2, replayed: true },
    });
    showQuotation("CONTACT");
    fireEvent.click(button("Show QR code"));
    expect(await screen.findByText("Scan to see the quotation")).toBeVisible();
    expect(
      await screen.findByRole("img", { name: "QR code of QT-0001" }),
    ).toBeVisible();
    expect(make).toHaveBeenCalledTimes(2);
  });

  it("opens the QR code only once the write let go of the page", async () => {
    mocks.answers[GET] = sent();
    mocks.answers[LINK] = link();
    makes();
    renderWithIntl(
      <NavigationGuardProvider>
        {oneQuotation("CONTACT")}
      </NavigationGuardProvider>,
      { locale: "en", preserveProviders: true },
    );
    fireEvent.click(button("Show QR code"));
    expect(await screen.findByText("Scan to see the quotation")).toBeVisible();
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    expect(screen.queryByText("Discard changes?")).toBeNull();
  });

  it.each([
    ["TOO_MANY_CODES", /given out 100 times/],
    ["TOO_OFTEN", /Try again in ten minutes/],
    ["VERSION_CONFLICT", /Somebody closed the link first/],
    ["CUSTOMER_ARCHIVED", /This customer is archived/],
  ])("says %s in plain words", async (code, words) => {
    mocks.answers[GET] = sent();
    mocks.answers[LINK] = link();
    makes(refusedWith(code));
    showQuotation("CONTACT");
    fireEvent.click(button("Show QR code"));
    expect(await screen.findByText(words)).toBeVisible();
    expect(screen.queryByText("Scan to see the quotation")).toBeNull();
  });

  it("stops every copy after a plain question", async () => {
    mocks.answers[GET] = sent();
    mocks.answers[LINK] = link({ opened: { versionNo: 1, at: 1 } });
    const close = vi.fn(async (_: unknown) => savedAs("SENT", 3));
    registerTestMutation(salesWrites.closeLink, close);
    showQuotation("CONTACT");
    expect(screen.getByText(/The customer opened version 1/)).toBeVisible();
    fireEvent.click(button("Close the link"));
    const ask = await screen.findByRole("dialog");
    expect(ask).toHaveTextContent(/Every link and QR code.*stops/);
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(
      within(ask).getByRole("button", { name: "Close the link" }),
    );
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(close.mock.calls[0]![0]).toMatchObject({ linkNo: 2 });
  });

  it("says somebody changed the link when closing hits a version conflict", async () => {
    mocks.answers[GET] = sent();
    mocks.answers[LINK] = link();
    registerTestMutation(salesWrites.closeLink, async () =>
      refusedWith("VERSION_CONFLICT", { field: "linkNo" }),
    );
    showQuotation("CONTACT");
    fireEvent.click(button("Close the link"));
    const ask = await screen.findByRole("dialog");
    fireEvent.click(
      within(ask).getByRole("button", { name: "Close the link" }),
    );
    expect(
      await within(ask).findByText(
        "Somebody changed the link first. Look at it, then try again.",
      ),
    ).toBeVisible();
  });

  it("only tells the Price setter whether the newest version was opened", () => {
    mocks.answers[GET] = sent({
      actions: ["newVersion"],
      versionNo: 2,
      versions: [
        { versionNo: 2, sentAt: 2 },
        { versionNo: 1, sentAt: 1 },
      ],
    });
    mocks.answers[LINK] = link({
      mayChange: false,
      opened: { versionNo: 1, at: 1 },
    });
    showQuotation("PRICE");
    expect(
      screen.getByText("The customer opened version 1, not version 2 yet."),
    ).toBeVisible();
    noButton("Copy link");
    noButton("Close the link");
  });
});

describe("on paper", () => {
  it("is sent, gets its QR code and prints, in one tap", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line({ lastWay: "PRINT" });
    const send = sends();
    const make = makes();
    showQuotation("CONTACT");
    fireEvent.click(button("Print and hand over"));
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]![0]).toMatchObject({ way: "PRINT" });
    // Before the first version went out there was no link to read.
    expect(make.mock.calls[0]![0]).toMatchObject({ linkNo: 1 });
    const paper = document.querySelector("[data-print-root]")!;
    expect(paper).toHaveTextContent("สแกนเพื่อดูและตอบรับ");
    expect(paper.querySelector("svg")).not.toBeNull();
  });

  it("prints without a code when there is none, and says so", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line({ lastWay: "PRINT" });
    sends();
    makes(refusedWith("TOO_MANY_CODES"));
    showQuotation("CONTACT");
    fireEvent.click(button("Print and hand over"));
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    expect(screen.getByText(/This paper has no QR code/)).toBeVisible();
    expect(screen.getByText(/given out 100 times/)).toBeVisible();
  });

  it("does not print what was not sent", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line({ lastWay: "PRINT" });
    sends(refusedWith("STEP_IS_OVER"));
    showQuotation("CONTACT");
    fireEvent.click(button("Print and hand over"));
    expect(await screen.findByText(/already done/)).toBeVisible();
    expect(print).not.toHaveBeenCalled();
  });

  it("tells Customer contact the price ended when sending is refused with VALID_UNTIL_NEEDED", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line({ lastWay: "PRINT" });
    sends(refusedWith("VALID_UNTIL_NEEDED", { field: "terms.validUntil" }));
    showQuotation("CONTACT");
    fireEvent.click(button("Print and hand over"));
    expect(
      await screen.findByText(
        "The price has ended. The Price setter chooses a new day first.",
      ),
    ).toBeVisible();
    expect(print).not.toHaveBeenCalled();
  });

  it("tells Customer contact the price ended when sending by LINE is refused with VALID_UNTIL_NEEDED", async () => {
    mocks.answers[GET] = ready();
    mocks.answers[LINE] = line({ lastWay: "LINE" });
    room();
    sends(refusedWith("VALID_UNTIL_NEEDED", { field: "terms.validUntil" }));
    showQuotation("CONTACT");
    fireEvent.click(button("Send on LINE"));
    const sheet = await screen.findByTestId("sales-line-sheet");
    fireEvent.click(within(sheet).getByRole("button", { name: "Send now" }));
    expect(
      await within(sheet).findByText(
        "The price has ended. The Price setter chooses a new day first.",
      ),
    ).toBeVisible();
  });
});

describe("the customer's answer", () => {
  const change = {
    kind: "CHANGE" as const,
    name: "Anan",
    by: "Rayong",
    byLink: true as const,
    versionNo: 1,
    at: 1,
    message: "We need it sooner",
    wishes: [
      { position: 0, quantity: { units: 8000, scale: 0 }, eachSatang: 395 },
    ],
  };

  it("has their numbers next to ours, and starts the next version", async () => {
    mocks.answers[GET] = sent({
      status: "CHANGE_ASKED",
      waitsFor: "PRICE",
      actions: ["newVersion"],
      answer: change,
    });
    const next = vi.fn(async (_: unknown) => savedAs("PRICING"));
    registerTestMutation(salesWrites.newVersion, next);
    showQuotation("PRICE");
    const answer = screen.getByTestId("sales-answer");
    expect(answer).toHaveTextContent("Anan asks for a change");
    expect(answer).toHaveTextContent(/By the link/);
    expect(answer).toHaveTextContent("We need it sooner");
    expect(answer).toHaveTextContent(/Ours12,000\s*4.20 each/);
    expect(answer).toHaveTextContent(/They want8,000\s*3.95 each/);
    fireEvent.click(button("Start version 2 with this"));
    await waitFor(() => expect(next).toHaveBeenCalledOnce());
  });

  it("names who said yes and their PO number, without a next step for others", () => {
    const { wishes: _, ...yes } = change;
    mocks.answers[GET] = sent({
      status: "ACCEPTED",
      waitsFor: "CONTACT",
      actions: [],
      answer: { ...yes, kind: "YES", poNumber: "RW-2291" },
    });
    showQuotation("CONTACT");
    const answer = screen.getByTestId("sales-answer");
    expect(answer).toHaveTextContent("Anan said yes");
    expect(answer).toHaveTextContent("RW-2291");
    noButton(/Start version/);
  });
});
