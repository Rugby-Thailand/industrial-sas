/** What each of the four people meets, and what their buttons send. */
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  LINE_ID,
  pricedOffer,
  quotation,
  QUOTATION_ID,
} from "@tests/fixtures/quotation";

import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import {
  EVENT_KINDS,
  STEP_PERMISSION,
  type Step,
} from "../../../convex/model/sales/quotations";
import { ORDER_PERMISSION } from "../../../convex/model/authorization/navigationPermissions";
import en from "../../../messages/en/sales.json";
import th from "../../../messages/th/sales.json";
import { NewQuotation } from "./NewQuotation";
import { QuotationList } from "./QuotationList";
import { QuotationScreen } from "./QuotationScreen";
import { salesActions, salesWrites } from "./salesApi";

const mocks = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  asked: new Set<string>(),
  args: {} as Record<string, unknown>,
}));
vi.mock("@/lib/convex/react", async () => ({
  useAction: (await import("@tests/fixtures/convex-mutation")).getTestMutation,
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args: unknown;
  }) => {
    if (args === "skip") return { status: "pending" };
    const name = getFunctionName(query);
    mocks.asked.add(name);
    mocks.args[name] = args;
    return name in mocks.answers
      ? { status: "success", data: { ok: true, value: mocks.answers[name] } }
      : { status: "pending" };
  },
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/sales/quotations",
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

const GET = "sales/reads:get";
const page = (what: "list" | "one", ...steps: Step[]) => (
  <EffectiveGrantsProvider
    value={{
      ready: true,
      grantedCodes: steps.map((step) => STEP_PERMISSION[step]),
    }}
  >
    {what === "list" ? (
      <QuotationList />
    ) : (
      <QuotationScreen quotationId={QUOTATION_ID} />
    )}
  </EffectiveGrantsProvider>
);
const show = (...args: Parameters<typeof page>) =>
  renderWithIntl(page(...args), { locale: "en", preserveProviders: true });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const tabs = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
const saved = (revision = 4) => ({
  ok: true,
  requestId: "r",
  value: { ok: true, quotationId: QUOTATION_ID, revision },
});

beforeEach(() => {
  mocks.asked.clear();
  mocks.answers = {
    "sales/reads:people": [
      { step: "CONTACT", names: ["Nok Dee"], more: false },
      { step: "COST", names: ["Beam Dee"], more: false },
      { step: "PRICE", names: ["Ann Dee"], more: false },
      { step: "APPROVE", names: ["Boss Dee"], more: false },
    ],
    "sales/settings:get": { lowPriceBps: 1200, mineBps: 1200, version: 0 },
    "sales/reads:history": { events: [], more: false },
    "sales/reads:logo": null,
    "sales/reads:earlier": [],
    "sales/links:get": null,
    "sales/lineSending:get": {
      groups: [{ groupId: "group-1", name: "Rayong" }],
      hasLink: true,
      messages: [],
    },
  };
});
afterEach(cleanup);

describe("the list", () => {
  const row = (over: object = {}) => {
    const { offer: _, ...one } = quotation();
    return { ...one, updatedAt: 0, ...over };
  };
  beforeEach(() => {
    mocks.answers["sales/reads:waiting"] = [
      { step: "CONTACT", quotations: [row()], more: false },
    ];
    mocks.answers["sales/reads:list"] = { quotations: [] };
  });

  it("asks nothing for somebody without one of the four rights", () => {
    show("list");
    expect(screen.getByTestId("sales-no-access")).toBeVisible();
    expect([...mocks.asked]).toEqual([]);
  });

  it("asks for all quotations when more waits than it shows, and none twice", () => {
    const shown = (more: boolean) => {
      mocks.answers["sales/reads:waiting"] = [
        { step: "CONTACT", quotations: [row()], more },
      ];
      mocks.answers["sales/reads:list"] = {
        quotations: more ? [row(), row({ quotationId: "quotation-51" })] : [],
      };
      show("list", "CONTACT");
      const rows = screen.getAllByRole("link", {
        name: new RegExp(row().customer.name),
      }).length;
      cleanup();
      return { asked: mocks.args["sales/reads:list"], rows };
    };
    expect(shown(false).asked).not.toHaveProperty("withMine");
    // The one that waits once, and the other in both groups.
    expect(shown(true)).toMatchObject({ asked: { withMine: true }, rows: 3 });
  });

  it("asks nothing for the Planner, whose orders have no price", () => {
    const pages = [
      <QuotationList key="list" />,
      <QuotationScreen key="one" quotationId={QUOTATION_ID} />,
      <NewQuotation key="new" />,
    ];
    for (const one of pages) {
      renderWithIntl(
        <EffectiveGrantsProvider
          value={{ ready: true, grantedCodes: [ORDER_PERMISSION.plan] }}
        >
          {one}
        </EffectiveGrantsProvider>,
        { locale: "en", preserveProviders: true },
      );
      expect(screen.getByTestId("sales-no-access")).toBeVisible();
      cleanup();
    }
    expect([...mocks.asked]).toEqual([]);
  });

  it("opens what waits, and lets only Customer contact start a new one", () => {
    show("list", "CONTACT");
    expect(screen.getByRole("link", { name: /Rayong/ })).toHaveAttribute(
      "href",
      `/sales/quotations/${QUOTATION_ID}`,
    );
    expect(screen.getByRole("link", { name: "New quotation" })).toBeVisible();
    cleanup();
    show("list", "COST");
    expect(screen.queryByRole("link", { name: "New quotation" })).toBeNull();
  });
});

describe("one quotation", () => {
  it("shows the Cost maker the cost, and sends it with what was typed", async () => {
    mocks.answers[GET] = quotation({
      status: "COSTING",
      waitsFor: "COST",
      actions: ["saveCost", "askContact"],
      lines: [],
      costs: [],
      offer: undefined,
    });
    const save = vi.fn(async (_: unknown) => saved());
    registerTestMutation(salesWrites.saveCost, save);
    show("one", "COST");
    expect(tabs()).toEqual(["Requestdone", "Cost"]);
    fireEvent.change(screen.getByLabelText("Cost each, baht"), {
      target: { value: "3.444" },
    });
    fireEvent.click(button("Send cost"));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0]).toMatchObject({
      quotationId: QUOTATION_ID,
      expectedRevision: 3,
      finish: true,
      lines: [
        {
          text: "Mailer box",
          quantities: [
            { units: 8000, scale: 0 },
            { units: 12_000, scale: 0 },
          ],
          eachE4: [34_440, 34_440],
        },
      ],
    });
  });

  it("takes one note for the whole cost, and keeps it when somebody was first", async () => {
    const costing = (revision: number) =>
      quotation({
        status: "COSTING",
        waitsFor: "COST",
        actions: ["saveCost", "askContact"],
        offer: undefined,
        revision,
      });
    mocks.answers[GET] = costing(3);
    const save = vi.fn(async (_: unknown) => saved());
    registerTestMutation(salesWrites.saveCost, save);
    const view = show("one", "COST");
    const note = () => screen.getByLabelText("Note to go with the cost");
    expect(note()).toHaveValue("");
    fireEvent.change(note(), { target: { value: "Board is up\nAsk me " } });
    // It belongs to all items, and a new one does not take it away.
    fireEvent.click(button("Add"));
    expect(note()).toHaveValue("Board is up\nAsk me ");
    fireEvent.click(button("Remove this item"));

    mocks.answers[GET] = costing(4);
    view.rerender(page("one", "COST"));
    expect(note()).toHaveValue("Board is up\nAsk me ");
    fireEvent.click(button("Use mine"));
    fireEvent.click(button("Send cost"));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0]).toMatchObject({
      expectedRevision: 4,
      finish: true,
      note: "Board is up\nAsk me",
    });
  });

  it("shows the Cost maker their note after it was sent", () => {
    mocks.answers[GET] = quotation({
      actions: ["takeCostBack"],
      offer: undefined,
      costNote: { text: "Board is up", by: "Beam Dee", mine: true },
    });
    show("one", "COST");
    expect(screen.getByText("Board is up")).toBeVisible();
  });

  it("opens the price with the Cost maker's note, and asks from there", () => {
    const actions = ["savePrice", "askCostMaker"] as const;
    const note = { text: "Board is up", by: "Beam Dee", mine: false };
    mocks.answers[GET] = quotation({ actions: [...actions], costNote: note });
    show("one", "PRICE");
    const shown = screen.getByRole("note", {
      name: "Note to go with the cost",
    });
    expect(shown).toHaveTextContent("Beam: Board is up");
    expect(
      shown.compareDocumentPosition(
        screen.getByLabelText("Customer pays each"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // One button for it, not one more on the line.
    fireEvent.click(button("Ask Beam"));
    expect(screen.getByLabelText("Can we reach a lower cost?")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Ask Beam" })).toBeNull();
    cleanup();

    // Quiet without one, and for who wrote it: then the line has the button.
    for (const costNote of [undefined, { ...note, mine: true }]) {
      mocks.answers[GET] = quotation({ actions: [...actions], costNote });
      show("one", "PRICE");
      expect(screen.queryByRole("note")).toBeNull();
      expect(button("Ask Beam")).toBeVisible();
      cleanup();
    }
  });

  it("keeps the note above a price that is only read", () => {
    mocks.answers[GET] = quotation({
      status: "SENT",
      waitsFor: "CUSTOMER",
      actions: [],
      offer: { ...pricedOffer, sentAt: 1 },
      costNote: { text: "Board is up", by: "Beam Dee", mine: false },
    });
    show("one", "APPROVE");
    fireEvent.mouseDown(screen.getByRole("tab", { name: /Price/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Price/ }));
    expect(screen.getByRole("note")).toHaveTextContent("Board is up");
  });

  it("says why a number cannot be, and sends nothing with it", () => {
    mocks.answers[GET] = quotation({
      status: "COSTING",
      actions: ["saveCost"],
      offer: undefined,
    });
    show("one", "COST");
    fireEvent.change(screen.getByLabelText("Cost each, baht"), {
      target: { value: "3x" },
    });
    expect(screen.getByRole("alert")).toBeVisible();
    expect(button("Send cost")).toBeDisabled();
  });

  it("stops the Price setter under the limit, and finishes above it", async () => {
    mocks.answers[GET] = quotation();
    const save = vi.fn(async (_: unknown) => saved());
    registerTestMutation(salesWrites.savePrice, save);
    show("one", "PRICE");
    const pays = screen.getByLabelText("Customer pays each");
    fireEvent.change(pays, { target: { value: "3.60" } });
    expect(button("Ask Boss")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Give to Nok" })).toBeNull();
    fireEvent.change(pays, { target: { value: "4.40" } });
    expect(screen.queryByText(/needs a yes from/)).toBeNull();
    fireEvent.click(button("Give to Nok"));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0]).toMatchObject({
      expectedRevision: 3,
      ready: true,
      lines: [
        {
          lineId: LINE_ID,
          chosen: 1,
          quantities: [{ eachSatang: 460 }, { eachSatang: 440 }],
        },
      ],
    });
  });

  it("marks a finished paper as sent", async () => {
    mocks.answers[GET] = quotation({
      status: "READY",
      waitsFor: "CONTACT",
      actions: ["send"],
      costs: undefined,
      offer: { ...pricedOffer, readyAt: 1 },
    });
    Object.assign(mocks.answers["sales/lineSending:get"]!, {
      lastWay: "EMAIL",
    });
    const send = vi.fn(async (_: unknown) => saved());
    registerTestMutation(salesWrites.send, send);
    show("one", "CONTACT");
    expect(tabs()).toEqual(["Requestdone", "Paper", "Customer"]);
    fireEvent.click(button("I sent it by email"));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0]![0]).toMatchObject({ way: "EMAIL" });
  });

  it("takes the customer's yes in one tap", async () => {
    mocks.answers[GET] = quotation({
      status: "SENT",
      waitsFor: "CUSTOMER",
      actions: ["answer"],
      costs: undefined,
      offer: { ...pricedOffer, sentAt: 1, sentWays: ["LINE"] },
    });
    const answer = vi.fn(async (_: unknown) => saved());
    registerTestMutation(salesWrites.answer, answer);
    show("one", "CONTACT");
    fireEvent.click(button("They said yes"));
    await waitFor(() => expect(answer).toHaveBeenCalledOnce());
    expect(answer.mock.calls[0]![0]).toMatchObject({ kind: "YES" });
  });

  it("keeps what was typed when somebody else saved first", () => {
    mocks.answers[GET] = quotation();
    const view = show("one", "PRICE");
    fireEvent.change(screen.getByLabelText("Customer pays each"), {
      target: { value: "4.40" },
    });
    mocks.answers[GET] = quotation({ revision: 4, offer: undefined });
    view.rerender(page("one", "PRICE"));
    expect(screen.getByTestId("sales-conflict")).toBeVisible();
    expect(screen.getByLabelText("Customer pays each")).toHaveValue("4.40");
    expect(button("Give to Nok")).toBeDisabled();
    fireEvent.click(button("Use mine"));
    expect(screen.queryByTestId("sales-conflict")).toBeNull();
    expect(button("Give to Nok")).toBeEnabled();
  });

  it.each([
    ["LINE_NO_GROUP", /has no LINE group here yet/],
    ["LINE_SOMETHING_NEW", /This was not sent by LINE/],
    ["SOMETHING_NEW", "It was not saved. Try again."],
  ])("says %s in plain words and stays ready to send", async (code, words) => {
    mocks.answers[GET] = quotation({
      status: "READY",
      waitsFor: "CONTACT",
      request: { what: "Mailer box", cameBy: "LINE" },
      actions: ["send"],
      costs: undefined,
      offer: { ...pricedOffer, readyAt: 1 },
    });
    registerTestMutation(salesWrites.send, async () => ({
      ok: true,
      requestId: "r",
      value: { ok: false, code, field: "groupId" },
    }));
    registerTestMutation(salesActions.checkLineLimit, async () => ({
      ok: true,
      requestId: "r",
      value: { room: "NOT_KNOWN" },
    }));
    show("one", "CONTACT");
    fireEvent.click(button("Send on LINE"));
    fireEvent.click(await screen.findByRole("button", { name: "Send now" }));
    const sheet = screen.getByTestId("sales-line-sheet");
    expect(await within(sheet).findByText(words)).toBeVisible();
    expect(document.body).not.toHaveTextContent(code);
    expect(button("Send now")).toBeEnabled();
  });

  it("says that a low price waits for a yes, and lets it be taken back", async () => {
    const low = {
      status: "TO_APPROVE",
      waitsFor: "APPROVE",
      lowPrice: { reason: "First order", by: "Ann Dee", at: 1 },
    } as const;
    mocks.answers[GET] = quotation({ ...low, actions: ["takePriceBack"] });
    const back = vi.fn(async (_: unknown) => saved());
    registerTestMutation(salesWrites.takePriceBack, back);
    show("one", "PRICE");
    expect(screen.getByTestId("sales-band")).toHaveTextContent(
      "This low price waits for a yes from Boss.First order",
    );
    expect(screen.getByText("Waits for a yes")).toBeVisible();
    fireEvent.click(button("Change the price"));
    await waitFor(() => expect(back).toHaveBeenCalledOnce());
    cleanup();
    mocks.answers[GET] = quotation({ ...low, actions: ["answerLowPrice"] });
    show("one", "APPROVE");
    expect(
      screen.getByText("Ann asks for your yes to a low price:"),
    ).toBeVisible();
  });

  it("explains a low price whose earlier yes no longer counts", async () => {
    mocks.answers[GET] = quotation({
      lowPrice: {
        reason: "First order",
        by: "Ann Dee",
        at: 1,
        answer: { yes: true, by: "Boss Dee", at: 2 },
      },
    });
    registerTestMutation(salesWrites.savePrice, async () => ({
      ok: true,
      requestId: "r",
      value: { ok: false, code: "LOW_PRICE_NEEDS_YES" },
    }));
    show("one", "PRICE");
    fireEvent.change(screen.getByLabelText("Customer pays each"), {
      target: { value: "3.60" },
    });
    expect(screen.getByText(/Boss said yes to it before/)).toBeVisible();
    fireEvent.click(button("Give to Nok"));
    expect(
      await screen.findByLabelText("Why so low? Boss reads this"),
    ).toBeVisible();
  });

  it("stays as it is when an order was made from it", () => {
    mocks.answers[GET] = quotation({
      status: "ORDERED",
      waitsFor: "NOBODY",
      actions: [],
      offer: { ...pricedOffer, sentAt: 1, sentWays: ["LINE"] },
      answer: { kind: "YES", at: 2, versionNo: 1, by: "Nok", poNumber: "7781" },
    });
    mocks.answers["sales/reads:history"] = {
      events: [
        { versionNo: 1, by: "Nok", kind: "ORDERED", at: 4 },
        { versionNo: 1, by: "Nok", kind: "ORDER_DROPPED", at: 3 },
      ],
    };
    for (const steps of [["CONTACT"], ["PRICE"]] as const) {
      show("one", ...steps);
      expect(screen.getByText("Order made")).toBeVisible();
      const band = screen.getByTestId("sales-band");
      expect(band).toHaveTextContent(/An order was made from this quotation/);
      expect(band).toHaveTextContent(/53,928.00 baht, PO 7781/);
      expect(within(band).queryByRole("button")).toBeNull();
      expect(within(band).queryByRole("link")).toBeNull();
      expect(screen.getByRole("tab", { name: /Customer/ })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      expect(screen.getByText("Nok made an order from it")).toBeVisible();
      expect(
        screen.getByText("Nok dropped the order made from it"),
      ).toBeVisible();
      cleanup();
    }
    // The Cost maker is done, and is not told what became of it.
    mocks.answers[GET] = quotation({
      status: "ORDERED",
      waitsFor: "NOBODY",
      actions: [],
      offer: undefined,
    });
    show("one", "COST");
    expect(screen.getByText("Cost sent")).toBeVisible();
    expect(screen.queryByText(/order/i)).toBeNull();
  });

  it.each([
    ["Thai", th],
    ["English", en],
  ])("has %s words for everything that happens to it", (_, { Sales }) => {
    const known = Object.keys(Sales.history);
    expect(
      EVENT_KINDS.filter((kind) => kind !== "SENT" && !known.includes(kind)),
    ).toEqual([]);
  });

  it("shows a history with kinds it does not know", () => {
    const event = { versionNo: 1, by: "Nok" };
    mocks.answers[GET] = quotation({
      status: "SENT",
      actions: [],
      costs: undefined,
      offer: { ...pricedOffer, sentAt: 1, sentWays: ["LINE"] },
    });
    mocks.answers["sales/reads:history"] = {
      events: [
        { ...event, kind: "SOMETHING_NEW", at: 3 },
        { ...event, kind: "LINE_NOT_SENT", at: 2, text: "LINE_LIMIT_REACHED" },
        { ...event, kind: "SENDING_TAKEN_BACK", at: 1 },
        { ...event, kind: "ANSWERED_YES", byLink: true, by: undefined, at: 0 },
      ],
    };
    show("one", "CONTACT");
    expect(screen.getByText("Nok changed something")).toBeVisible();
    expect(screen.getByText("LINE did not deliver version 1")).toBeVisible();
    expect(
      screen.getByText(/messages for this month are used up/),
    ).toBeVisible();
    expect(screen.getByText("Nok took the LINE message back")).toBeVisible();
    expect(screen.getByText("The customer said yes by the link")).toBeVisible();
  });

  it("says so when the quotation is not theirs", () => {
    mocks.answers[GET] = null;
    show("one", "COST");
    expect(screen.getByText("This quotation is not here")).toBeVisible();
  });
});
