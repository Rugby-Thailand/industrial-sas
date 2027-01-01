/** The customer's page, on the real functions of the server, signed out. */
import {
  act,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { axe } from "jest-axe";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const line = vi.hoisted(() => {
  process.env["NEXT_PUBLIC_CONVEX_URL"] = "https://one.convex.cloud";
  delete process.env["NEXT_PUBLIC_CONVEX_SITE_URL"];
  return {
    call: async (_name: unknown, _args: unknown): Promise<unknown> => 0,
  };
});
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    mutation = (reference: unknown, args: unknown) =>
      line.call(reference, args);
  },
}));

import type { Id } from "../../../convex/_generated/dataModel";
import { allowed, sales, salesWorld, saved } from "@tests/fixtures/sales-world";
import { quotationMessages } from "@/i18n/clientMessages";
import { messagesFor } from "@/i18n/messages";
import type { AppLocale } from "@/i18n/routing";
import { CustomerQuotation, PAGE_SCRIPT } from ".";

// The first answer waits for the server's files, also on a busy machine.
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });

let w: Awaited<ReturnType<typeof salesWorld>>;
let quotationId: Id<"salesQuotations">;
let code: string;
/** What the page asked, by the last word of the function, and what it sent. */
let calls: { readonly name: string; readonly args: Record<string, unknown> }[];
/** Runs instead of the server, or before it. */
let instead: ((name: string) => Promise<unknown> | undefined) | undefined;
const answers = () =>
  calls.filter(({ name }) => name === "answer").map(({ args }) => args);

let scripted = false;
/** The link is opened: its address is in this tab. */
function follow(hash: string) {
  window.history.pushState({}, "", `/quotation#${hash}`);
  if (scripted) act(() => void window.dispatchEvent(new Event("hashchange")));
  else new Function(PAGE_SCRIPT)();
  scripted = true;
}
function show(locale: AppLocale = "en") {
  return render(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Asia/Bangkok"
      // Only what the page gets: a word that is missing fails the test.
      messages={quotationMessages(messagesFor(locale))}
      onError={(error) => {
        throw error;
      }}
    >
      <CustomerQuotation />
    </NextIntlClientProvider>,
  );
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const press = async (name: string | RegExp) =>
  fireEvent.click(await button(name));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const make = async () => {
  const link = allowed(await w.nok.as.query(sales.links.get, { quotationId }))!;
  const made = (await w.nok.as.action(sales.links.make, {
    requestId: w.requestId(),
    quotationId,
    linkNo: link.linkNo,
  })) as { ok: true; value: { linkCode: string } };
  return made.value.linkCode;
};
const see = async () =>
  allowed(await w.fah.as.query(sales.reads.get, { quotationId }))!;
const at = async () => {
  const { revision } = await see();
  return w.at({ quotationId, revision });
};
/** Our people send another price. */
async function sendNewer(eachSatang: readonly number[]) {
  const next = saved(
    await w.fah.as.mutation(sales.prices.newVersion, await at()),
  );
  const ready = saved(
    await w.fah.as.mutation(
      sales.prices.save,
      await w.priceArgs(next, eachSatang),
    ),
  );
  saved(
    await w.nok.as.mutation(sales.sending.send, {
      ...w.at(ready),
      way: "PRINT",
    }),
  );
}
/** Same version taken back (as after a LINE undo) and sent again at another price. */
async function resendSameVersion(eachSatang: readonly number[]) {
  const before = await see();
  await w.world.t.run(async (ctx) => {
    const version = (await ctx.db.query("salesQuotationVersions").first())!;
    await ctx.db.patch(version._id, {
      sentBefore: Math.max(version.sentBefore ?? 0, version.sentAt ?? 0),
      sentAt: undefined,
      paper: undefined,
    });
    await ctx.db.patch(quotationId, { status: "READY", sentWays: [] });
  });
  const back = saved(
    await w.fah.as.mutation(sales.prices.takeBack, {
      ...w.at({ quotationId, revision: before.revision }),
    }),
  );
  const ready = saved(
    await w.fah.as.mutation(
      sales.prices.save,
      await w.priceArgs(back, eachSatang),
    ),
  );
  saved(
    await w.nok.as.mutation(sales.sending.send, {
      ...w.at(ready),
      way: "PRINT",
    }),
  );
}
const endPrice = () =>
  w.world.t.run(async (ctx) => {
    for (const { _id, terms } of await ctx.db
      .query("salesQuotationVersions")
      .collect())
      await ctx.db.patch(_id, {
        terms: { ...terms, validUntil: "2020-01-31" },
      });
  });
const total = "53,928.00";

beforeEach(async () => {
  w = await salesWorld();
  ({ quotationId } = await w.sent());
  code = await make();
  calls = [];
  instead = undefined;
  line.call = async (reference, args) => {
    const name = getFunctionName(
      reference as FunctionReference<"mutation">,
    ).split(":")[1]!;
    calls.push({ name, args: args as Record<string, unknown> });
    return (
      (await instead?.(name)) ??
      (await w.world.t.mutation(
        sales.customerPage[name as "open"],
        args as { code: string },
      ))
    );
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: () => {} })),
  );
  window.sessionStorage.clear();
  delete (window as { quotationCode?: string }).quotationCode;
  window.print = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the code in the address", () => {
  it("is taken out of it, and stays with this tab", async () => {
    follow(code);
    expect(window.location.href).not.toContain(code);
    const { unmount } = show();
    await button("Accept");
    expect(calls).toEqual([{ name: "open", args: { code } }]);
    unmount();
    // The phone loads the page again, or opens it in the other language.
    delete (window as { quotationCode?: string }).quotationCode;
    show("th");
    await button("ตอบรับ");
    expect(calls).toHaveLength(2);
    expect(document.body.innerHTML).not.toContain(code);
    expect(screen.getByRole("link", { name: "EN" })).toHaveAttribute(
      "href",
      "/quotation/en",
    );
  });

  it("stays after # and on the language links when sessionStorage throws", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    follow(code);
    expect(window.location.hash).toBe(`#${code}`);
    const { unmount } = show();
    await button("Accept");
    expect(screen.getByRole("link", { name: "EN" })).toHaveAttribute(
      "href",
      `/quotation/en#${code}`,
    );
    expect(screen.getByRole("link", { name: "ไทย" })).toHaveAttribute(
      "href",
      `/quotation#${code}`,
    );
    // A reload or "Try again" runs PAGE_SCRIPT again with the hash still there.
    unmount();
    delete (window as { quotationCode?: string }).quotationCode;
    new Function(PAGE_SCRIPT)();
    show("th");
    await button("ตอบรับ");
  });

  it("is asked about once, however often somebody looks away", async () => {
    follow(code);
    show();
    await button("Accept");
    fireEvent.focus(window);
    fireEvent(document, new Event("visibilitychange"));
    await press("See the paper");
    await press("Back");
    await button("Accept");
    expect(calls).toHaveLength(1);
  });

  it("is asked about again after a minute away: our answer may be there", async () => {
    follow(code);
    show();
    await button("Accept");
    await sendNewer([430, 410]);
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() + 61_000);
    const title = () => screen.getByRole("heading", { level: 1 });
    const comeBack = () => fireEvent(document, new Event("visibilitychange"));
    // No price changes under somebody who answers.
    await press("Accept");
    comeBack();
    expect(calls).toHaveLength(1);
    await press("Back");
    await button("Accept");
    // Without a signal the page stays as it is.
    instead = () => Promise.reject(new TypeError("Failed to fetch"));
    comeBack();
    await waitFor(() => expect(calls).toHaveLength(2));
    await button("Accept");
    expect(title()).toHaveTextContent("version 1");
    instead = undefined;
    vi.spyOn(Date, "now").mockImplementation(() => now() + 122_000);
    comeBack();
    await waitFor(() => expect(title()).toHaveTextContent("version 2"));
    expect(calls).toHaveLength(3);
  });

  it("is missing, or was cut off: says so, and asks nobody", async () => {
    show();
    await screen.findByText("This page needs the whole link");
    follow(code.slice(0, 20));
    await screen.findByText("This page needs the whole link");
    expect(calls).toEqual([]);
    follow(code);
    await button("Accept");
  });

  it("does not work any more: one calm page that names nobody", async () => {
    const { linkNo } = allowed(
      await w.nok.as.query(sales.links.get, { quotationId }),
    )!;
    allowed(
      await w.nok.as.mutation(sales.links.close, {
        requestId: w.requestId(),
        quotationId,
        linkNo,
      }),
    );
    follow(code);
    const { container } = show();
    await screen.findByText("This link does not work any more");
    expect(container.textContent).toBe(
      "ไทยENThis link does not work any moreAsk the person who sent it for a new one.",
    );
  });
});

describe("the page", () => {
  it("shows what the paper comes to, and the paper itself", async () => {
    follow(code);
    const { container } = show();
    await button("Accept");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Quotation QT-0001, version 1",
    );
    expect(document.title).toBe("Quotation QT-0001");
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent(total);
    expect(main).toHaveTextContent("12,000 ใบ × 4.20");
    expect(main).toHaveTextContent("31 January 2099");
    // One to read, and one that only a printer sees.
    const papers = screen.getAllByTestId("quotation-paper");
    expect(papers).toHaveLength(2);
    for (const paper of papers) expect(paper).toHaveTextContent(total);
    expect(
      papers.filter((one) => one.closest("[data-print-root]")),
    ).toHaveLength(1);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("has the note of the paper, and no line for a seller without a name", async () => {
    await w.world.t.run(async (ctx) => {
      const version = (await ctx.db.query("salesQuotationVersions").first())!;
      const { preparedBy: _by, sentBy: _sentBy, ...paper } = version.paper!;
      await ctx.db.patch(version._id, { note: "Without pallets", paper });
    });
    follow(code);
    show();
    await button("Accept");
    for (const paper of screen.getAllByTestId("quotation-paper")) {
      expect(paper).toHaveTextContent("Without pallets");
      expect(paper).not.toHaveTextContent("พนักงานขาย");
      expect(paper).toHaveTextContent("Prepared by");
    }
  });

  it("prints with one tap, and in LINE opens in the phone's browser", async () => {
    follow(code);
    show();
    await press("Save as PDF or print");
    expect(window.print).toHaveBeenCalledOnce();
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone) Safari Line/15.1.0",
    );
    await press("Save as PDF or print");
    expect(window.print).toHaveBeenCalledOnce();
    await screen.findByText("LINE cannot save or print this page.");
    expect(
      screen.getByRole("link", { name: "Open in the browser" }),
    ).toHaveAttribute("href", `/quotation/en?openExternalBrowser=1#${code}`);
  });

  it("shows a selectable link field in another app when copying is refused", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36",
    );
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: vi
          .fn()
          .mockRejectedValue(new DOMException("Denied", "NotAllowedError")),
      },
      configurable: true,
    });
    follow(code);
    show();
    await press("Save as PDF or print");
    await screen.findByText("This app cannot save or print this page.");
    const expected = new URL(
      `/quotation/en?openExternalBrowser=1#${code}`,
      window.location.origin,
    ).href;
    const field = screen.getByRole("textbox") as HTMLInputElement;
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveValue(expected);
    await press("Copy the link");
    await screen.findByText("Selected. Copy it by hand.");
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe(expected.length);
  });

  it("says that nothing came back, and tries again when asked", async () => {
    instead = () => Promise.reject(new TypeError("Failed to fetch"));
    follow(code);
    show();
    await screen.findByText(/^No answer came/);
    expect(calls).toHaveLength(1);
    instead = undefined;
    await press("Try again");
    await button("Accept");
    expect(calls).toHaveLength(2);
  });

  it("asks to wait after too many tries", async () => {
    instead = async () => ({ ok: false, code: "TOO_OFTEN" });
    follow(code);
    show();
    await screen.findByText(/ten minutes/);
  });
});

describe("a yes", () => {
  const YES = {
    code,
    versionNo: 1,
    sentAt: expect.any(Number),
    kind: "YES",
    name: "Khun Anan",
  };

  it("needs a name, says what it is for, and is kept", async () => {
    follow(code);
    const { container, unmount } = show();
    await press("Accept");
    expect(screen.getByRole("main")).toHaveTextContent(
      `QT-0001, version 1, ${total} baht with tax`,
    );
    expect(
      screen.getByRole("heading", { name: "Accept this quotation" }),
    ).toHaveFocus();
    await press(`Accept ${total} baht`);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Write your name first.",
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Your name")).toHaveFocus(),
    );
    expect(answers()).toEqual([]);
    expect(await axe(container)).toHaveNoViolations();

    type("Your name", " Khun Anan ");
    type(/PO number/, "RW-2291");
    const accept = await button(`Accept ${total} baht`);
    fireEvent.click(accept);
    fireEvent.click(accept);
    const main = () => screen.getByRole("main");
    await waitFor(() =>
      expect(main()).toHaveTextContent("Accepted by Khun Anan"),
    );
    expect(main()).toHaveTextContent("PO RW-2291");
    expect(answers()).toEqual([{ ...YES, code, poNumber: "RW-2291" }]);
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Ask for a change" }),
    ).toBeNull();
    expect((await see()).status).toBe("ACCEPTED");
    unmount();
    show();
    await waitFor(() =>
      expect(main()).toHaveTextContent("Accepted by Khun Anan"),
    );
    // On the paper too.
    expect(screen.getAllByText("ยืนยันแล้ว")).toHaveLength(2);
  });

  it("whose answer was lost is kept, and the next tap does nothing twice", async () => {
    follow(code);
    show();
    await press("Accept");
    type("Your name", "Khun Anan");
    // It arrives, but the phone never hears so.
    const real = line.call;
    line.call = async (reference, args) => {
      const said = await real(reference, args);
      if (calls.at(-1)!.name === "answer" && answers().length === 1)
        throw new TypeError("Load failed");
      return said;
    };
    await press(`Accept ${total} baht`);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No answer came. Check your connection and try again. Nothing you typed is lost.",
    );
    expect(screen.getByLabelText("Your name")).toHaveValue("Khun Anan");
    await press(`Accept ${total} baht`);
    await screen.findByText("Accepted by Khun Anan");
    const { events } = allowed(
      await w.nok.as.query(sales.reads.history, { quotationId }),
    );
    expect(events.filter(({ kind }) => kind === "ANSWERED_YES")).toHaveLength(
      1,
    );
  });

  it("never takes a new price: it shows it, and waits", async () => {
    follow(code);
    show();
    await press("Accept");
    type("Your name", "Khun Anan");
    await sendNewer([430, 410]);
    await press(`Accept ${total} baht`);
    await screen.findByText(
      "There is a new version. Look at it before you answer.",
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "version 2",
    );
    expect(screen.queryByLabelText("Your name")).toBeNull();
    expect(answers()).toHaveLength(1);
    expect((await see()).status).toBe("SENT");
    // Their name is still there when they do want it.
    await press("Accept");
    expect(screen.getByLabelText("Your name")).toHaveValue("Khun Anan");
    await press("Accept 52,644.00 baht");
    await screen.findByText("Accepted by Khun Anan");
    expect(answers().at(-1)).toMatchObject({ versionNo: 2 });
  });

  it("never takes a re-sent price of the same version number", async () => {
    follow(code);
    show();
    await press("Accept");
    type("Your name", "Khun Anan");
    await resendSameVersion([430, 410]);
    await press(`Accept ${total} baht`);
    await screen.findByText(
      "There is a new version. Look at it before you answer.",
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "version 1",
    );
    expect(screen.getByRole("main")).toHaveTextContent("52,644.00");
    expect((await see()).status).toBe("SENT");
    await press("Accept");
    expect(screen.getByLabelText("Your name")).toHaveValue("Khun Anan");
    await press("Accept 52,644.00 baht");
    await screen.findByText("Accepted by Khun Anan");
    expect(answers()).toHaveLength(2);
    expect(answers()[1]!["sentAt"]).not.toBe(answers()[0]!["sentAt"]);
  });

  it("that is too late shows how it stands", async () => {
    follow(code);
    show();
    await press("Accept");
    type("Your name", "Khun Anan");
    saved(
      await w.nok.as.mutation(sales.sending.answer, {
        ...(await at()),
        versionNo: 1,
        kind: "NO",
        message: "Our own words",
      }),
    );
    await press(`Accept ${total} baht`);
    await screen.findByText(/^Nothing was sent. This is how/);
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent("You said no");
    expect(main).not.toHaveTextContent("Our own words");
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });

  it("names the field that the server refused", async () => {
    follow(code);
    show();
    await press("Accept");
    type("Your name", "x".repeat(500));
    await press(`Accept ${total} baht`);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This is too long.",
    );
    expect(screen.getByLabelText("Your name")).toBeInvalid();
  });
});

describe("a change", () => {
  it("sends only the numbers that are other ones, with the words", async () => {
    follow(code);
    const { container, unmount } = show();
    await press("Ask for a change");
    expect(screen.getByLabelText("How many")).toHaveValue("12,000");
    expect(screen.getByLabelText("Price each")).toHaveValue("4.20");
    expect(await axe(container)).toHaveNoViolations();
    await press("Send");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Change a number or write a message.",
    );
    type("Price each", "four");
    await press("Send");
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Type a price/);
    type("Price each", "4");
    type("Message (if you want)", "Can you do this?");
    // The phone loads the page again: what is typed is still there.
    unmount();
    show();
    expect(await screen.findByLabelText("Price each")).toHaveValue("4");
    await press("Send");
    await screen.findByText("You asked for a change");
    expect(answers()).toEqual([
      {
        code,
        versionNo: 1,
        sentAt: expect.any(Number),
        kind: "CHANGE",
        message: "Can you do this?",
        wishes: [{ position: 0, eachSatang: 400 }],
      },
    ]);
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent("Mailer box 260 × 180 × 60 mm: 4.00 each");
    expect(main).toHaveTextContent("“Can you do this?”");
    expect(main).toHaveTextContent("The answer comes on this page.");
    // The old price is still good.
    await button("Accept");
  });

  it("after the last day asks for a new price, without a word", async () => {
    await endPrice();
    follow(code);
    show();
    await screen.findByText("This price ended on 31 January 2020.");
    expect(screen.getAllByTestId("quotation-paper")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
    await press("Ask for a new price");
    await press("Send");
    await screen.findByText("You asked for a new price");
    expect(answers()).toEqual([
      { code, versionNo: 1, sentAt: expect.any(Number), kind: "CHANGE" },
    ]);
  });

  it("drops half-typed numbers when the same version is re-sent at another price", async () => {
    follow(code);
    const { unmount } = show();
    await press("Ask for a change");
    type("Price each", "4");
    type("Message (if you want)", "Can you do this?");
    await resendSameVersion([430, 410]);
    unmount();
    show();
    expect(await screen.findByLabelText("Price each")).toHaveValue("4.10");
    expect(screen.getByLabelText("Message (if you want)")).toHaveValue(
      "Can you do this?",
    );
  });

  it("is what is left when the price ends while they write", async () => {
    follow(code);
    show();
    await press("Accept");
    type("Your name", "Khun Anan");
    await endPrice();
    await press(`Accept ${total} baht`);
    await screen.findByText("Nothing was sent. The price has ended.");
    await button("Ask for a new price");
    expect((await see()).status).toBe("SENT");
  });

  it("allows asking for a change or a new price when an item is free (0.00 or 100% off)", async () => {
    const next = saved(
      await w.fah.as.mutation(sales.prices.newVersion, await at()),
    );
    const args = await w.priceArgs(next, [430, 420]);
    const ready = saved(
      await w.fah.as.mutation(sales.prices.save, {
        ...args,
        lines: [
          ...args.lines,
          {
            kind: "TEXT" as const,
            text: "Sample proof",
            unit: "set",
            quantities: [{ units: 1, scale: 0, eachSatang: 100 }],
            chosen: 0,
            discount: { kind: "PERCENT" as const, value: 10_000 },
          },
        ],
      }),
    );
    saved(
      await w.nok.as.mutation(sales.sending.send, {
        ...w.at(ready),
        way: "PRINT",
      }),
    );
    follow(code);
    const { unmount } = show();
    await press("Ask for a change");
    const prices = screen.getAllByLabelText("Price each");
    expect(prices[1]).toHaveValue("0.00");
    type("Message (if you want)", "Can you deliver sooner?");
    await press("Send");
    await screen.findByText("You asked for a change");
    expect(answers()).toEqual([
      {
        code,
        versionNo: 2,
        sentAt: expect.any(Number),
        kind: "CHANGE",
        message: "Can you deliver sooner?",
      },
    ]);
    // After the last day, asking for a new price also works with the free item untouched.
    unmount();
    await endPrice();
    show();
    await press("Ask for a new price");
    await press("Send");
    await screen.findByText("You asked for a new price");
    expect(answers().at(-1)).toEqual({
      code,
      versionNo: 2,
      sentAt: expect.any(Number),
      kind: "CHANGE",
    });
  });

  it("refuses a misplaced comma such as 4,50 instead of reading it as 450", async () => {
    follow(code);
    show();
    await press("Ask for a change");
    type("Price each", "4,50");
    await press("Send");
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Type a price/);
    expect(answers()).toEqual([]);
    // A valid thousands separator is still accepted.
    type("How many", "10,000");
    type("Price each", "4.00");
    await press("Send");
    await screen.findByText("You asked for a change");
    expect(answers()).toEqual([
      {
        code,
        versionNo: 1,
        sentAt: expect.any(Number),
        kind: "CHANGE",
        wishes: [
          {
            position: 0,
            quantity: { units: 10_000, scale: 0 },
            eachSatang: 400,
          },
        ],
      },
    ]);
  });

  it("marks and focuses the refused line field when the server rejects wishes.N", async () => {
    follow(code);
    show();
    await press("Ask for a change");
    type("Price each", "2,000,000");
    await press("Send");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "These numbers are too large. Check the quantity or price.",
    );
    const price = screen.getByLabelText("Price each");
    const quantity = screen.getByLabelText("How many");
    expect(price).toBeInvalid();
    expect(quantity).toBeValid();
    await waitFor(() => expect(price).toHaveFocus());
    // When both quantity and price changed on the refused line, both are marked.
    type("How many", "2,000,000,000");
    await press("Send");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "These numbers are too large. Check the quantity or price.",
    );
    expect(quantity).toBeInvalid();
    expect(price).toBeInvalid();
    await waitFor(() => expect(quantity).toHaveFocus());
  });
});

describe("status announcements and focus", () => {
  it("keeps one status region mounted across a form and focuses it when settled", async () => {
    follow(code);
    show();
    await button("Ask for a change");
    const status = screen.getByRole("status");
    await press("Ask for a change");
    expect(status).toBeInTheDocument();
    type("Price each", "4");
    await press("Send");
    await waitFor(() =>
      expect(status).toHaveTextContent("You asked for a change"),
    );
    expect(status).toBeInTheDocument();
    expect(status.querySelector('[role="status"]')).toBeNull();
    await waitFor(() => expect(status).toHaveFocus());
    // Back still returns focus to the button that opened the form.
    await press("Ask for a change");
    await press("Back");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Ask for a change" }),
      ).toHaveFocus(),
    );
  });

  it("announces and focuses a newer version in the same status region without nesting", async () => {
    follow(code);
    show();
    await button("Accept");
    const status = screen.getByRole("status");
    await press("Accept");
    expect(status).toBeInTheDocument();
    type("Your name", "Khun Anan");
    await sendNewer([430, 410]);
    await press(`Accept ${total} baht`);
    await waitFor(() =>
      expect(status).toHaveTextContent(
        "There is a new version. Look at it before you answer.",
      ),
    );
    expect(status).toBeInTheDocument();
    expect(status.querySelector('[role="status"]')).toBeNull();
    await waitFor(() => expect(status).toHaveFocus());
  });
});

it("takes a no, with why if they say it", async () => {
  follow(code);
  show();
  await press("No, thank you");
  type(/^Why/, "Too late for us");
  await press("Say no");
  await screen.findByText("You said no");
  expect(answers()).toEqual([
    {
      code,
      versionNo: 1,
      sentAt: expect.any(Number),
      kind: "NO",
      message: "Too late for us",
    },
  ]);
  expect((await see()).status).toBe("LOST");
});

it("closes what is open with the phone's own Back", async () => {
  follow(code);
  show();
  await press("Ask for a change");
  type("Message (if you want)", "Wait");
  act(() => window.history.back());
  await waitFor(async () =>
    expect(await button("Ask for a change")).toHaveFocus(),
  );
  await press("Ask for a change");
  expect(screen.getByLabelText("Message (if you want)")).toHaveValue("Wait");
});

it("says that we work on another price", async () => {
  saved(await w.fah.as.mutation(sales.prices.newVersion, await at()));
  follow(code);
  show();
  await screen.findByText(/^Another price is being worked on/);
  expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
});

describe("a file", () => {
  const fetched = vi.fn<typeof fetch>();
  beforeEach(async () => {
    fetched.mockReset();
    vi.stubGlobal("fetch", fetched);
    instead = async (name) => {
      if (name !== "open") return undefined;
      const page = (await w.world.t.mutation(sales.customerPage.open, {
        code,
      })) as { paper: object };
      return {
        ...page,
        paper: {
          ...page.paper,
          files: [{ place: 2, title: "Drawing", mimeType: "application/pdf" }],
        },
      };
    };
  });

  it("is posted for, so that no address has the code, and saved", async () => {
    fetched.mockResolvedValue(new Response("%PDF"));
    const made = vi.fn((_blob: Blob) => "blob:one");
    Object.assign(URL, { createObjectURL: made, revokeObjectURL: vi.fn() });
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
    follow(code);
    show();
    await press("Save Drawing");
    await waitFor(() => expect(names).toEqual(["Drawing.pdf"]));
    const [url, sent] = fetched.mock.calls[0]!;
    expect(url).toBe("https://one.convex.site/quotation/file");
    expect(JSON.parse(sent!.body as string)).toEqual({
      code,
      versionNo: 1,
      sentAt: expect.any(Number),
      place: 2,
    });
    // A header of its own would make the browser ask first.
    expect(sent!.headers).toBeUndefined();
  });

  it("reloads the page when a file belongs to an earlier sending", async () => {
    fetched.mockResolvedValueOnce(
      Response.json({ ok: false, code: "VERSION_CONFLICT" }, { status: 409 }),
    );
    follow(code);
    show();
    await press("Save Drawing");
    await screen.findByText(
      "There is a new version. Look at it before you answer.",
    );
    expect(calls.filter(({ name }) => name === "open")).toHaveLength(2);
  });

  it("that is gone, or did not come, says so", async () => {
    fetched
      .mockResolvedValueOnce(
        Response.json({ ok: false, code: "NOT_FOUND" }, { status: 404 }),
      )
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    follow(code);
    show();
    await press("Save Drawing");
    await screen.findByText(
      "This file is not here any more. Ask the person who sent the quotation.",
    );
    await press("Save Drawing");
    const main = within(screen.getByRole("main"));
    await main.findByText(/^No answer came/);
  });
});
