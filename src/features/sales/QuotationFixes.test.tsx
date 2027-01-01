/** What a look at the running screens found: typed words, Back, and errors. */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { pricedOffer, quotation } from "@tests/fixtures/quotation";
import {
  GET,
  LINK,
  oneQuotation,
  screenAnswers,
  showQuotation,
} from "@tests/fixtures/sales-screen";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { trackAppHistory } from "@/lib/browser/appHistory";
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
const tab = (name: RegExp) =>
  fireEvent.click(screen.getByRole("tab", { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Whether leaving the page would ask first. */
const wouldAsk = () => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};
const guarded = (page: React.ReactElement) =>
  renderWithIntl(<NavigationGuardProvider>{page}</NavigationGuardProvider>, {
    locale: "en",
    preserveProviders: true,
  });

const sent = (over: Parameters<typeof quotation>[0] = {}) =>
  quotation({
    status: "SENT",
    waitsFor: "CUSTOMER",
    actions: ["answer"],
    versions: [{ versionNo: 1, sentAt: 1 }],
    costs: undefined,
    offer: {
      ...pricedOffer,
      readyAt: 1,
      sentAt: 1,
      sentWays: ["PRINT"],
      terms: { ...pricedOffer.terms, validUntil: "2999-01-31" },
    },
    ...over,
  });
const costing = (over: Parameters<typeof quotation>[0] = {}) =>
  quotation({
    status: "COSTING",
    waitsFor: "COST",
    actions: ["saveCost", "askContact"],
    offer: undefined,
    ...over,
  });

beforeEach(() => {
  mocks.answers = screenAnswers();
});
afterEach(cleanup);

describe("typed words are held", () => {
  it("keeps the Cost maker's question through another tab, and asks before leaving", () => {
    mocks.answers[GET] = costing();
    guarded(oneQuotation("COST"));
    fireEvent.click(button("Ask Nok"));
    expect(wouldAsk()).toBe(false);
    type("What do you need to know?", "Is the height 60?");
    expect(wouldAsk()).toBe(true);
    tab(/Request/);
    tab(/Cost/);
    expect(screen.getByLabelText("What do you need to know?")).toHaveValue(
      "Is the height 60?",
    );
    fireEvent.click(button("Cancel"));
    expect(wouldAsk()).toBe(false);
    expect(button("Ask Nok")).toHaveFocus();
  });

  it("keeps the Price setter's question about the cost", () => {
    mocks.answers[GET] = quotation({
      actions: ["savePrice", "askCostMaker"],
    });
    guarded(oneQuotation("PRICE"));
    fireEvent.click(button("Ask Beam"));
    type("Can we reach a lower cost?", "Thinner board?");
    expect(wouldAsk()).toBe(true);
    tab(/Request/);
    tab(/Price/);
    expect(screen.getByLabelText("Can we reach a lower cost?")).toHaveValue(
      "Thinner board?",
    );
    fireEvent.click(button("Cancel"));
    expect(button("Ask Beam")).toHaveFocus();
  });

  it("keeps who said it, the PO, the message and the wishes", () => {
    mocks.answers[GET] = sent();
    guarded(oneQuotation("CONTACT"));
    expect(wouldAsk()).toBe(false);
    type("Who said it", "Khun Anan");
    type("Their PO number", "PO-7");
    fireEvent.click(button("They want a change"));
    type("What they said", "Sooner");
    type("Quantity", "9,000");
    expect(wouldAsk()).toBe(true);
    tab(/Request/);
    tab(/Customer/);
    expect(screen.getByLabelText("Who said it")).toHaveValue("Khun Anan");
    expect(screen.getByLabelText("Their PO number")).toHaveValue("PO-7");
    expect(screen.getByLabelText("What they said")).toHaveValue("Sooner");
    expect(screen.getByLabelText("Quantity")).toHaveValue("9,000");
  });
});

describe("Back from an older version", () => {
  let stopHistory: () => void;
  beforeEach(() => {
    window.history.replaceState(
      { appNavigationIndex: 0, __NA: true },
      "",
      "/en/sales/quotations/quotation-1?from=list#top",
    );
    stopHistory = trackAppHistory();
  });
  afterEach(async () => {
    cleanup();
    stopHistory();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 35));
    });
  const two = () =>
    sent({
      versionNo: 2,
      versions: [
        { versionNo: 2, sentAt: 2 },
        { versionNo: 1, sentAt: 1 },
      ],
    });
  const lookAtTheFirst = async () => {
    mocks.answers[GET] = two();
    guarded(oneQuotation("CONTACT"));
    fireEvent.keyDown(button("Versions"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Version 1" }));
    // The mock answers both reads with the same, so the page is told the older.
    mocks.answers[GET] = two();
    await settle();
  };

  it("is one step, which the browser's Back leaves", async () => {
    await lookAtTheFirst();
    await waitFor(() => expect(window.location.search).toContain("version=1"));
    await act(async () => {
      window.history.back();
      await new Promise((resolve) => setTimeout(resolve, 35));
    });
    expect(window.location.search + window.location.hash).toBe(
      "?from=list#top",
    );
  });
});

describe("the customer tab", () => {
  it("says that an ended price ended, and does not push for a yes", () => {
    mocks.answers[GET] = sent({
      offer: {
        ...pricedOffer,
        readyAt: 1,
        sentAt: 1,
        sentWays: ["PRINT"],
        terms: { ...pricedOffer.terms, validUntil: "2000-01-31" },
      },
    });
    showQuotation("CONTACT");
    expect(screen.getByText(/This price ended on/)).toHaveClass("text-warning");
    expect(screen.queryByText(/holds until/)).toBeNull();
    const yes = button("They said yes");
    expect(yes).toBeEnabled();
    expect(yes).toHaveAttribute("data-variant", "outline");
  });
});

describe("the QR code", () => {
  it("gives focus back to its button when it is closed", async () => {
    mocks.answers[GET] = sent({ actions: ["answer", "send"] });
    mocks.answers[LINK] = {
      linkNo: 1,
      open: true,
      mayChange: true,
      madeAt: 1,
    };
    registerTestMutation(salesActions.makeLink, async () => ({
      ok: true,
      requestId: "r",
      value: { ok: true, linkNo: 1, replayed: false, linkCode: "c".repeat(43) },
    }));
    showQuotation("CONTACT");
    const show = button("Show QR code");
    show.focus();
    fireEvent.click(show);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(show).toHaveFocus());
  });
});

describe("what cannot be", () => {
  it("says it under its own row, with the most that is allowed", () => {
    mocks.answers[GET] = costing();
    showQuotation("COST");
    fireEvent.click(button("Add any other cost"));
    type("Amount, baht", "2,000,000");
    const words = screen.getByRole("alert");
    expect(words).toHaveTextContent(
      "That is too much. The most is 1,000,000.00.",
    );
    expect(
      screen.getByLabelText("Amount, baht").parentElement,
    ).toContainElement(words);
  });

  it("stops complaining about a missing cost once it is typed", async () => {
    mocks.answers[GET] = costing({ costs: [] });
    const save = vi.fn();
    registerTestMutation(salesWrites.saveCost, save);
    showQuotation("COST");
    fireEvent.click(button("Send cost"));
    expect(screen.getByText("Type a cost first.")).toBeVisible();
    type("Cost each, baht", "3.40");
    await waitFor(() =>
      expect(screen.queryByText("Type a cost first.")).toBeNull(),
    );
    expect(save).not.toHaveBeenCalled();
  });
});

describe("the paper without a company profile", () => {
  const ready = (company: boolean) => {
    const { company: ours, ...paper } = pricedOffer.paper;
    return quotation({
      status: "READY",
      waitsFor: "CONTACT",
      actions: ["send"],
      costs: undefined,
      offer: {
        ...pricedOffer,
        readyAt: 1,
        paper: { ...paper, company: company ? ours : null },
      },
    });
  };

  it("says what is missing and who adds it, and still sends", () => {
    mocks.answers[GET] = ready(false);
    showQuotation("CONTACT");
    expect(screen.getByText(/name and address are missing/)).toBeVisible();
    expect(button("Print and hand over")).toBeEnabled();
    cleanup();
    mocks.answers[GET] = ready(true);
    showQuotation("CONTACT");
    expect(screen.queryByText(/name and address are missing/)).toBeNull();
  });
});

describe("earlier quotations on the request", () => {
  it("shows the day as a date even when the earlier quotation was updated today", () => {
    mocks.answers[GET] = quotation({
      status: "REQUEST",
      waitsFor: "CONTACT",
      actions: ["saveRequest", "askForCost", "useEarlierCost"],
      costs: undefined,
      offer: undefined,
    });
    mocks.answers["sales/reads:earlier"] = [
      {
        quotationId: "quotation-old",
        number: "QT-0000",
        what: "Mailer box",
        updatedAt: Date.now(),
        lines: [
          {
            text: "Mailer box",
            quantities: [{ units: 5000, scale: 0 }],
          },
        ],
      },
    ];
    showQuotation("CONTACT");
    const fact = screen.getByText(/QT-0000/);
    expect(fact.textContent).not.toMatch(/\b\d{2}:\d{2}\b|Yesterday/);
    expect(fact.textContent).toMatch(
      /QT-0000, \d{1,2} [A-Z][a-z]{2} \d{4}, 5,000/,
    );
  });
});
