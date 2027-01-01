/**
 * The credit limit, a low price, the deposit, and changing or closing a running
 * order: what each person meets, and what their buttons send.
 */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { useSyncExternalStore, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import {
  approverOrder,
  changedRunningOrder,
  changeVersionOrder,
  contactOrder,
  depositOrder,
  followDelivery,
  followLine,
  ORDER_ID,
  plannerOrder,
  priceOrder,
  readyOrder,
  runningFollow,
  changeableOrder,
  sentOrder,
  type Order,
} from "@tests/fixtures/order";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { trackAppHistory } from "@/lib/browser/appHistory";
import { api } from "../../../../convex/_generated/api";
import {
  ORDER_STEP_PERMISSION,
  type OrderStep,
} from "../../../../convex/model/sales/orders";
import { CustomerCreditLimit } from "../CreditLimit";
import { orderWrites } from "./orderApi";
import { OrderScreen } from "./OrderScreen";
import { orderTag } from "./orderStatus";

const mocks = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  asked: new Set<string>(),
  /** The server's data is live: `push` shows what changed. */
  pushed: 0,
  watchers: new Set<() => void>(),
}));
const push = () => {
  mocks.pushed++;
  mocks.watchers.forEach((watch) => watch());
};
vi.mock("@/lib/convex/react", async () => ({
  useAction: (await import("@tests/fixtures/convex-mutation")).getTestMutation,
  useQuery_experimental: ({
    query,
    args,
  }: {
    query: Parameters<typeof getFunctionName>[0];
    args:
      "skip" | { readonly versionNo?: number; readonly makeMissing?: boolean };
  }) => {
    useSyncExternalStore(
      (watch) => {
        mocks.watchers.add(watch);
        return () => mocks.watchers.delete(watch);
      },
      () => mocks.pushed,
    );
    if (args === "skip") return { status: "pending" };
    const name = getFunctionName(query);
    mocks.asked.add(name);
    // A version of an order is answered apart from the order.
    const key = args.makeMissing
      ? `${name}#missing`
      : args.versionNo === undefined
        ? name
        : `${name}#${args.versionNo}`;
    return key in mocks.answers
      ? { status: "success", data: { ok: true, value: mocks.answers[key] } }
      : { status: "pending" };
  },
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/sales/orders",
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

const GET = "sales/ordersReads:get";
const WORK = "sales/ordersChange:work";
const REST = "sales/ordersClose:rest";
const AFTER = "sales/ordersClose:moneyAfter";
const LIMIT = "sales/creditLimits:get";

const wrap = (page: React.ReactNode, steps: readonly OrderStep[]) => (
  <EffectiveGrantsProvider
    value={{
      ready: true,
      grantedCodes: steps.map((step) => ORDER_STEP_PERMISSION[step]),
    }}
  >
    {page}
  </EffectiveGrantsProvider>
);
const render = (page: React.ReactElement, ...steps: OrderStep[]) =>
  renderWithIntl(wrap(page, steps), {
    locale: "en",
    preserveProviders: true,
  });
function show(order: Order, ...steps: OrderStep[]) {
  mocks.answers[GET] = order;
  return render(<OrderScreen orderId={ORDER_ID} />, ...steps);
}
/** A running order with a change of it, opened by `steps`. */
function showChange(
  change: Partial<Order> = {},
  running: Partial<Order> = {},
  ...steps: OrderStep[]
) {
  mocks.answers[`${GET}#2`] = { ...changeVersionOrder, ...change };
  return show(
    { ...changedRunningOrder, ...running },
    ...(steps.length ? steps : ["CONTACT" as const]),
  );
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) =>
  expect(screen.queryByRole("button", { name })).toBeNull();
const press = (name: string | RegExp) => fireEvent.click(button(name));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const dialog = () => within(screen.getByRole("dialog"));

const saved = (over: object = {}) => ({
  ok: true,
  requestId: "r",
  value: {
    ok: true,
    replayed: false,
    orderId: ORDER_ID,
    revision: 3,
    answers: 5,
    status: "CHECK",
    versionNo: 1,
    ...over,
  },
});
const refused = (code: string, over: object = {}) => ({
  ok: true,
  requestId: "r",
  value: { ok: false, code, ...over },
});
/** Registers one write and gives back what it was called with. */
function writes(
  name: keyof typeof orderWrites,
  answer: () => unknown = () => saved(),
) {
  const write = vi.fn(async (_: unknown) => answer());
  registerTestMutation(orderWrites[name], write);
  return write;
}
const only = async (write: ReturnType<typeof writes>) => {
  await waitFor(() => expect(write).toHaveBeenCalledOnce());
  return write.mock.calls[0]![0] as Record<string, unknown>;
};

beforeEach(() => {
  window.history.replaceState(null, "", "/en/sales/orders/order-1");
  mocks.asked.clear();
  mocks.answers = {
    "sales/ordersReads:people": [
      { step: "CONTACT", names: ["Nok Dee"], more: false },
      { step: "PRICE", names: ["Fah Dee"], more: false },
      { step: "PLAN", names: ["Krit Dee"], more: false },
      { step: "APPROVE", names: ["Korn Dee"], more: false },
    ],
    "sales/ordersReads:history": { events: [] },
    "sales/ordersReads:products": { products: [], more: false },
    "sales/ordersReads:known": [],
    "sales/reads:logo": null,
    [AFTER]: null,
  };
});
afterEach(cleanup);

/* ---------- the credit limit ---------- */

const limit = {
  limitSatang: 20_000_000,
  version: 2,
  owedSatang: 4_500_000,
  orders: 2,
  more: false,
  changes: [{ limitSatang: 20_000_000, by: "Korn Dee", at: 1 }],
};

describe("the credit limit of a customer", () => {
  const setLimit = (answer: unknown) => {
    const write = vi.fn(async (_: unknown) => answer);
    registerTestMutation(api.sales.creditLimits.set, write);
    return write;
  };
  const written = {
    ok: true,
    requestId: "r",
    value: { written: true, version: 3 },
  };

  it("opens from the question of an order, with what counts now and who set it", async () => {
    mocks.answers[LIMIT] = limit;
    const set = setLimit(written);
    show(approverOrder, "APPROVE");
    press("Credit limit");
    expect(
      dialog().getByText("They owe 45,000.00 baht on 2 orders now."),
    ).toBeVisible();
    expect(dialog().getByText(/200,000.00 baht, Korn Dee/)).toBeVisible();
    expect(dialog().getByRole("button", { name: "Save" })).toBeDisabled();
    type("Limit, baht", "250000");
    fireEvent.click(dialog().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(set).toHaveBeenCalledOnce());
    expect(set.mock.calls[0]![0]).toMatchObject({
      limitSatang: 25_000_000,
      expectedVersion: 2,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("is taken away by an empty field, and keeps what was typed when somebody saved first", async () => {
    mocks.answers[LIMIT] = limit;
    const set = setLimit({
      ok: true,
      requestId: "r",
      value: { written: false, error: { code: "VERSION_CONFLICT" } },
    });
    show(approverOrder, "APPROVE");
    press("Credit limit");
    type("Limit, baht", "");
    fireEvent.click(dialog().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(set).toHaveBeenCalledOnce());
    expect(set.mock.calls[0]![0]).toMatchObject({ limitSatang: null });
    expect(
      await dialog().findByText(/Somebody else changed it just now/),
    ).toBeVisible();
    expect(screen.getByLabelText("Limit, baht")).toHaveValue("");
  });

  it("stands on the customer's page for the Price approver", () => {
    mocks.answers[LIMIT] = { ...limit, limitSatang: null, changes: [] };
    render(<CustomerCreditLimit customerId="customer-1" />, "APPROVE");
    const card = within(screen.getByTestId("customer-credit-limit"));
    expect(card.getByText("No limit")).toBeVisible();
    expect(card.getByRole("button", { name: "Set a limit" })).toBeEnabled();
  });

  it.each([["CONTACT"], ["PRICE"], ["PLAN"]] as const)(
    "leaves no trace there for %s",
    (step) => {
      mocks.answers[LIMIT] = limit;
      const { container } = render(
        <CustomerCreditLimit customerId="customer-1" />,
        step,
      );
      expect(container).toBeEmptyDOMElement();
      expect(mocks.asked).not.toContain(LIMIT);
    },
  );
});

describe("the question about the credit limit", () => {
  const credit = () => within(screen.getByTestId("order-question-CREDIT"));

  it("lets the Price approver ask another deposit than the one filled in", async () => {
    const answer = writes("answer");
    show(approverOrder, "APPROVE");
    const percent = credit().getByLabelText("Deposit, %");
    expect(percent).toHaveValue("30");
    fireEvent.change(percent, { target: { value: "0" } });
    expect(credit().getByRole("alert")).toHaveTextContent("to 100%");
    fireEvent.change(percent, { target: { value: "50" } });
    fireEvent.click(
      credit().getByRole("button", { name: "Ask for 50% first" }),
    );
    expect(await only(answer)).toMatchObject({
      choice: "DEPOSIT",
      depositBps: 5000,
    });
  });

  it("gives Customer contact the one percent, and no limit to set", async () => {
    const answer = writes("answer");
    show(
      {
        ...contactOrder,
        offer: {
          ...contactOrder.offer!,
          terms: { ...contactOrder.offer!.terms, depositBps: 4000 },
          agreedDepositBps: 4000,
        },
        open: [{ step: "APPROVE", count: 1 }],
        questions: [{ ...approverOrder.questions[1]!, choices: ["DEPOSIT"] }],
      },
      "CONTACT",
    );
    expect(credit().queryByRole("textbox")).toBeNull();
    noButton("Credit limit");
    noButton("Allow it");
    press("Ask for 40% first");
    const sent = await only(answer);
    expect(sent).toMatchObject({ choice: "DEPOSIT" });
    expect(sent).not.toHaveProperty("depositBps");
  });

  it("takes no smaller deposit than the agreed one when it is answered again", async () => {
    const credit = approverOrder.questions[1]!;
    show(
      {
        ...approverOrder,
        offer: {
          ...approverOrder.offer!,
          // What the answer asks for, and what was agreed before it.
          terms: { ...approverOrder.offer!.terms, depositBps: 5000 },
          agreedDepositBps: 4000,
        },
        open: [],
        questions: [
          {
            ...credit,
            state: "ANSWERED",
            mayReopen: true,
            answer: { choice: "DEPOSIT", depositBps: 5000, by: "Korn", at: 1 },
          },
        ],
      },
      "APPROVE",
    );
    fireEvent.click(
      within(screen.getByRole("region", { name: "Answered" })).getByRole(
        "button",
        { name: "Change" },
      ),
    );
    const percent = screen.getByLabelText("Deposit, %");
    expect(percent).toHaveValue("50");
    fireEvent.change(percent, { target: { value: "30" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Type 40% to 100%.");
  });
});

describe("the question about a low price", () => {
  it("says what is low in numbers", () => {
    show(
      {
        ...approverOrder,
        profit: { ...approverOrder.profit!, marginBps: 800, under: true },
        costs: [{ line: 1, eachE4: 39_000, extras: [] }],
      },
      "APPROVE",
    );
    const low = within(screen.getByTestId("order-question-LOW_PRICE"));
    expect(low.getByText(/whole order is 8%/)).toBeVisible();
    const item = low.getByTestId("order-low-item");
    expect(item).toHaveTextContent("Mailer box");
    expect(item).toHaveTextContent("4.20 each, costs 3.90 baht");
    expect(item).toHaveTextContent("7.1% profit");
    expect(low.getByRole("button", { name: "Say yes" })).toBeEnabled();
    expect(low.queryByText(/paying early/)).toBeNull();
  });

  it("says why when the profit reads as enough", () => {
    show(
      {
        ...approverOrder,
        offer: {
          ...approverOrder.offer!,
          terms: { ...approverOrder.offer!.terms, earlyBps: 500 },
        },
        profit: { ...approverOrder.profit!, marginBps: 1300, under: true },
        costs: [{ line: 1, eachE4: 36_000, extras: [] }],
      },
      "APPROVE",
    );
    const low = within(screen.getByTestId("order-question-LOW_PRICE"));
    expect(low.getByText(/whole order is 13%/)).toBeVisible();
    expect(
      low.getByText("Counted with the discount for paying early."),
    ).toBeVisible();
    expect(low.getByTestId("order-low-item")).toHaveTextContent("14.3% profit");
  });
});

/* ---------- another price ---------- */

describe("another price from the Price setter", () => {
  it("may be nothing, for a free sample", async () => {
    const write = writes("answer");
    show(priceOrder, "PRICE");
    press("Another price");
    type("Price each, baht", "0");
    press("Use this price");
    expect(await only(write)).toMatchObject({
      choice: "OTHER",
      eachSatang: 0,
    });
  });
});

describe("confirming an order that takes a deposit", () => {
  const confirmWith = (depositSatang: number, over: Partial<Order> = {}) => {
    const offer = approverOrder.offer!;
    show(
      {
        ...readyOrder,
        offer: { ...offer, money: { ...offer.money, depositSatang } },
        ...over,
      },
      "CONTACT",
    );
    fireEvent.click(screen.getByRole("tab", { name: /Confirm/ }));
  };

  it("says the jobs are made on the yes when there is none", () => {
    confirmWith(0);
    expect(
      screen.getByText("The jobs are made when they agree to this."),
    ).toBeVisible();
  });

  it("says on a change that the jobs change, with the money in", () => {
    showChange();
    fireEvent.click(screen.getByRole("tab", { name: /Confirm/ }));
    expect(screen.getByText(/jobs change when/)).toBeVisible();
    expect(screen.queryByText(/jobs are made/)).toBeNull();
  });

  it("says on a change that does not wait for one that confirming does", () => {
    showChange();
    fireEvent.click(screen.getByRole("tab", { name: /Confirm/ }));
    expect(screen.getByText(/jobs change when you confirm/)).toBeVisible();
  });

  it("says they wait for the money too when there is one", () => {
    confirmWith(500_000, { depositFirst: true });
    expect(
      screen.getByText(/agree to this and the deposit arrives/),
    ).toBeVisible();
  });
});

/* ---------- the deposit ---------- */

const came = {
  depositId: "deposit-1" as NonNullable<
    Order["deposit"]
  >["came"][number]["depositId"],
  amountSatang: 1_000_000,
  on: "2027-01-01",
  way: "CASH" as const,
  note: "slip 14",
  by: "Nok Dee",
  at: 5,
};
const withDeposit = (
  over: Partial<NonNullable<Order["deposit"]>>,
): NonNullable<Order["deposit"]> => ({ ...depositOrder.deposit!, ...over });
const panel = () => within(screen.getByTestId("order-deposit"));

describe("the deposit", () => {
  it("is written down with what is left filled in, and says the jobs were made", async () => {
    const write = writes("came", () => saved({ status: "RUNNING" }));
    show(
      {
        ...depositOrder,
        deposit: withDeposit({ cameSatang: 1_000_000, came: [came] }),
      },
      "CONTACT",
    );
    expect(panel().getByText("10,000.00 of 16,178.40 baht came")).toBeVisible();
    expect(panel().getByText(/Cash/)).toBeVisible();
    expect(panel().getByText(/slip 14/)).toBeVisible();
    press("Money came");
    expect(screen.getByLabelText("Amount, baht")).toHaveValue("6,178.40");
    fireEvent.click(dialog().getByRole("button", { name: "Write it down" }));
    expect(await only(write)).toMatchObject({
      amountSatang: 617_840,
      way: "TRANSFER",
      expectedRevision: depositOrder.revision,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("order-band")).toHaveTextContent(
      "The deposit came.",
    );
  });

  it("takes no more than the order is, and keeps what was typed when it is refused", async () => {
    const write = writes("came", () =>
      refused("FIELD_INVALID", { field: "amountSatang" }),
    );
    show(depositOrder, "CONTACT");
    press("Money came");
    type("Amount, baht", "60000");
    expect(dialog().getByRole("alert")).toHaveTextContent(
      "At most 53,928.00 baht.",
    );
    expect(
      dialog().getByRole("button", { name: "Write it down" }),
    ).toBeDisabled();
    type("Amount, baht", "500");
    type("Note", "half");
    fireEvent.click(dialog().getByRole("button", { name: "Write it down" }));
    await only(write);
    expect(await dialog().findByRole("alert")).toBeVisible();
    expect(screen.getByLabelText("Amount, baht")).toHaveValue("500");
    expect(screen.getByLabelText("Note")).toHaveValue("half");
  });

  it("says which days money can have come on", async () => {
    writes("came", () => refused("FIELD_INVALID", { field: "on" }));
    show(depositOrder, "CONTACT");
    press("Money came");
    type("Day", "2020-01-01");
    fireEvent.click(dialog().getByRole("button", { name: "Write it down" }));
    expect(
      await dialog().findByText(
        "Choose today or an earlier day, within the last year.",
      ),
    ).toBeVisible();
  });

  it("shows both numbers when more came than is due now", () => {
    const { dueSatang } = depositOrder.deposit!;
    show(
      {
        ...depositOrder,
        deposit: withDeposit({
          cameSatang: dueSatang + 100_000,
          complete: true,
          came: [came],
        }),
      },
      "CONTACT",
    );
    expect(panel().getByText(/came\. The deposit is now/)).toBeVisible();
    expect(panel().queryByText(/^All /)).toBeNull();
  });

  it("takes a wrong one back after asking", async () => {
    const write = writes("takeBackDeposit");
    show(
      {
        ...depositOrder,
        deposit: withDeposit({ cameSatang: 1_000_000, came: [came] }),
      },
      "CONTACT",
    );
    fireEvent.click(panel().getByRole("button", { name: "Take back" }));
    fireEvent.click(dialog().getByRole("button", { name: "Take back" }));
    expect(await only(write)).toMatchObject({ depositId: "deposit-1" });
  });

  it("sends the opening revision when a colleague wrote a deposit meanwhile", async () => {
    let calls = 0;
    const write = writes("came", () => {
      calls += 1;
      return calls === 1
        ? refused("VERSION_CONFLICT", { changedBy: "Mai Dee" })
        : saved({ status: "RUNNING" });
    });
    show(depositOrder, "CONTACT");
    press("Money came");
    type("Amount, baht", "10000");
    mocks.answers[GET] = {
      ...depositOrder,
      revision: depositOrder.revision + 1,
      deposit: withDeposit({ cameSatang: 1_000_000, came: [came] }),
    };
    act(push);
    fireEvent.click(dialog().getByRole("button", { name: "Write it down" }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(write.mock.calls[0]![0]).toMatchObject({
      amountSatang: 1_000_000,
      expectedRevision: depositOrder.revision,
    });
    expect(await dialog().findByText("Mai Dee saved first.")).toBeVisible();
    expect(
      dialog().getByText("10,000.00 of 16,178.40 baht came"),
    ).toBeVisible();
    // They saw what came and still write another payment on purpose.
    type("Amount, baht", "6178.40");
    fireEvent.click(dialog().getByRole("button", { name: "Write it down" }));
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(write.mock.calls[1]![0]).toMatchObject({
      amountSatang: 617_840,
      expectedRevision: depositOrder.revision + 1,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks the Price approver to start with less", async () => {
    const write = writes("askLess");
    show(
      {
        ...depositOrder,
        actions: ["deposit", "askLess"],
        deposit: withDeposit({ needsYes: true }),
      },
      "CONTACT",
    );
    expect(panel().getByText(/Korn has to say yes/)).toBeVisible();
    press("May we start with less?");
    type(/Why start with less/, "They pay on Friday");
    press("Ask Korn");
    expect(await only(write)).toMatchObject({ reason: "They pay on Friday" });
  });

  it("is answered by the Price approver, with words for a no", async () => {
    const write = writes("answerLess");
    show(
      {
        ...depositOrder,
        actions: ["answerLess"],
        offer: approverOrder.offer!,
        deposit: withDeposit({
          needsYes: true,
          cameSatang: 1_000_000,
          came: [came],
          ask: { reason: "Friday", by: "Nok Dee", at: 6 },
        }),
      },
      "APPROVE",
    );
    expect(
      panel().getByText(
        "Nok Dee asks: may it start with 10,000.00 of 16,178.40 baht?",
      ),
    ).toBeVisible();
    noButton("Take back");
    press("Say no");
    type(/Why not/, "All of it first");
    press("Say no");
    expect(await only(write)).toMatchObject({
      yes: false,
      words: "All of it first",
    });
  });

  it("starts the work from the bar once all of it came", async () => {
    const write = writes("startAnyway", () => saved({ status: "RUNNING" }));
    show(
      {
        ...depositOrder,
        actions: ["startAnyway", "deposit", "refuse"],
        deposit: withDeposit({ cameSatang: 1_617_840, complete: true }),
      },
      "CONTACT",
    );
    expect(screen.getByTestId("order-band")).toHaveTextContent(
      "a job could not be made",
    );
    noButton("Money came");
    noButton("Start before the deposit arrives");
    press("Start the work");
    expect(await only(write)).toMatchObject({
      expectedRevision: depositOrder.revision,
    });
  });

  it("is nothing to the Planner", () => {
    const { container } = show(
      { ...plannerOrder, status: "DEPOSIT", open: [], questions: [] },
      "PLAN",
    );
    expect(screen.queryByTestId("order-deposit")).toBeNull();
    noButton("Money came");
    expect(container.textContent).not.toMatch(/baht|\d\.\d\d/);
  });
});

/* ---------- a change of a running order ---------- */

const plan = {
  jobs: [
    {
      kind: "CHANGE",
      line: 1,
      jobId: "job-1",
      number: "FO-1193",
      now: { pieces: 8000, deliveryOn: "2027-01-13" },
      will: { pieces: 6000, deliveryOn: "2027-01-15" },
      byHand: {
        told: { pieces: 7000, deliveryOn: "2027-01-13" },
        cancelled: false,
        rev: 4,
      },
    },
    {
      kind: "ADD",
      line: 1,
      number: "FO-1201",
      will: { pieces: 4000, deliveryOn: null },
    },
  ],
  stock: [
    {
      line: 1,
      delivery: 2,
      shipmentId: "shipment-1",
      number: "DN-22",
      now: { pieces: 500, on: "2027-01-13" },
      byHand: {
        told: { pieces: 600, on: "2027-01-13" },
        cancelled: false,
        rev: 9,
      },
    },
  ],
};

/** Their order came by email, so that is the way it goes back. */
const CONFIRM = "Confirm, I send the email";

describe("changing a running order", () => {
  it("starts with the order as it is, and waits for something to be another way", async () => {
    const start = writes("startChange", () =>
      saved({ status: "RUNNING", changing: "CHECK", versionNo: 1 }),
    );
    show(changeableOrder, "CONTACT");
    press("Change the order");
    expect(
      await screen.findByText(
        "The order runs as agreed until this change is agreed.",
      ),
    ).toBeVisible();
    expect(button("Check the change")).toBeDisabled();
    fireEvent.change(screen.getByDisplayValue("12,000"), {
      target: { value: "10,000" },
    });
    press("Check the change");
    const sent = await only(start);
    expect(sent).toMatchObject({
      expectedRevision: changeableOrder.revision,
      lines: [expect.objectContaining({ no: 1 })],
    });
  });

  it("shows the newest order after Use theirs without dropping typed work on conflict", async () => {
    const start = writes("startChange", () =>
      saved({ status: "RUNNING", changing: "CHECK", versionNo: 1 }),
    );
    show(changeableOrder, "CONTACT");
    press("Change the order");
    await screen.findByRole("button", { name: "Check the change" });
    type("Their PO number", "PO-MINE");
    mocks.answers[GET] = {
      ...changeableOrder,
      revision: changeableOrder.revision + 1,
      poNumber: "PO-THEIRS",
    };
    act(push);
    expect(screen.getByText("Somebody else saved first.")).toBeVisible();
    expect(screen.getByLabelText("Their PO number")).toHaveValue("PO-MINE");
    press("Use theirs");
    expect(screen.getByLabelText("Their PO number")).toHaveValue("PO-THEIRS");
    fireEvent.change(screen.getByDisplayValue("12,000"), {
      target: { value: "11,000" },
    });
    press("Check the change");
    expect(await only(start)).toMatchObject({
      expectedRevision: changeableOrder.revision + 1,
      poNumber: "PO-THEIRS",
    });
    await waitFor(() => noButton("Check the change"));
  });

  it("is offered only where the server says so", () => {
    show({ ...changeableOrder, actions: [] }, "CONTACT");
    noButton("Change the order");
    noButton("Close the rest");
  });

  it("shows the change on Check and Confirm, and the order as it runs on Follow", () => {
    mocks.answers[WORK] = { jobs: [], stock: [] };
    mocks.answers["sales/ordersFollow:get"] = runningFollow;
    showChange();
    expect(screen.getByTestId("order-change-line")).toHaveTextContent(
      "Change, version 2. The order runs as in version 1 until it is agreed.",
    );
    // Nobody refused anything: a change is a version of its own.
    expect(screen.queryByText(/did not agree/)).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Follow/ }));
    expect(screen.queryByTestId("order-change-line")).toBeNull();
    // The deliveries of the order that runs, not of the change.
    expect(screen.getAllByText(/Dock 2/)[0]).toBeVisible();
    press("Go to the change");
    expect(screen.getByTestId("order-change-line")).toBeVisible();
  });

  it("gives the change up after asking", async () => {
    mocks.answers[WORK] = { jobs: [], stock: [] };
    const write = writes("giveUpChange", () => saved({ status: "RUNNING" }));
    showChange();
    press("Give up the change");
    fireEvent.click(
      dialog().getByRole("button", { name: "Give up the change" }),
    );
    expect(await only(write)).toMatchObject({
      expectedRevision: changeVersionOrder.revision,
    });
  });

  it("sends the opening revision when giving up a change after another save", async () => {
    mocks.answers[WORK] = { jobs: [], stock: [] };
    const write = writes("giveUpChange", () => saved({ status: "RUNNING" }));
    showChange();
    press("Give up the change");
    mocks.answers[`${GET}#2`] = {
      ...changeVersionOrder,
      revision: changeVersionOrder.revision + 1,
    };
    act(push);
    fireEvent.click(
      dialog().getByRole("button", { name: "Give up the change" }),
    );
    expect(await only(write)).toMatchObject({
      expectedRevision: changeVersionOrder.revision,
    });
  });

  it("shows each job and box before it is confirmed, and sends back what was shown", async () => {
    mocks.answers[WORK] = plan;
    const confirm = writes("confirm", () =>
      saved({ status: "RUNNING", versionNo: 2 }),
    );
    showChange();
    const work = within(screen.getByTestId("order-change-work"));
    expect(work.getByText("FO-1193 · Mailer box")).toBeVisible();
    expect(
      work.getByText("8,000 → 6,000 pcs, Wed 13 Jan → Fri 15 Jan"),
    ).toBeVisible();
    expect(work.getByText("4,000 pcs, no day yet")).toBeVisible();
    expect(
      work.getByText("500 pcs, Wed 13 Jan: free for others"),
    ).toBeVisible();
    expect(
      work.getByText(
        "Somebody changed this by hand: 8,000 pcs, Wed 13 Jan now, and the order said 7,000 pcs, Wed 13 Jan.",
      ),
    ).toBeVisible();
    press(CONFIRM);
    expect(await only(confirm)).toMatchObject({
      jobsSeen: [{ jobId: "job-1", rev: 4 }],
      shipmentsSeen: [{ shipmentId: "shipment-1", rev: 9 }],
    });
  });

  it.each([
    ["agree", "SENT", "They agreed"],
    ["startAnyway", "SENT", "Start before they agreed"],
  ] as const)(
    "sends what was shown with %s too, and says the order runs by the change",
    async (name, status, label) => {
      mocks.answers[WORK] = plan;
      const write = writes(name, () => {
        mocks.answers[GET] = {
          ...changeableOrder,
          versionNo: 2,
          agreement: "AGREED",
        };
        push();
        return saved({ status: "RUNNING", versionNo: 2 });
      });
      showChange(
        { status, actions: ["agree", "startAnyway", "giveUp"] },
        { change: { status, versionNo: 2, open: [] } },
      );
      press(label);
      expect(await only(write)).toMatchObject({
        jobsSeen: [{ jobId: "job-1", rev: 4 }],
        shipmentsSeen: [{ shipmentId: "shipment-1", rev: 9 }],
      });
      await waitFor(() =>
        expect(screen.getByTestId("order-band")).toHaveTextContent(
          "The order runs as in version 2 now",
        ),
      );
      expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
        "Follow",
      );
    },
  );

  it("stays on a change that now waits for money", async () => {
    mocks.answers[WORK] = { jobs: [], stock: [] };
    const confirm = writes("confirm", () =>
      saved({ status: "RUNNING", changing: "DEPOSIT" }),
    );
    showChange();
    press(CONFIRM);
    await only(confirm);
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "Confirm",
    );
    expect(screen.queryByText(/runs as in version 2 now/)).toBeNull();
  });

  it.each([
    [
      { code: "LESS_THAN_PACKED", field: "lines.0.quantity", packed: 9000 },
      /9,000 pieces are packed or sent already.*cannot be under 9,000/,
    ],
    [
      {
        code: "HAS_LATER_DAYS",
        field: "lines.0.quantity",
        numbers: { wanted: 2000, left: 3000 },
      },
      /3,000 pieces have a day that was given later.*The fewest it can be is 13,000/,
    ],
    [
      {
        code: "KEPT_ARE_HERE",
        field: "lines.0.quantity",
        numbers: { wanted: 5000, left: 100 },
      },
      /5,000 pieces are made and wait here, and only 100/,
    ],
    [{ code: "ON_A_TRUCK", field: "lines.0.quantity" }, /is on a truck now/],
  ])("says why it cannot be made: %o", (refusal, words) => {
    mocks.answers[WORK] = { refused: refusal, jobs: [], stock: [] };
    showChange();
    expect(
      within(screen.getByTestId("order-change-work")).getByRole("alert"),
    ).toHaveTextContent(words);
    expect(button(CONFIRM)).toBeDisabled();
  });

  it("edits the change on Deliveries, never what runs", async () => {
    const save = writes("save");
    mocks.answers[WORK] = { jobs: [], stock: [] };
    showChange({
      lines: changeVersionOrder.lines.map((line) => ({
        ...line,
        quantity: { units: 10_000, scale: 0 },
        deliveries: [line.deliveries[0]!],
      })),
    });
    fireEvent.click(screen.getByRole("tab", { name: /Deliveries/ }));
    expect(screen.getByText("10,000 pcs")).toBeVisible();
    type("Day 1", "2027-01-20");
    press("Save");
    expect(await only(save)).toMatchObject({
      expectedRevision: changeVersionOrder.revision,
      lines: [
        expect.objectContaining({
          quantity: { units: 10_000, scale: 0 },
          deliveries: [expect.objectContaining({ wantedOn: "2027-01-20" })],
        }),
      ],
    });
  });

  it("shows the jobs with the missing ones made before it confirms that way", async () => {
    mocks.answers[WORK] = {
      refused: {
        code: "STOCK_IS_LESS",
        field: "lines.0",
        numbers: { wanted: 500, left: 200 },
      },
      jobs: [],
      stock: [],
    };
    mocks.answers[`${WORK}#missing`] = plan;
    const confirm = writes("confirm", () => saved({ status: "RUNNING" }));
    showChange();
    fireEvent.click(screen.getByRole("tab", { name: /Confirm/ }));
    expect(
      within(screen.getByTestId("order-change-work")).getByRole("alert"),
    ).toHaveTextContent("500 pieces were to come from stock, and 200 are free");
    noButton(CONFIRM);
    press("Make the missing ones");
    expect(screen.getByText("FO-1193 · Mailer box")).toBeVisible();
    noButton("Make the missing ones");
    press(CONFIRM);
    expect(await only(confirm)).toMatchObject({
      makeMissing: true,
      jobsSeen: [{ jobId: "job-1", rev: 4 }],
    });
  });

  it("does not confirm before the jobs are on the page", () => {
    showChange();
    expect(button(CONFIRM)).toBeDisabled();
  });

  it("names the change in what it waits for", () => {
    mocks.answers[WORK] = { jobs: [], stock: [] };
    showChange(
      { status: "SENT", actions: ["agree", "refuse", "giveUp"] },
      { change: { status: "SENT", versionNo: 2, open: [] } },
    );
    expect(screen.getByTestId("order-band")).toHaveTextContent(
      "The change waits until the customer agrees",
    );
  });

  it("is on Follow for the Planner who has nothing to answer of it", () => {
    showChange({ actions: [] }, {}, "PLAN");
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent(
      "Follow",
    );
    noButton("Go to the change");
  });

  it("is a thing to answer in the list while it asks something", () => {
    const change = {
      status: "CHECK" as const,
      versionNo: 2,
      open: [{ step: "PRICE" as const, count: 1 }],
    };
    const row = { status: "RUNNING" as const, open: [], change };
    expect(orderTag(row, new Set(["PRICE"]))).toMatchObject({
      key: "toAnswer",
      count: 1,
    });
    expect(orderTag(row, new Set(["CONTACT"]))).toMatchObject({
      key: "changing",
    });
  });
});

/* ---------- closing the rest ---------- */

const rest = [
  {
    line: 1,
    text: "Mailer box",
    unit: "pcs",
    ordered: 12_000,
    sent: 2000,
    here: 3000,
    toMake: 7000,
    noJob: false,
  },
  {
    line: 2,
    text: "Insert",
    unit: "pcs",
    ordered: 500,
    sent: 500,
    here: 0,
    toMake: 0,
    noJob: false,
  },
];
const off = () => screen.getByTestId("order-close-off-1").textContent;

describe("closing the rest", () => {
  const now = changeableOrder.offer!.money;
  beforeEach(() => {
    mocks.answers[AFTER] = {
      ...now,
      totalSatang: 1_605_000,
      offSatang: 15_000,
    };
  });
  const open = async () => {
    show(changeableOrder, "CONTACT");
    press("Close the rest");
    await screen.findByText("A closed order cannot be opened again by hand.");
  };

  it("counts what comes off, and who gets the boxes that are made", async () => {
    mocks.answers[REST] = rest;
    const close = writes("closeRest", () =>
      saved({ status: "RUNNING", versionNo: 2 }),
    );
    await open();
    expect(off()).toBe("7,000 pcs come off the order");
    fireEvent.click(screen.getByLabelText("Free for others"));
    expect(off()).toBe("10,000 pcs come off the order");
    expect(screen.getByText("Nothing is left to close.")).toBeVisible();
    fireEvent.click(screen.getByLabelText("LINE"));
    press("Close the rest");
    expect(await only(close)).toMatchObject({
      lines: [
        { line: 1, here: 3000, made: "FREE" },
        { line: 2, here: 0 },
      ],
      way: "LINE",
      expectedRevision: changeableOrder.revision,
    });
  });

  it("shows the total and the discount that the server gives for it", async () => {
    mocks.answers[REST] = rest;
    await open();
    const sums = screen.getByTestId("order-close-sums");
    expect(sums).toHaveTextContent("New total with tax 16,050.00 baht");
    expect(sums).toHaveTextContent("Discount 150.00 baht");
  });

  it("waits for the new total before it can be closed", async () => {
    mocks.answers[REST] = rest;
    delete mocks.answers[AFTER];
    await open();
    expect(button("Close the rest")).toBeDisabled();
    mocks.answers[AFTER] = now;
    act(push);
    expect(button("Close the rest")).toBeEnabled();
  });

  it("has nothing to send when no item is picked", async () => {
    mocks.answers[REST] = rest;
    await open();
    fireEvent.click(
      screen.getByRole("switch", {
        name: "Close the rest of Mailer box",
      }),
    );
    expect(button("Close the rest")).toBeDisabled();
  });

  it("says how many are here now when more were made meanwhile", async () => {
    mocks.answers[REST] = rest;
    const close = writes("closeRest", () =>
      refused("MADE_SINCE", { field: "lines.0", packed: 3200 }),
    );
    await open();
    press("Close the rest");
    await only(close);
    expect(
      await screen.findByText(/Mailer box: 3,200 pieces are here now/),
    ).toBeVisible();
  });

  it("sends the opening revision when the order moved on while closing", async () => {
    mocks.answers[REST] = rest;
    const close = writes("closeRest", () =>
      saved({ status: "RUNNING", versionNo: 2 }),
    );
    await open();
    mocks.answers[GET] = {
      ...changeableOrder,
      revision: changeableOrder.revision + 1,
    };
    act(push);
    press("Close the rest");
    expect(await only(close)).toMatchObject({
      expectedRevision: changeableOrder.revision,
    });
    await waitFor(() =>
      expect(
        screen.queryByText("A closed order cannot be opened again by hand."),
      ).toBeNull(),
    );
  });

  it("sends the here count chosen for, shows the new one, and lets them choose again", async () => {
    mocks.answers[REST] = [{ ...rest[0]!, here: 500, toMake: 9500 }, rest[1]!];
    let calls = 0;
    const close = writes("closeRest", () => {
      calls += 1;
      return calls === 1
        ? refused("MADE_SINCE", { field: "lines.0", packed: 700 })
        : saved({ status: "RUNNING", versionNo: 2 });
    });
    await open();
    fireEvent.click(screen.getByLabelText("Free for others"));
    // 200 more boxes are packed before they tap Close.
    mocks.answers[REST] = [{ ...rest[0]!, here: 700, toMake: 9300 }, rest[1]!];
    act(push);
    expect(screen.getByText("700 pcs are made and here")).toBeVisible();
    press("Close the rest");
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(close.mock.calls[0]![0]).toMatchObject({
      lines: [
        { line: 1, here: 500, made: "FREE" },
        { line: 2, here: 0 },
      ],
    });
    expect(
      await screen.findByText(/Mailer box: 700 pieces are here now/),
    ).toBeVisible();
    // Choosing again for 700 sends 700.
    fireEvent.click(screen.getByLabelText("Free for others"));
    press("Close the rest");
    await waitFor(() => expect(close).toHaveBeenCalledTimes(2));
    expect(close.mock.calls[1]![0]).toMatchObject({
      lines: [
        { line: 1, here: 700, made: "FREE" },
        { line: 2, here: 0 },
      ],
    });
    await waitFor(() =>
      expect(
        screen.queryByText("A closed order cannot be opened again by hand."),
      ).toBeNull(),
    );
  });
});

describe("an order that was closed with nothing left to send", () => {
  it("says its deliveries are not sent, not that they are late", () => {
    mocks.answers["sales/ordersFollow:get"] = {
      ...runningFollow,
      lines: [followLine({ deliveries: [followDelivery({ short: 8000 })] })],
    };
    show({ ...changeableOrder, status: "CLOSED", actions: [] }, "CONTACT");
    const line = within(screen.getByTestId("follow-line"));
    expect(line.getByText("Not sent")).toBeVisible();
    expect(line.queryByText("Not ready")).toBeNull();
    expect(line.queryByText(/have no job/)).toBeNull();
    expect(line.queryByText(/4,000 pcs/)).toBeNull();
  });
});

/* ---------- Back, and what is said once it worked ---------- */

describe("Back on the steps over an order", () => {
  let stopHistory: () => void;
  beforeEach(() => {
    window.history.replaceState(
      { appNavigationIndex: 0, __NA: true },
      "",
      "/en/sales/orders/order-1?from=list#top",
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
  const back = () =>
    act(async () => {
      window.history.back();
      await new Promise((resolve) => setTimeout(resolve, 35));
    });
  const guarded = (order: Order, ...steps: OrderStep[]) => {
    mocks.answers[GET] = order;
    return render(
      <NavigationGuardProvider>
        <OrderScreen orderId={ORDER_ID} />
      </NavigationGuardProvider>,
      ...(steps.length ? steps : ["CONTACT" as const]),
    );
  };

  /** The question closes by itself, and nothing is asked to be thrown away. */
  const answersAndCloses = async (
    ask: () => void,
    confirm: string,
    write: ReturnType<typeof writes>,
  ) => {
    ask();
    fireEvent.click(dialog().getByRole("button", { name: confirm }));
    await only(write);
    // The dialog's history entry is popped a moment after it closes.
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(window.location.search + window.location.hash).toBe(
        "?from=list#top",
      );
    });
  };

  it("comes back from an older version to the order as it runs", async () => {
    guarded({
      ...changeableOrder,
      versionNo: 2,
      versions: [{ versionNo: 2 }, { versionNo: 1 }],
    });
    fireEvent.keyDown(screen.getByRole("button", { name: "Versions" }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "version 1" }));
    await waitFor(() => expect(window.location.search).toContain("version=1"));
    await back();
    expect(window.location.search + window.location.hash).toBe(
      "?from=list#top",
    );
    expect(screen.getByRole("tab", { name: /Follow/ })).toBeVisible();
  });

  it("closes the question after money is taken back", async () => {
    const write = writes("takeBackDeposit");
    guarded({
      ...depositOrder,
      deposit: withDeposit({ cameSatang: 1_000_000, came: [came] }),
    });
    await answersAndCloses(
      () => fireEvent.click(panel().getByRole("button", { name: "Take back" })),
      "Take back",
      write,
    );
  });

  it("closes the question after a change is given up", async () => {
    mocks.answers[WORK] = { jobs: [], stock: [] };
    mocks.answers[`${GET}#2`] = changeVersionOrder;
    const write = writes("giveUpChange", () => saved({ status: "RUNNING" }));
    guarded(changedRunningOrder);
    await answersAndCloses(
      () => press("Give up the change"),
      "Give up the change",
      write,
    );
  });

  it("closes the question after an order is given up", async () => {
    const write = writes("drop", () => saved({ status: "DROPPED" }));
    guarded({ ...contactOrder, actions: ["drop"] });
    await answersAndCloses(
      () => press("Not an order after all"),
      "Not an order",
      write,
    );
  });

  it("leaves Change for the order, at the address it had", async () => {
    guarded(changeableOrder);
    press("Change the order");
    await screen.findByRole("button", { name: "Check the change" });
    await back();
    await waitFor(() => noButton("Check the change"));
    expect(button("Change the order")).toBeVisible();
    expect(window.location.search + window.location.hash).toBe(
      "?from=list#top",
    );
  });

  it("asks before it throws away what was typed of a change", async () => {
    guarded(changeableOrder);
    press("Change the order");
    await screen.findByRole("button", { name: "Check the change" });
    fireEvent.change(screen.getByDisplayValue("12,000"), {
      target: { value: "10,000" },
    });
    await back();
    expect(await screen.findByRole("dialog")).toBeVisible();
    expect(screen.getByDisplayValue("10,000")).toBeInTheDocument();
  });

  it("leaves Close the rest by its Cancel, with nothing left behind", async () => {
    mocks.answers[REST] = rest;
    guarded(changeableOrder);
    press("Close the rest");
    await screen.findByText("A closed order cannot be opened again by hand.");
    press("Cancel");
    await waitFor(() =>
      expect(
        screen.queryByText("A closed order cannot be opened again by hand."),
      ).toBeNull(),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(window.location.search).toBe("?from=list"));
  });

  it("goes back to Follow after closing and says the rest runs on", async () => {
    mocks.answers[REST] = rest;
    const close = writes("closeRest", () =>
      saved({ status: "RUNNING", versionNo: 2 }),
    );
    guarded(changeableOrder);
    press("Close the rest");
    await screen.findByText("A closed order cannot be opened again by hand.");
    await act(async () => {
      press("Close the rest");
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    await only(close);
    await waitFor(() =>
      expect(screen.getByTestId("order-band")).toHaveTextContent(
        "Closed. The rest runs as version 1.",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(window.location.search).toBe("?from=list"));
  });

  it("shows the change on Check once it is saved", async () => {
    mocks.answers[WORK] = { jobs: [], stock: [] };
    const start = writes("startChange", () => {
      mocks.answers[`${GET}#2`] = changeVersionOrder;
      mocks.answers[GET] = changedRunningOrder;
      push();
      return saved({ status: "RUNNING", changing: "CHECK" });
    });
    guarded(changeableOrder);
    press("Change the order");
    await screen.findByRole("button", { name: "Check the change" });
    fireEvent.change(screen.getByDisplayValue("12,000"), {
      target: { value: "10,000" },
    });
    await act(async () => {
      press("Check the change");
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    await only(start);
    await waitFor(() =>
      expect(screen.getByTestId("order-change-line")).toBeVisible(),
    );
    noButton("Check the change");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(window.location.search).toBe("?from=list"));
  });

  it("keeps words typed in a low-price refusal across tabs and asks before Back", async () => {
    guarded(approverOrder, "APPROVE");
    const low = within(screen.getByTestId("order-question-LOW_PRICE"));
    fireEvent.click(low.getByRole("button", { name: "Say no" }));
    fireEvent.change(low.getByPlaceholderText(/What should change/), {
      target: { value: "At least 4.40" },
    });
    fireEvent.click(screen.getByRole("tab", { name: /Deliveries/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Check/ }));
    expect(screen.getByPlaceholderText(/What should change/)).toHaveValue(
      "At least 4.40",
    );
    await back();
    expect(await screen.findByRole("dialog")).toBeVisible();
    expect(screen.getByPlaceholderText(/What should change/)).toHaveValue(
      "At least 4.40",
    );
  });

  it("keeps a day typed in an open question across tabs and asks before Back", async () => {
    guarded(plannerOrder, "PLAN");
    press("Another day");
    type("Possible on", "2027-01-20");
    fireEvent.click(screen.getByRole("tab", { name: /Deliveries/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Check/ }));
    expect(screen.getByLabelText("Possible on")).toHaveValue("2027-01-20");
    await back();
    expect(await screen.findByRole("dialog")).toBeVisible();
    expect(screen.getByLabelText("Possible on")).toHaveValue("2027-01-20");
  });

  it("keeps words typed in They said no across tabs and asks before Back", async () => {
    guarded(sentOrder);
    press("They said no");
    fireEvent.change(screen.getByPlaceholderText(/What did they say/), {
      target: { value: "Too much" },
    });
    fireEvent.click(screen.getByRole("tab", { name: /Check/ }));
    fireEvent.click(screen.getByRole("tab", { name: /Confirm/ }));
    expect(screen.getByPlaceholderText(/What did they say/)).toHaveValue(
      "Too much",
    );
    await back();
    expect(await screen.findByRole("dialog")).toBeVisible();
    expect(screen.getByPlaceholderText(/What did they say/)).toHaveValue(
      "Too much",
    );
  });
});

/* ---------- the words of a change ---------- */

describe("a day of a change", () => {
  it("marks the version that runs and one that was given up", async () => {
    show(
      {
        ...changeableOrder,
        versionNo: 3,
        versions: [
          { versionNo: 3 },
          { versionNo: 2, givenUp: { at: 1, by: "Nok Dee" } },
          { versionNo: 1 },
        ],
      },
      "CONTACT",
    );
    fireEvent.keyDown(screen.getByRole("button", { name: "Versions" }), {
      key: "Enter",
    });
    for (const name of [
      "version 3, runs now",
      "version 2, given up",
      "version 1",
    ])
      expect(await screen.findByRole("menuitem", { name })).toBeVisible();
  });

  it("is set against what we agreed", () => {
    const day = plannerOrder.questions.find(({ kind }) => kind === "DAY")!;
    showChange({ questions: [day] }, {}, "PLAN");
    const card = within(screen.getByTestId("order-question-DAY"));
    expect(card.getByText("We agreed")).toBeVisible();
    expect(card.queryByText("We quoted")).toBeNull();
  });
});

describe("a job that somebody gave another product", () => {
  it("says that, and not the same numbers twice", () => {
    const job = { pieces: 8000, deliveryOn: "2027-01-13" };
    mocks.answers[WORK] = {
      jobs: [
        {
          kind: "CHANGE",
          line: 1,
          jobId: "job-1",
          number: "FO-1193",
          now: job,
          will: { pieces: 6000, deliveryOn: "2027-01-13" },
          byHand: {
            told: job,
            cancelled: false,
            otherProduct: true,
            rev: 4,
          },
        },
      ],
      stock: [],
    };
    showChange();
    confirmTab();
    expect(screen.getByText(/another product/)).toBeVisible();
    expect(screen.queryByText(/order said/i)).toBeNull();
  });
});

/* ---------- going on while the deposit is still to come ---------- */

const confirmTab = () =>
  fireEvent.click(screen.getByRole("tab", { name: /Confirm/ }));
const selected = (name: RegExp) =>
  expect(screen.getByRole("tab", { name, selected: true })).toBeVisible();

describe("going on before they agreed when a deposit comes first", () => {
  it("says what really happens, and stays where the money is written down", async () => {
    const start = writes("startAnyway", () => saved({ status: "DEPOSIT" }));
    show({ ...sentOrder, depositFirst: true }, "CONTACT");
    expect(
      screen.getByText("The jobs are made when the deposit arrives."),
    ).toBeVisible();
    noButton("Start before they agreed");
    press("Go on before they agreed");
    await only(start);
    selected(/Confirm/);
  });

  it("keeps their yes beside the money, and stays after it", async () => {
    const agree = writes("agree", () => saved({ status: "DEPOSIT" }));
    show(
      {
        ...depositOrder,
        agreement: "STARTED_ANYWAY",
        actions: ["agree", "refuse", "deposit"],
      },
      "CONTACT",
    );
    expect(button("Money came")).toBeVisible();
    type("Who said so", "Khun Dao");
    press("They agreed");
    expect(await only(agree)).toMatchObject({ name: "Khun Dao" });
    selected(/Confirm/);
  });

  it("starts the work first after the yes to less, with the money beside it", () => {
    show(
      {
        ...depositOrder,
        actions: ["refuse", "startAnyway", "deposit"],
        deposit: withDeposit({
          needsYes: true,
          ask: {
            by: "Nok Dee",
            at: 6,
            answer: { yes: true, by: "Korn", at: 7 },
          },
        }),
      },
      "CONTACT",
    );
    expect(button("Start the work")).toBeVisible();
    expect(button("Money came")).toBeVisible();
    noButton("Start before the deposit arrives");
  });
});

describe("an order that ended with nothing sent", () => {
  const ended = (cameSatang: number) =>
    show(
      {
        ...changeableOrder,
        status: "CLOSED",
        actions: [],
        closed: { because: "REST_CLOSED", at: 9, empty: true },
        deposit: withDeposit({
          cameSatang,
          came: cameSatang ? [came] : [],
        }),
      },
      "CONTACT",
    );

  it("says so, and what to do with the deposit that came", () => {
    ended(1_000_000);
    const band = screen.getByTestId("order-band");
    expect(band).toHaveTextContent("Nothing of it was sent");
    expect(band).toHaveTextContent(
      "10,000.00 baht of the deposit came. Give it back",
    );
    expect(panel().getByText("10,000.00 baht came")).toBeVisible();
    confirmTab();
    expect(
      screen.getByRole("region", { name: "What we agree" }),
    ).not.toHaveTextContent("53,928.00");
  });

  it("asks for no money when none came", () => {
    ended(0);
    expect(screen.getByTestId("order-band")).not.toHaveTextContent("deposit");
    expect(screen.queryByTestId("order-deposit")).toBeNull();
  });
});

describe("an item that a change took out", () => {
  it.each([
    [
      { code: "LESS_THAN_PACKED", packed: 500 },
      "Lid: 500 pieces are packed or sent already, so it cannot be taken out.",
    ],
    [
      { code: "HAS_LATER_DAYS", numbers: { wanted: 0, left: 300 } },
      "Lid: 300 pieces have a day that was given later, so it cannot be taken out.",
    ],
    [{ code: "ON_A_TRUCK" }, "Some of Lid is on a truck now."],
  ])("is named in what stands in the way: %o", (refusal, words) => {
    mocks.answers[WORK] = {
      refused: { ...refusal, field: "lines", item: "Lid" },
      jobs: [],
      stock: [],
    };
    showChange();
    confirmTab();
    expect(screen.getByText(words, { exact: false })).toBeVisible();
  });
});
