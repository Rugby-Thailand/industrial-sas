/** A price under the limit: who asks, who answers, and who never hears of it. */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { LINE_ID, pricedOffer, quotation } from "@tests/fixtures/quotation";
import {
  GET,
  oneQuotation,
  refusedWith,
  savedAs,
  screenAnswers,
  showQuotation,
} from "@tests/fixtures/sales-screen";

import { salesWrites } from "./salesApi";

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
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const approvers = (...names: string[]) => {
  mocks.answers["sales/reads:people"] = [
    { step: "APPROVE", names, more: false },
    { step: "CONTACT", names: ["Nok Dee"], more: false },
  ];
};

const waiting = {
  status: "TO_APPROVE",
  waitsFor: "APPROVE",
  lowPrice: { reason: "They order every month", by: "Ann Dee", at: 1 },
  request: { what: "Mailer box", hopedSatang: 330 },
  profit: {
    costSatang: 4_132_800,
    baseSatang: 4_080_000,
    profitSatang: -52_800,
    marginBps: -129,
    under: true,
    linesWithoutCost: 0,
    limitBps: 1200,
  },
} as const;

beforeEach(() => {
  mocks.answers = screenAnswers();
});

describe("the Price setter", () => {
  it("asks with a reason, and keeps it when nobody took it", async () => {
    mocks.answers[GET] = quotation();
    const save = vi.fn(async (_: unknown): Promise<unknown> =>
      savedAs("TO_APPROVE"),
    );
    save.mockResolvedValueOnce(
      refusedWith("VERSION_CONFLICT", { changedBy: "Fah Dee" }),
    );
    registerTestMutation(salesWrites.savePrice, save);
    showQuotation("PRICE");
    expect(screen.queryByLabelText(/Why so low/)).toBeNull();
    type("Customer pays each", "3.60");
    // Without a word the approver has nothing to go by.
    fireEvent.click(button("Ask for a yes"));
    expect(screen.getByText("Write why before you ask.")).toBeVisible();
    expect(screen.getByLabelText(/Why so low/)).toHaveFocus();
    expect(save).not.toHaveBeenCalled();

    type("Why so low? For Boss", " They order every month ");
    fireEvent.click(button("Ask for a yes"));
    expect(await screen.findByText("Fah Dee saved first.")).toBeVisible();
    expect(screen.getByLabelText(/Why so low/)).toHaveValue(
      " They order every month ",
    );
    fireEvent.click(button("Ask for a yes"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0]).toMatchObject({
      ready: true,
      reason: "They order every month",
      expectedRevision: 3,
    });
  });

  it("asks by name when there are a few, and another one when it is their own", () => {
    mocks.answers[GET] = quotation();
    approvers("Boss Dee", "Korn Dee");
    const view = showQuotation("PRICE");
    type("Customer pays each", "3.60");
    expect(screen.getByLabelText("Why so low? For Boss or Korn")).toBeVisible();
    expect(button("Ask for a yes")).toBeVisible();
    view.rerender(oneQuotation("PRICE", "APPROVE"));
    expect(
      screen.getByLabelText("Why so low? For another Price approver"),
    ).toBeVisible();
    expect(button("Ask for a yes")).toBeVisible();
  });

  it("finishes it alone as the only one who may say yes", async () => {
    mocks.answers[GET] = quotation();
    approvers("Ann Dee");
    const save = vi.fn(async (_: unknown) => savedAs("READY"));
    registerTestMutation(salesWrites.savePrice, save);
    showQuotation("PRICE", "APPROVE");
    type("Customer pays each", "3.60");
    expect(screen.queryByLabelText(/Why so low/)).toBeNull();
    fireEvent.click(button("Give to Nok"));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0]).not.toHaveProperty("reason");
  });

  it("asks when only another quantity on the paper is low, and says so", () => {
    const one = quotation();
    mocks.answers[GET] = quotation({
      offer: {
        ...one.offer!,
        lines: one.offer!.lines.map((line) => ({
          ...line,
          eachSatang: line.eachSatang.map((each, place) =>
            place === line.chosen ? each : 100,
          ),
        })),
      },
    });
    showQuotation("PRICE");
    expect(button("Ask for a yes")).toBeVisible();
    expect(
      screen.getByText("Another quantity on the paper is under the limit."),
    ).toBeVisible();
  });

  it("asks when the server knows a limit that this page does not", async () => {
    mocks.answers[GET] = quotation();
    const save = vi.fn(async (_: unknown): Promise<unknown> =>
      savedAs("TO_APPROVE"),
    );
    save.mockResolvedValueOnce(refusedWith("LOW_PRICE_NEEDS_YES"));
    registerTestMutation(salesWrites.savePrice, save);
    showQuotation("PRICE");
    fireEvent.click(button("Give to Nok"));
    type(
      await screen.findByLabelText(/Why so low/).then(() => /Why so low/),
      "Year end",
    );
    fireEvent.click(button("Ask for a yes"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0]).toMatchObject({ reason: "Year end" });
  });

  it("drops the refusal once the price is raised above the limit", async () => {
    mocks.answers[GET] = quotation();
    const save = vi.fn(async (_: unknown): Promise<unknown> =>
      savedAs("READY"),
    );
    save.mockResolvedValueOnce(refusedWith("LOW_PRICE_NEEDS_YES"));
    registerTestMutation(salesWrites.savePrice, save);
    showQuotation("PRICE");
    fireEvent.click(button("Give to Nok"));
    expect(await screen.findByLabelText(/Why so low/)).toBeVisible();
    expect(button("Ask for a yes")).toBeVisible();

    type("Customer pays each", "5.00");
    expect(button("Give to Nok")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Ask for a yes" })).toBeNull();
    expect(screen.queryByLabelText(/Why so low/)).toBeNull();
    expect(
      screen.queryByText("This price needs a yes. Write why first."),
    ).toBeNull();

    fireEvent.click(button("Give to Nok"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]![0]).not.toHaveProperty("reason");
  });

  it("asks when a line of the Cost maker makes room for another", async () => {
    const one = quotation();
    mocks.answers[GET] = quotation({
      lines: [
        ...one.lines,
        {
          lineId: "line-2" as never,
          kind: "TEXT",
          text: "Delivery",
          unit: "เที่ยว",
          addedBy: "PRICE",
          quantities: [{ units: 1, scale: 0 }],
        },
      ],
      offer: {
        ...pricedOffer,
        lines: [
          ...pricedOffer.lines,
          { lineId: "line-2" as never, chosen: 0, eachSatang: [90_000] },
        ],
      },
    });
    const save = vi.fn(async (_: unknown) => savedAs("TO_APPROVE"));
    registerTestMutation(salesWrites.savePrice, save);
    showQuotation("PRICE");
    expect(button("Give to Nok")).toBeVisible();
    fireEvent.click(button("Remove"));
    expect(
      screen.getByText("A line of the Cost maker was replaced."),
    ).toBeVisible();
    expect(screen.queryByLabelText(/Why so low/)).toBeNull();
    type("Why did you replace it? For Boss", "Another box");
    fireEvent.click(button("Ask for a yes"));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0]![0]).toMatchObject({ reason: "Another box" });
  });

  it("asks nothing when the Cost maker's line goes and none comes", () => {
    const one = quotation();
    mocks.answers[GET] = quotation({
      lines: [...one.lines, { ...one.lines[0]!, lineId: "line-2" as never }],
      offer: {
        ...pricedOffer,
        lines: [
          ...pricedOffer.lines,
          { ...pricedOffer.lines[0]!, lineId: "line-2" as never },
        ],
      },
      costs: [...one.costs!, { ...one.costs![0]!, lineId: "line-2" as never }],
    });
    showQuotation("PRICE");
    fireEvent.click(button("Remove"));
    expect(button("Give to Nok")).toBeVisible();
    expect(document.body).not.toHaveTextContent(/was replaced/);
  });

  it("counts the discount for paying early, and says so", () => {
    const terms = { ...pricedOffer.terms, earlyBps: 1_000, earlyDays: 10 };
    mocks.answers[GET] = quotation({ offer: { ...pricedOffer, terms } });
    showQuotation("PRICE");
    expect(button("Ask for a yes")).toBeVisible();
    expect(
      screen.getByText("Counted with the discount for paying early."),
    ).toBeVisible();
    // Low without it too: then it makes no difference.
    type("Customer pays each", "3.60");
    expect(screen.queryByText(/^Counted with/)).toBeNull();
  });

  it("goes by the limit that counts for them", () => {
    mocks.answers[GET] = quotation();
    mocks.answers["sales/settings:get"] = {
      lowPriceBps: 1200,
      mineBps: 2000,
      lowered: { by: "Ann Dee", mine: true, fromBps: 2000 },
      version: 2,
    };
    approvers("Ann Dee", "Boss Dee");
    showQuotation("PRICE", "APPROVE");
    // 18% is left, which is enough for everybody else.
    expect(
      screen.getByLabelText("Why so low? For another Price approver"),
    ).toBeVisible();
    expect(button("Ask for a yes")).toBeVisible();
    expect(document.body).toHaveTextContent(/under 20%, needs a yes/);
  });

  it("reads the words of a no first", () => {
    mocks.answers[GET] = quotation({
      lowPrice: {
        ...waiting.lowPrice,
        answer: { yes: false, words: "3.70 is fine", by: "Boss Dee", at: 2 },
      },
    });
    showQuotation("PRICE");
    expect(screen.getByTestId("sales-band")).toHaveTextContent(
      "Boss said no to this price:3.70 is fine",
    );
  });
});

describe("the Price approver", () => {
  it("sees what is left when only paying early takes it under", () => {
    // 13% kept, and 8.9% of it left for somebody who takes 4.5% off.
    mocks.answers[GET] = quotation({
      ...waiting,
      actions: ["answerLowPrice"],
      profit: {
        ...waiting.profit,
        costSatang: 4_350_000,
        baseSatang: 5_000_000,
        profitSatang: 650_000,
        marginBps: 1_300,
      },
      lines: [quotation().lines[0]!],
      costs: [{ lineId: LINE_ID, eachE4: [36_250, 36_250], extras: [] }],
      offer: {
        ...pricedOffer,
        lines: [{ lineId: LINE_ID, chosen: 1, eachSatang: [417, 417] }],
        terms: { ...pricedOffer.terms, earlyBps: 450, earlyDays: 7 },
      },
    });
    showQuotation("APPROVE");
    expect(screen.getByText("If they pay early")).toBeVisible();
    expect(screen.getByText("8.9%")).toBeVisible();
  });

  it("sees which other quantity is offered under the limit", () => {
    mocks.answers[GET] = quotation({
      ...waiting,
      actions: ["answerLowPrice"],
      profit: {
        ...waiting.profit,
        costSatang: 4_200_000,
        baseSatang: 5_004_000,
        profitSatang: 804_000,
        marginBps: 1_607,
      },
      lines: [quotation().lines[0]!],
      costs: [{ lineId: LINE_ID, eachE4: [36_000, 35_000], extras: [] }],
      offer: {
        ...pricedOffer,
        lines: [{ lineId: LINE_ID, chosen: 1, eachSatang: [300, 417] }],
      },
    });
    showQuotation("APPROVE");
    expect(
      screen.getByText("Another quantity on the paper is under the limit."),
    ).toBeVisible();
    expect(
      screen.getByText("also offered: 8,000 × 3.00, lowest 4.10"),
    ).toBeVisible();
  });

  it("sees what decides on one screen, and says yes in one tap", async () => {
    mocks.answers[GET] = quotation({
      ...waiting,
      actions: ["answerLowPrice"],
      costNote: { text: "Board is up", by: "Beam Dee", mine: false },
    });
    const answer = vi.fn(async (_: unknown) => savedAs("READY"));
    registerTestMutation(salesWrites.answerLowPrice, answer);
    showQuotation("APPROVE");
    expect(screen.getByRole("heading", { name: "Rayong" })).toBeVisible();
    expect(screen.getByTestId("sales-band")).toHaveTextContent(
      "Ann asks for your yes to a low price:They order every month",
    );
    expect(screen.getByRole("note")).toHaveTextContent("Beam: Board is up");
    for (const text of [
      "We lose, baht",
      "528",
      "−1.3%, limit 12%",
      "41,328",
      "3.30",
    ])
      expect(screen.getByText(text)).toBeVisible();
    expect(screen.getAllByText("53,928.00")[0]).toBeVisible();
    fireEvent.click(button("Say yes"));
    await waitFor(() => expect(answer).toHaveBeenCalledOnce());
    expect(answer.mock.calls[0]![0]).toMatchObject({
      yes: true,
      expectedRevision: 3,
    });
    expect(answer.mock.calls[0]![0]).not.toHaveProperty("words");
  });

  it("reads what else the yes is for", () => {
    const terms = { ...pricedOffer.terms, earlyBps: 1_000, earlyDays: 10 };
    const own = { ...quotation().lines[0]!, addedBy: "PRICE" } as const;
    mocks.answers[GET] = quotation({
      ...waiting,
      lines: [own],
      offer: { ...pricedOffer, terms },
      profit: {
        ...waiting.profit,
        baseSatang: 5_040_000,
        profitSatang: 907_200,
        marginBps: 1_800,
        costLineTaken: true,
      },
      actions: ["answerLowPrice"],
    });
    showQuotation("APPROVE");
    for (const text of [
      "A line of the Cost maker was replaced.",
      "Off if paid early",
      "10% within 10 days",
      "Counted with the discount for paying early.",
      "18%, limit 12%",
    ])
      expect(screen.getByText(text)).toBeVisible();
  });

  it("is asked about a price that is not low in other words", () => {
    mocks.answers[GET] = quotation({
      ...waiting,
      lines: [{ ...quotation().lines[0]!, addedBy: "PRICE" }],
      profit: { ...waiting.profit, under: false, costLineTaken: true },
      actions: ["answerLowPrice"],
    });
    showQuotation("APPROVE");
    expect(screen.getByTestId("sales-band")).toHaveTextContent(
      "Ann asks for your yes to this price:",
    );
  });

  it("writes 1 day in singular and omits days when earlyDays is 0", () => {
    mocks.answers[GET] = quotation({
      ...waiting,
      offer: {
        ...pricedOffer,
        terms: { ...pricedOffer.terms, earlyBps: 500, earlyDays: 1 },
      },
      actions: ["answerLowPrice"],
    });
    const view = showQuotation("APPROVE");
    expect(screen.getByText("5% within 1 day")).toBeVisible();
    mocks.answers[GET] = quotation({
      ...waiting,
      offer: {
        ...pricedOffer,
        terms: { ...pricedOffer.terms, earlyBps: 500, earlyDays: 0 },
      },
      actions: ["answerLowPrice"],
    });
    view.rerender(oneQuotation("APPROVE"));
    expect(screen.getByText("5%")).toBeVisible();
    expect(document.body).not.toHaveTextContent(/within 0 days/);
  });

  it("needs words for a no, and keeps them when somebody was first", async () => {
    mocks.answers[GET] = quotation({ ...waiting, actions: ["answerLowPrice"] });
    const answer = vi.fn(async (_: unknown) =>
      refusedWith("VERSION_CONFLICT", { changedBy: "Korn Dee" }),
    );
    registerTestMutation(salesWrites.answerLowPrice, answer);
    showQuotation("APPROVE");
    fireEvent.click(button("Say no"));
    expect(screen.getByText(/Write why not/)).toBeVisible();
    expect(screen.getByLabelText(/Your answer to Ann/)).toHaveFocus();
    expect(answer).not.toHaveBeenCalled();
    type(/Your answer to Ann/, "3.70 is fine");
    fireEvent.click(button("Say no"));
    expect(await screen.findByText("Korn Dee saved first.")).toBeVisible();
    expect(answer.mock.calls[0]![0]).toMatchObject({
      yes: false,
      words: "3.70 is fine",
    });
    expect(screen.getByLabelText(/Your answer to Ann/)).toHaveValue(
      "3.70 is fine",
    );
  });

  it("gets no yes for their own price, but can take it back", () => {
    mocks.answers[GET] = quotation({ ...waiting, actions: ["takePriceBack"] });
    approvers("Ann Dee", "Boss Dee");
    showQuotation("PRICE", "APPROVE");
    noButton("Say yes");
    noButton("Say no");
    expect(screen.getByTestId("sales-band")).toHaveTextContent(
      /waits for a yes from another Price approver/,
    );
    expect(button("Change the price")).toBeVisible();
  });
});

it("says nothing of a low price to Customer contact and the Cost maker", () => {
  // The server gives them PRICING, and none of the parts about profit.
  mocks.answers[GET] = quotation({
    status: "PRICING",
    waitsFor: "PRICE",
    actions: [],
    costs: undefined,
    offer: undefined,
  });
  const view = showQuotation("CONTACT");
  expect(document.body).not.toHaveTextContent(/low|under|limit|yes from/i);
  view.rerender(oneQuotation("COST"));
  expect(document.body).not.toHaveTextContent(/low|under|limit|yes from/i);
  expect(pricedOffer.money.totalSatang).toBe(5_392_800);
});
