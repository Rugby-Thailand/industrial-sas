/** What each person of an order meets, and what their buttons send. */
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
  approverOrder,
  contactOrder,
  depositOrder,
  ORDER_ID,
  plannerOrder,
  priceOrder,
  readyOrder,
  runningFollow,
  sendingOrder,
  sentOrder,
  type Order,
} from "@tests/fixtures/order";
import { quotation } from "@tests/fixtures/quotation";

import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { SALES_PERMISSION } from "../../../../convex/model/authorization/navigationPermissions";
import {
  ORDER_STATUSES,
  ORDER_STEP_PERMISSION,
  QUESTION_KINDS,
  type OrderStep,
} from "../../../../convex/model/sales/orders";
import { ORDER_EVENT_KINDS } from "../../../../convex/model/sales/orderEvents";
import en from "../../../../messages/en/salesOrders.json";
import { MakeOrder } from "./MakeOrder";
import { NewOrder } from "./NewOrder";
import { orderWrites } from "./orderApi";
import { OrderList } from "./OrderList";
import { OrderScreen } from "./OrderScreen";
import { orderTag } from "./orderStatus";

const mocks = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  asked: new Set<string>(),
  args: {} as Record<string, unknown>,
  push: vi.fn(),
  replace: vi.fn(),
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
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
    back: vi.fn(),
  }),
  usePathname: () => "/sales/orders",
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

const GET = "sales/ordersReads:get";
const wrap = (page: React.ReactNode, codes: readonly string[]) => (
  <EffectiveGrantsProvider value={{ ready: true, grantedCodes: [...codes] }}>
    {page}
  </EffectiveGrantsProvider>
);
const codesOf = (steps: readonly OrderStep[]) =>
  steps.map((step) => ORDER_STEP_PERMISSION[step]);
const one = <OrderScreen orderId={ORDER_ID} />;
function show(order: Order | null, ...steps: OrderStep[]) {
  mocks.answers[GET] = order;
  return renderWithIntl(wrap(one, codesOf(steps)), {
    locale: "en",
    preserveProviders: true,
  });
}
const render = (page: React.ReactNode, ...codes: string[]) =>
  renderWithIntl(wrap(page, codes), { locale: "en", preserveProviders: true });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) =>
  expect(screen.queryByRole("button", { name })).toBeNull();
const tabs = () => screen.getAllByRole("tab").map((one) => one.textContent);
const question = (kind: string) =>
  within(screen.getByTestId(`order-question-${kind}`));
const saved = (over: object = {}) => ({
  ok: true,
  requestId: "r",
  value: {
    ok: true,
    replayed: false,
    orderId: ORDER_ID,
    revision: 3,
    answers: 2,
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
  return write.mock.calls[0]![0];
};

beforeEach(() => {
  mocks.asked.clear();
  mocks.push.mockClear();
  mocks.replace.mockClear();
  mocks.answers = {
    "sales/ordersReads:people": [
      { step: "CONTACT", names: ["Nok Dee"], more: false },
      { step: "PRICE", names: ["Fah Dee"], more: false },
      { step: "PLAN", names: ["Krit Dee"], more: false },
      { step: "APPROVE", names: ["Korn Dee"], more: false },
    ],
    "sales/ordersReads:history": { events: [] },
    "sales/ordersReads:products": {
      products: [
        {
          productId: "p1",
          name: "Mailer",
          sku: "MB",
          unit: "pcs",
          perPallet: 1200,
        },
      ],
      more: false,
    },
    "sales/ordersReads:known": [],
    "sales/reads:logo": null,
  };
});
afterEach(cleanup);

describe("the Planner", () => {
  it("gets their two questions and no trace of a price or a paper", () => {
    const { container } = show(plannerOrder, "PLAN");
    expect(tabs()).toEqual(["Check", "Deliveries", "Follow"]);
    expect(question("DAY").getByText("Wed 13 Jan")).toBeVisible();
    expect(question("MAKE").getByText("12,000 pcs")).toBeVisible();
    for (const word of [/price/i, /baht/i, /total/i, /paper/i, /NaN|undefined/])
      expect(container.textContent).not.toMatch(word);
    // Every number on the page is a quantity, a day or a number of a paper.
    expect(container.textContent).not.toMatch(/\d\.\d\d|(?<!\d)0(?!\d)/);
    expect([...mocks.asked].sort()).toEqual([
      "sales/ordersReads:get",
      "sales/ordersReads:people",
      "sales/ordersReads:products",
    ]);
    fireEvent.click(screen.getByRole("tab", { name: "Follow" }));
    expect(screen.getByText("No jobs yet")).toBeVisible();
    expect(container.textContent).not.toMatch(/price|baht|paper/i);
  });

  it("has no Confirm left when the other role is taken away", () => {
    const view = show(readyOrder, "CONTACT", "PLAN");
    expect(screen.getByText(/they wrote 4.00/)).toBeVisible();
    mocks.answers[GET] = { ...plannerOrder, questions: [] };
    view.rerender(wrap(one, codesOf(["PLAN"])));
    expect(tabs()).toEqual(["Check", "Deliveries", "Follow"]);
    expect(
      screen.getByRole("tab", { name: /Check/, selected: true }),
    ).toBeVisible();
    expect(screen.queryByText(/when you confirm/)).toBeNull();
  });

  it("answers a day in one tap", async () => {
    const answer = writes("answer");
    show(plannerOrder, "PLAN");
    fireEvent.click(button("Yes, Wed 13 Jan"));
    expect(await only(answer)).toEqual({
      requestId: expect.any(String),
      orderId: ORDER_ID,
      key: "day:2027-01-13",
      expectedRevision: 1,
      choice: "TAKE",
    });
  });

  it("takes the only product they have, as it goes on a pallet", async () => {
    const answer = writes("answer");
    show(plannerOrder, "PLAN");
    fireEvent.click(button("Make it this way"));
    expect(await only(answer)).toMatchObject({
      key: "make:1",
      choice: "OTHER",
      productId: "p1",
      perPallet: 1200,
    });
  });

  it("follows a running order without a paper to send", () => {
    mocks.answers["sales/ordersFollow:get"] = runningFollow;
    show(
      {
        ...plannerOrder,
        status: "RUNNING",
        agreement: "NOT_NEEDED",
        questions: [],
        versions: [
          { versionNo: 1, confirmed: { by: "Nok Dee", at: 4, way: "PRINT" } },
        ],
        jobs: [
          {
            jobId: "job-1" as Order["jobs"][number]["jobId"],
            warehouseId: "w1" as Order["jobs"][number]["warehouseId"],
            number: "SO-0004-1",
            line: 1,
            pieces: 8000,
            perPallet: 1200,
            deliveryOn: "2027-01-13",
            status: "OPEN",
          },
        ],
      },
      "PLAN",
    );
    const item = within(screen.getByRole("region", { name: "Mailer box" }));
    expect(item.getByText(/SO-0004-1/)).toBeVisible();
    expect(item.getByText(/Wed 13 Jan/)).toBeVisible();
    expect(item.getByText("4,000 pcs without a day")).toBeVisible();
    // Without the right to open jobs these are words, not links.
    expect(item.queryByRole("link")).toBeNull();
    noButton(/print/i);
  });
});

describe("a day for some of what waits", () => {
  const card = () => question("SEND");

  it("is answered by the Planner in one tap, where the order is followed", async () => {
    const answer = writes("answer", () => saved({ status: "RUNNING" }));
    show(sendingOrder, "PLAN");
    expect(
      screen.getByRole("tab", { name: "Follow", selected: true }),
    ).toBeVisible();
    expect(screen.getByText("1 to answer")).toBeVisible();
    expect(card().getByText("Can Mailer box go on this day?")).toBeVisible();
    expect(card().getByText("3,000 pcs on Fri 15 Jan")).toBeVisible();
    expect(card().getByText("Dock 2")).toBeVisible();
    fireEvent.click(button("Yes, Fri 15 Jan"));
    expect(await only(answer)).toEqual({
      requestId: expect.any(String),
      orderId: ORDER_ID,
      key: "send:4",
      expectedRevision: 1,
      choice: "TAKE",
    });
  });

  it("gets another day, and a refusal names the item", async () => {
    const answer = writes("answer", () =>
      refused("JOB_NOT_POSSIBLE", { field: "on", reason: "DATE_IN_THE_PAST" }),
    );
    show(sendingOrder, "PLAN");
    fireEvent.click(button("Another day"));
    fireEvent.change(screen.getByLabelText("Possible on"), {
      target: { value: "2027-01-20" },
    });
    fireEvent.click(button("Use this day"));
    expect(await only(answer)).toMatchObject({
      choice: "OTHER",
      on: "2027-01-20",
    });
    expect(
      await screen.findByText(
        /No job can be made of Mailer box: its day is over/,
      ),
    ).toBeVisible();
  });

  it("is with the Planner for the others, and is no part of the check", () => {
    show(
      {
        ...sendingOrder,
        questions: sendingOrder.questions.map((one) => ({
          ...one,
          choices: [],
        })),
      },
      "CONTACT",
    );
    expect(card().getByText(/^With Krit since/)).toBeVisible();
    noButton(/^(?:Yes|Another day)/);
    expect(screen.getByRole("tab", { name: /Check.*done/ })).toBeVisible();
    fireEvent.click(screen.getByRole("tab", { name: /Check/ }));
    expect(screen.queryByTestId("order-question-SEND")).toBeNull();
  });

  it("is told in words afterwards", () => {
    const send = sendingOrder.questions[0]!.send!;
    const event = { versionNo: 1, by: "Nok Dee", at: 9, item: "Mailer box" };
    mocks.answers["sales/ordersReads:history"] = {
      events: [
        { ...event, kind: "STOCK_USED", pieces: 2000 },
        { ...event, kind: "SENDS", send, pieces: 500, jobs: ["SO-0004-3"] },
        { ...event, kind: "SENDS", send, step: "PLAN" },
        { ...event, kind: "SEND_TAKEN_BACK", send },
        { ...event, kind: "ASKED_CUSTOMER" },
        { ...event, kind: "KEPT_LONGER", until: "2027-02-01" },
        {
          ...event,
          kind: "ANSWERED",
          question: "SEND",
          send,
          answer: { choice: "OTHER", on: "2027-01-20" },
        },
      ],
    };
    show({ ...sendingOrder, questions: [] }, "PLAN");
    for (const words of [
      "2,000 pieces come from stock",
      "Nok Dee sends 3,000 pcs Mailer box on Fri 15 Jan",
      "Nok Dee asked if 3,000 pcs Mailer box can go on Fri 15 Jan",
      "Nok Dee took back 3,000 pcs Mailer box for Fri 15 Jan",
      "Nok Dee asked the customer when they need Mailer box",
      "Nok Dee keeps Mailer box until Mon 1 Feb",
      "Nok Dee answered: Can Mailer box go on this day?",
    ])
      expect(screen.getByText(words)).toBeVisible();
    expect(screen.getByText(/500 pieces from stock/)).toBeVisible();
    expect(screen.getByText(/Wed 20 Jan/)).toBeVisible();
  });
});

describe("the Price setter", () => {
  it("sees the profit of both prices, and answers in one tap", async () => {
    const answer = writes("answer");
    show(priceOrder, "PRICE");
    const price = question("PRICE_DIFFERS");
    expect(price.getByText(/^profit .+, 13.9%$/)).toBeVisible();
    expect(price.getByText(/^profit .+, 18%$/)).toBeVisible();
    // Their own question is the first one.
    expect(screen.getAllByTestId(/^order-question-/)[0]).toHaveAttribute(
      "data-testid",
      "order-question-PRICE_DIFFERS",
    );
    expect(question("DAY").getByText(/With Krit since/)).toBeVisible();
    fireEvent.click(button("Take 4.00"));
    expect(await only(answer)).toMatchObject({
      key: "price:1",
      choice: "TAKE",
    });
  });

  it("types another price in the card", async () => {
    const answer = writes("answer");
    show(priceOrder, "PRICE");
    fireEvent.click(button("Another price"));
    fireEvent.change(screen.getByLabelText("Price each, baht"), {
      target: { value: "4.10" },
    });
    fireEvent.click(button("Use this price"));
    expect(await only(answer)).toMatchObject({
      choice: "OTHER",
      eachSatang: 410,
    });
  });
});

describe("the Price approver", () => {
  it("says yes to a low price, or no with the words for the Price setter", async () => {
    const answer = writes("answer");
    show(approverOrder, "APPROVE");
    const low = question("LOW_PRICE");
    expect(low.getByText(/whole order is 8%. Under 12% needs/)).toBeVisible();
    fireEvent.click(low.getByRole("button", { name: "Say no" }));
    const say = low.getByRole("button", { name: "Say no" });
    expect(say).toBeDisabled();
    fireEvent.change(low.getByPlaceholderText(/What should change/), {
      target: { value: "At least 4.40" },
    });
    fireEvent.click(say);
    expect(await only(answer)).toMatchObject({
      key: "lowPrice",
      choice: "REFUSE",
      words: "At least 4.40",
    });
  });

  it("reads what they would owe, and lets it go or asks for a deposit", async () => {
    const answer = writes("answer");
    show(approverOrder, "APPROVE");
    const credit = question("CREDIT");
    expect(
      credit.getByText(
        "They owe 45,000.00 baht. With this order 231,180.00, and the limit is 200,000.00: 31,180.00 baht too much.",
      ),
    ).toBeVisible();
    expect(credit.getByRole("button", { name: "Allow it" })).toBeEnabled();
    fireEvent.click(credit.getByRole("button", { name: "Ask for 30% first" }));
    expect(await only(answer)).toMatchObject({
      choice: "DEPOSIT",
      depositBps: 3000,
    });
  });
});

describe("words of the server", () => {
  it("has them for every question, event, status and choice", () => {
    const words = en.SalesOrders;
    for (const kind of QUESTION_KINDS.filter((one) => one !== "MAKE"))
      expect(words.question).toHaveProperty(kind);
    for (const kind of ORDER_EVENT_KINDS)
      expect(words.history).toHaveProperty(kind);
    for (const status of ORDER_STATUSES)
      expect(words.status).toHaveProperty(
        orderTag({ status, open: [] }, new Set(["CONTACT"])).key,
      );
  });
});

describe("Customer contact", () => {
  it("is not told of a low price, nor sent on while it waits", () => {
    show({ ...readyOrder, open: [{ step: "PRICE", count: 1 }] }, "CONTACT");
    expect(screen.getByText("Waits for Fah")).toBeVisible();
    expect(screen.queryByText("Ready to confirm")).toBeNull();
    noButton("See what we confirm");
    fireEvent.click(screen.getByRole("tab", { name: "Confirm" }));
    noButton(/^Confirm /);
  });

  it("sees how much of the deposit came, and what a start without it means", () => {
    const view = show(depositOrder, "CONTACT");
    expect(screen.getByText("Waits for the deposit")).toBeVisible();
    expect(screen.getByText("0.00 of 16,178.40 baht came.")).toBeVisible();
    expect(screen.getByText(/If the deposit never comes/)).toBeVisible();
    expect(button("Start before the deposit arrives")).toBeEnabled();
    view.unmount();
    // A part came: the Price approver is asked first.
    show(
      {
        ...depositOrder,
        actions: ["refuse", "deposit", "askLess"],
        deposit: {
          ...depositOrder.deposit!,
          cameSatang: 500_000,
          needsYes: true,
        },
      },
      "CONTACT",
    );
    expect(screen.getByText("5,000.00 of 16,178.40 baht came.")).toBeVisible();
    noButton("Start before the deposit arrives");
  });

  it("finds a closed order closed, and a changed one running", () => {
    mocks.answers["sales/ordersFollow:get"] = runningFollow;
    const view = show(
      {
        ...sentOrder,
        status: "CLOSED",
        actions: [],
        closed: { because: "REST_CLOSED", at: 5 },
      },
      "CONTACT",
    );
    expect(screen.getByText("The rest was closed")).toBeVisible();
    // It still shows what went.
    expect(screen.getByRole("region", { name: "Mailer box" })).toBeVisible();
    noButton("Send some");
    view.unmount();
    show(
      {
        ...sentOrder,
        status: "RUNNING",
        agreement: "AGREED",
        actions: [],
        change: { status: "CHECK", versionNo: 2, open: [] },
      },
      "CONTACT",
    );
    expect(screen.getByText("Being changed")).toBeVisible();
    expect(screen.getByText(/runs as in version 1 until/)).toBeVisible();
  });

  const fresh: Order = {
    ...contactOrder,
    questions: contactOrder.questions.map(({ asked: _, ...one }) => ({
      ...one,
      state: "NEW" as const,
    })),
  };

  it("sends everybody their questions in one tap", async () => {
    const ask = writes("ask");
    show(fresh, "CONTACT");
    fireEvent.click(button("Send all questions"));
    // Without keys: the server asks all that this person cannot answer.
    expect(await only(ask)).toEqual({
      requestId: expect.any(String),
      orderId: ORDER_ID,
    });
  });

  it("sees with whom a question is, and can still keep our side", () => {
    show(contactOrder, "CONTACT");
    expect(question("PRICE_DIFFERS").getByText(/With Fah since/)).toBeVisible();
    expect(button("Keep 4.20")).toBeEnabled();
    noButton("Take 4.00");
    noButton(/^Ask (Krit|Fah)( and|$)/);
  });

  it("answers and asks nobody when one person has every role", () => {
    show(
      {
        ...fresh,
        questions: [...plannerOrder.questions, priceOrder.questions[2]!],
      },
      "CONTACT",
      "PRICE",
      "PLAN",
    );
    expect(button("Yes, Wed 13 Jan")).toBeEnabled();
    expect(button("Take 4.00")).toBeEnabled();
    noButton(/^Ask (Krit|Fah)( and|$)/);
  });

  it("opens a ready order at Confirm, with what stays different in words", async () => {
    const confirm = writes("confirm", () => saved({ status: "SENT" }));
    show(readyOrder, "CONTACT");
    expect(
      screen.getByRole("tab", { name: "Confirm", selected: true }),
    ).toBeVisible();
    expect(screen.getByText(/they wrote 4.00/)).toBeVisible();
    expect(screen.getByText(/The app does not send it/)).toBeVisible();
    fireEvent.click(button("Confirm, I send the email"));
    expect(await only(confirm)).toEqual({
      requestId: expect.any(String),
      orderId: ORDER_ID,
      expectedRevision: 2,
      expectedAnswers: 4,
      way: "EMAIL",
    });
  });

  it.each([
    [
      {
        code: "JOB_NOT_POSSIBLE",
        field: "lines.0",
        reason: "JOB_TOO_MANY_PALLETS",
      },
      /No job can be made of Mailer box: it needs too many pallets/,
    ],
    [
      { code: "JOB_NOT_POSSIBLE", field: "lines.0", reason: "tooLong" },
      /No job can be made of Mailer box: the job was refused/,
    ],
    [
      {
        code: "STOCK_IS_LESS",
        field: "lines.0.deliveries.0.fromStock",
        numbers: { wanted: 8000, left: 6500 },
      },
      /Mailer box: 8,000 pieces were to come from stock, and 6,500 are free/,
    ],
    [
      { code: "WAREHOUSE_NOT_YOURS", field: "lines.0" },
      /Mailer box is in a warehouse that you cannot open/,
    ],
    [
      { code: "VERSION_CONFLICT", field: "answers", changedBy: "Fah Dee" },
      /Fah Dee changed an answer just now/,
    ],
    [{ code: "QUESTIONS_OPEN" }, /A question is still open/],
    [{ code: "CUSTOMER_ARCHIVED" }, /This customer is archived/],
    [
      {
        code: "BOXES_NOT_FREE",
        reason: "TOO_MANY_PALLETS",
        numbers: { wanted: 60, left: 40 },
      },
      /60 pallets would be freed, and at most 40 can go at once/,
    ],
  ])("says in words why it was not confirmed: %o", async (refusal, words) => {
    const { code, ...rest } = refusal;
    writes("confirm", () => refused(code, rest));
    show(readyOrder, "CONTACT");
    fireEvent.click(button("Confirm, I send the email"));
    expect(await screen.findByText(words)).toBeVisible();
  });

  it("gives an unknown refusal a plain sentence", async () => {
    writes("confirm", () => refused("SOMETHING_NEW"));
    show(readyOrder, "CONTACT");
    fireEvent.click(button("Confirm, I send the email"));
    const said = await screen.findByRole("alert");
    expect(said).not.toHaveTextContent("SOMETHING_NEW");
    expect(said).not.toHaveTextContent("SalesOrders");
  });

  it("writes down their yes, with who said so", async () => {
    const agree = writes("agree", () => saved({ status: "RUNNING" }));
    show(sentOrder, "CONTACT");
    expect(screen.getByText(/the app did not/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Who said so"), {
      target: { value: "Khun Dao" },
    });
    fireEvent.click(button("They agreed"));
    expect(await only(agree)).toMatchObject({
      orderId: ORDER_ID,
      expectedRevision: 2,
      name: "Khun Dao",
    });
  });

  it("asks again after their no, in their words", async () => {
    const refuse = writes("refuse");
    show(sentOrder, "CONTACT");
    fireEvent.click(button("They said no"));
    fireEvent.change(screen.getByPlaceholderText(/What did they say/), {
      target: { value: "Too much" },
    });
    fireEvent.click(button("Ask again"));
    expect(await only(refuse)).toMatchObject({
      versionNo: 1,
      message: "Too much",
    });
  });

  it("starts before they agreed only beside what that means", async () => {
    const start = writes("startAnyway", () => saved({ status: "RUNNING" }));
    show(sentOrder, "CONTACT");
    expect(screen.getByText(/may be made for nothing/)).toBeVisible();
    fireEvent.click(button("Start before they agreed"));
    expect(await only(start)).toMatchObject({ expectedRevision: 2 });
  });

  it("asks before it drops an order, and answers nothing on a dropped one", async () => {
    const drop = writes("drop", () => saved({ status: "DROPPED" }));
    const view = show(contactOrder, "CONTACT");
    fireEvent.click(button("Not an order after all"));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Not an order",
      }),
    );
    expect(await only(drop)).toMatchObject({ expectedRevision: 2 });
    view.unmount();
    show({ ...contactOrder, status: "DROPPED", actions: [] }, "CONTACT");
    expect(screen.queryByTestId(/^order-question-/)).toBeNull();
    noButton("Change");
  });

  it("sends the opening revision when dropping after another save", async () => {
    const drop = writes("drop", () => saved({ status: "DROPPED" }));
    const view = show(contactOrder, "CONTACT");
    fireEvent.click(button("Not an order after all"));
    mocks.answers[GET] = {
      ...contactOrder,
      revision: contactOrder.revision + 1,
    };
    view.rerender(wrap(one, codesOf(["CONTACT"])));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Not an order",
      }),
    );
    expect(await only(drop)).toMatchObject({
      expectedRevision: contactOrder.revision,
    });
  });

  it("clears an earlier failure before opening the drop dialog", async () => {
    writes("askDays", () => refused("NO_DAYS"));
    show(contactOrder, "CONTACT");
    fireEvent.click(button(/Ask .* if the days are possible/));
    expect(await screen.findByText(/no day to ask about/)).toBeVisible();
    fireEvent.click(button("Not an order after all"));
    expect(within(screen.getByRole("dialog")).queryByRole("alert")).toBeNull();
  });

  it("keeps what was typed when somebody else saved first, and says who", async () => {
    mocks.answers["sales/ordersReads:history"] = {
      events: [
        { kind: "ANSWERED", versionNo: 1, by: "Fah Dee", at: 9 },
        { kind: "CHANGED", versionNo: 1, by: "Mai Dee", at: 8 },
      ],
    };
    const save = writes("save");
    const view = show(contactOrder, "CONTACT");
    fireEvent.click(button("Change"));
    fireEvent.change(screen.getByLabelText("Their PO number"), {
      target: { value: "PO-MINE" },
    });
    mocks.answers[GET] = { ...contactOrder, revision: 3, poNumber: "PO-OTHER" };
    view.rerender(wrap(one, codesOf(["CONTACT"])));
    expect(screen.getByText("Mai Dee saved first.")).toBeVisible();
    expect(screen.getByLabelText("Their PO number")).toHaveValue("PO-MINE");
    fireEvent.click(button("Use mine"));
    fireEvent.click(button("Save"));
    expect(await only(save)).toMatchObject({
      poNumber: "PO-MINE",
      expectedRevision: 3,
    });
  });

  it("names the item that was refused, and forgets it once it is typed", async () => {
    writes("save", () =>
      refused("MORE_THAN_ORDERED", { field: "lines.0.deliveries" }),
    );
    show(contactOrder, "CONTACT");
    fireEvent.click(button("Change"));
    fireEvent.change(screen.getByLabelText("Their PO number"), {
      target: { value: "PO-1" },
    });
    fireEvent.click(button("Save"));
    expect(
      await screen.findByText(/Mailer box: the days have more/),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText("Their PO number"), {
      target: { value: "PO-2" },
    });
    expect(screen.queryByText(/the days have more/)).toBeNull();
  });

  it("forgets a typing error when removing that day", () => {
    show(contactOrder, "CONTACT");
    fireEvent.click(button("Change"));
    const quantities = screen.getAllByLabelText("How many");
    fireEvent.change(quantities[2]!, { target: { value: "abc" } });
    expect(screen.getByText("Type a number.")).toBeVisible();
    expect(button("Save")).toBeDisabled();
    fireEvent.click(button("Remove day 2"));
    expect(screen.queryByText("Type a number.")).toBeNull();
    expect(button("Save")).toBeEnabled();
  });

  it("lets Customer contact open another role's answered question again", async () => {
    const reopen = writes("reopen");
    show(readyOrder, "CONTACT");
    fireEvent.click(screen.getByRole("tab", { name: /Check/ }));
    const answered = within(screen.getByRole("region", { name: "Answered" }));
    fireEvent.click(answered.getAllByRole("button", { name: "Change" })[0]!);
    const card = question("DAY");
    expect(card.getByRole("button", { name: "Keep Fri 15 Jan" })).toBeVisible();
    fireEvent.click(card.getByRole("button", { name: "Ask again" }));
    expect(await only(reopen)).toEqual({
      requestId: expect.any(String),
      orderId: ORDER_ID,
      expectedRevision: 1,
      key: "day:2027-01-13",
    });
  });
});

describe("a new order", () => {
  it("is only for Customer contact", () => {
    render(<NewOrder />, ...codesOf(["PLAN"]));
    expect(
      screen.getByText("Only Customer contact writes a new order"),
    ).toBeVisible();
    expect(mocks.asked.size).toBe(0);
  });

  it("comes from an accepted quotation in one tap", async () => {
    const make = writes("fromQuotation");
    render(
      <MakeOrder quotation={quotation({ status: "ACCEPTED", revision: 7 })} />,
      SALES_PERMISSION.contact,
    );
    fireEvent.click(button("Make the order"));
    expect(await only(make)).toMatchObject({ expectedRevision: 7 });
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(`/sales/orders/${ORDER_ID}`),
    );
  });

  it("does not come from a quotation that is gone", async () => {
    writes("fromQuotation", () => refused("NOT_FOUND"));
    render(
      <MakeOrder quotation={quotation({ status: "ACCEPTED", revision: 7 })} />,
      SALES_PERMISSION.contact,
    );
    fireEvent.click(button("Make the order"));
    expect(
      await screen.findByText("This quotation is not here any more."),
    ).toBeVisible();
  });
});

describe("the list", () => {
  const row = (over: object = {}) => ({
    orderId: ORDER_ID,
    number: "SO-0004",
    status: "CHECK",
    versionNo: 1,
    updatedAt: 0,
    customer: { customerId: "customer-1", name: "Rayong" },
    items: [
      {
        text: "Mailer box",
        unit: "pcs",
        quantity: { units: 12_000, scale: 0 },
      },
    ],
    itemCount: 1,
    open: [{ step: "PLAN", count: 2 }],
    ...over,
  });

  it("asks nothing for somebody without a right, nor for the Cost maker", () => {
    render(<OrderList />, SALES_PERMISSION.cost);
    expect(screen.getByText(en.SalesOrders.noAccessTitle)).toBeVisible();
    expect(mocks.asked.size).toBe(0);
  });

  it("opens what waits, and lets only Customer contact write a new one", () => {
    mocks.answers["sales/ordersReads:waiting"] = {
      orders: [row()],
      more: false,
    };
    mocks.answers["sales/ordersReads:list"] = { orders: [] };
    render(<OrderList />, ...codesOf(["PLAN"]));
    expect(screen.getByRole("link", { name: /Rayong/ })).toHaveAttribute(
      "href",
      `/sales/orders/${ORDER_ID}`,
    );
    expect(screen.getByText("2 to answer")).toBeVisible();
    expect(screen.queryByRole("link", { name: "New order" })).toBeNull();
    cleanup();
    render(<OrderList />, ...codesOf(["CONTACT"]));
    expect(screen.getByRole("link", { name: "New order" })).toBeVisible();
  });

  it("asks for all orders when more waits than it shows, and none twice", () => {
    const other = row({
      orderId: "order-51",
      customer: { customerId: "customer-2", name: "Bang Pu Toys" },
    });
    const shown = (more: boolean) => {
      mocks.answers["sales/ordersReads:waiting"] = { orders: [row()], more };
      mocks.answers["sales/ordersReads:list"] = {
        orders: more ? [row(), other] : [],
      };
      render(<OrderList />, ...codesOf(["PLAN"]));
      const { args } = mocks;
      const found = screen.queryAllByRole("link", { name: /Rayong|Bang Pu/ });
      cleanup();
      return { asked: args["sales/ordersReads:list"], rows: found.length };
    };
    expect(shown(false).asked).not.toHaveProperty("withMine");
    // The one that waits once, and the other in each of the four groups.
    expect(shown(true)).toMatchObject({ asked: { withMine: true }, rows: 5 });
  });

  it("says what a running order waits for", () => {
    const shows = (over: object, step: OrderStep, words: string) => {
      mocks.answers["sales/ordersReads:waiting"] = {
        orders: [row({ status: "RUNNING", open: [], ...over })],
        more: false,
      };
      mocks.answers["sales/ordersReads:list"] = { orders: [] };
      render(<OrderList />, ...codesOf([step]));
      expect(
        within(screen.getByRole("link", { name: /Rayong/ })).getByText(words),
      ).toBeVisible();
      cleanup();
    };
    const open = [
      { step: "PLAN", count: 2 },
      { step: "CONTACT", count: 1 },
    ];
    shows({ open }, "PLAN", "2 to answer");
    shows({ open }, "CONTACT", "Ask when they need it");
    shows({ open }, "PRICE", "Being made");
    shows({ onlyWaits: true }, "CONTACT", "Waits until they need it");
  });

  it("says so when an order is not there", () => {
    show(null, "CONTACT");
    expect(screen.getByText("This order is not here")).toBeVisible();
  });
});

describe("why something is asked", () => {
  it("names the amount for the number the price was made for", () => {
    const [asked] = priceOrder.questions.filter(
      ({ kind }) => kind === "PRICE_DIFFERS",
    );
    show(
      {
        ...priceOrder,
        questions: [
          {
            ...asked!,
            kind: "PRICE_NEEDED",
            price: {
              ourSatang: 0,
              madeFor: { units: 10_000, scale: 0 },
            },
          },
        ],
        offer: {
          ...priceOrder.offer!,
          // No price is known of it, only the sum of the line.
          lines: priceOrder.offer!.lines.map(({ line, netSatang }) => ({
            line,
            netSatang,
            asksPrice: false,
          })),
        },
      },
      "PRICE",
    );
    expect(
      question("PRICE_NEEDED").getByText(
        "For 10,000 pcs it was 0.00 baht. Now they order 12,000 pcs.",
      ),
    ).toBeVisible();
  });

  it("calls a loss a loss, without a minus", () => {
    show(
      { ...priceOrder, costs: [{ line: 1, eachE4: 50_000, extras: [] }] },
      "PRICE",
    );
    expect(
      question("PRICE_DIFFERS").getAllByText(/^loss [\d,.]+, [\d.]+%$/),
    ).not.toHaveLength(0);
  });

  it("says a low price is asked for an item that came in another's place", () => {
    const [low, ...rest] = approverOrder.questions;
    show(
      { ...approverOrder, questions: [{ ...low!, replaced: true }, ...rest] },
      "APPROVE",
    );
    expect(
      question("LOW_PRICE").getByText(/another came in its place/),
    ).toBeVisible();
    // Its profit may be high.
    expect(
      question("LOW_PRICE").getByRole("heading", {
        name: "Is this price all right?",
      }),
    ).toBeVisible();
  });

  it.each([
    [true, /You lowered the limit to 5%.*12% still counts/],
    [false, /Korn lowered the limit to 5%.*12% still counts/],
  ])("says that the limit was lowered, by them: %s", (mine, words) => {
    mocks.answers["sales/settings:get"] = {
      lowPriceBps: 500,
      lowered: { fromBps: 1200, by: "Korn Dee", mine, at: 1 },
    };
    show(approverOrder, "APPROVE");
    expect(question("LOW_PRICE").getByText(words)).toBeVisible();
  });
});

describe("what happened, in words", () => {
  it("has words for a question of no item, a smaller send and another product", () => {
    const event = { versionNo: 1, by: "Nok Dee", at: 9 };
    mocks.answers["sales/ordersReads:history"] = {
      events: [
        { ...event, kind: "ASKED", step: "PRICE", question: "PRICE_DIFFERS" },
        { ...event, kind: "ASKED", step: "PLAN", question: "MAKE" },
        {
          ...event,
          kind: "ASKED",
          step: "PLAN",
          question: "MAKE",
          item: "Lid",
          reason: "NO_PIECES_PER_PALLET",
        },
        {
          ...event,
          kind: "SEND_LESS",
          item: "Mailer box",
          send: { no: 4, quantity: { units: 900, scale: 0 }, on: "2027-01-15" },
        },
        { ...event, kind: "JOBS_CHANGED", item: "Lid", jobs: ["SO-0004-1"] },
      ],
    };
    show({ ...sendingOrder, questions: [] }, "CONTACT");
    for (const words of [
      "Nok Dee asked Fah: a price",
      // Not which of the two it was, as it was both.
      "Nok Dee asked Krit: how to make them",
      "Nok Dee asked Krit: How many Lid go on a pallet?",
      "A truck took more of Mailer box, so the request for Fri 15 Jan is now 900 pcs",
      "The job makes Lid now",
    ])
      expect(screen.getByText(words)).toBeVisible();
  });
});

describe("the page itself", () => {
  it("heads every question at the level under the page's name", () => {
    show(priceOrder, "PRICE");
    expect(
      question("PRICE_DIFFERS").getByRole("heading", { level: 2 }),
    ).toBeVisible();
  });

  it("brings the buttons of a box for words above the bar", () => {
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    show(sentOrder, "CONTACT");
    fireEvent.click(button("They said no"));
    expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  it("adds up what has no day to one number", () => {
    const [line] = contactOrder.lines;
    const undated = (no: number, units: number) => ({
      no,
      quantity: { units, scale: 0 },
    });
    show(
      {
        ...contactOrder,
        lines: [
          {
            ...line!,
            deliveries: [
              line!.deliveries[0]!,
              undated(3, 3000),
              undated(4, 1000),
            ],
          },
        ],
      },
      "CONTACT",
    );
    expect(screen.getByText(/4,000 with no day yet/)).toBeVisible();
    expect(
      screen.queryByText(/3,000 with no day|1,000 with no day/),
    ).toBeNull();
    expect(screen.getByText("4,000 pcs, no day said")).toBeVisible();
  });

  it("says how many an order waits for, not that they were asked", () => {
    show(contactOrder, "CONTACT");
    expect(screen.getByText("Waits for 2 roles")).toBeVisible();
  });

  it("has one button to print after confirming", () => {
    show(sentOrder, "CONTACT");
    expect(
      screen.getAllByRole("button", { name: /Print or save as PDF/ }),
    ).toHaveLength(1);
  });
});
