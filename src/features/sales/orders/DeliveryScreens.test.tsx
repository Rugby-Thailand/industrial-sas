/** The deliveries of an order: the days, what follows, and what is sent. */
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
  contactOrder,
  followDelivery,
  followLine,
  ORDER_ID,
  plannerOrder,
  readyOrder,
  runningFollow,
  runningOrder,
  sentOrder,
  type Follow,
  type Order,
} from "@tests/fixtures/order";
import { chooseOption } from "@tests/fixtures/select-control";

import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import {
  ORDER_STEP_PERMISSION,
  type OrderStep,
} from "../../../../convex/model/sales/orders";
import { ReminderSetting } from "../ReminderSetting";
import { orderWrites } from "./orderApi";
import { OrderList } from "./OrderList";
import { OrderScreen } from "./OrderScreen";

const mocks = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  asked: [] as { name: string; args: unknown }[],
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
    mocks.asked.push({ name, args });
    return name in mocks.answers
      ? { status: "success", data: { ok: true, value: mocks.answers[name] } }
      : { status: "pending" };
  },
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/sales/orders",
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));

const GET = "sales/ordersReads:get";
const FOLLOW = "sales/ordersFollow:get";
const STOCK = "sales/ordersFollow:stock";
const PLACES = "sales/ordersFollow:places";

const codesOf = (steps: readonly OrderStep[]) =>
  steps.map((step) => ORDER_STEP_PERMISSION[step]);
const render = (page: React.ReactNode, ...steps: OrderStep[]) =>
  renderWithIntl(
    <EffectiveGrantsProvider
      value={{ ready: true, grantedCodes: codesOf(steps) }}
    >
      {page}
    </EffectiveGrantsProvider>,
    { locale: "en", preserveProviders: true },
  );
function show(order: Order, ...steps: OrderStep[]) {
  mocks.answers[GET] = order;
  return render(<OrderScreen orderId={ORDER_ID} />, ...steps);
}
function follow(
  over: Partial<Follow> | null = null,
  steps: readonly OrderStep[] = ["CONTACT"],
  order: Order = runningOrder,
) {
  mocks.answers[FOLLOW] = { ...runningFollow, ...over };
  return show(order, ...steps);
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const noButton = (name: string | RegExp) =>
  expect(screen.queryByRole("button", { name })).toBeNull();
const tab = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("tab", { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const line = () => within(screen.getByTestId("follow-line"));
const dialog = () => within(screen.getByRole("dialog"));
const choice = (name: string | RegExp) => screen.getByRole("radio", { name });

const saved = (over: object = {}) => ({
  ok: true,
  requestId: "r",
  value: {
    ok: true,
    replayed: false,
    orderId: ORDER_ID,
    revision: 3,
    answers: 5,
    status: "RUNNING",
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
  answer: (args: Record<string, unknown>) => unknown = () => saved(),
) {
  const write = vi.fn(async (args: Record<string, unknown>) => answer(args));
  registerTestMutation(orderWrites[name], write);
  return write;
}
const sent = async (write: ReturnType<typeof writes>, times = 1) => {
  await waitFor(() => expect(write).toHaveBeenCalledTimes(times));
  return write.mock.calls[times - 1]![0];
};

beforeEach(() => {
  // A Monday. Only the clock's date is fixed; timers run as always.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-04T05:00:00Z"));
  mocks.asked.length = 0;
  mocks.answers = {
    "sales/ordersReads:people": [
      { step: "CONTACT", names: ["Nok Dee"], more: false },
      { step: "PRICE", names: ["Fah Dee"], more: false },
      { step: "PLAN", names: ["Krit Dee"], more: false },
    ],
    "sales/ordersReads:history": { events: [] },
    "sales/ordersReads:products": { products: [], more: false },
    "sales/ordersReads:known": [],
    "sales/reads:logo": null,
    [STOCK]: [],
    [PLACES]: [],
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the days of each item", () => {
  const made: Order = {
    ...contactOrder,
    lines: [
      {
        ...contactOrder.lines[0]!,
        productId: "p1" as NonNullable<Order["lines"][number]["productId"]>,
      },
    ],
  };
  const open = (order: Order = made) => {
    const view = show(order, "CONTACT");
    tab("Deliveries");
    return view;
  };
  const savedLine = async (save: ReturnType<typeof writes>) => {
    fireEvent.click(button("Save"));
    const args = await sent(save);
    return (args.lines as { deliveries: object[]; whenNeeded?: true }[])[0]!;
  };

  it("shows what has a day and never fills one in", async () => {
    const save = writes("save");
    open();
    expect(screen.getByLabelText("Day 1")).toHaveValue("2027-01-13");
    expect(screen.getByLabelText("Day 2")).toHaveValue("");
    expect(screen.getByText("4,000 without a day")).toBeVisible();
    // The day that is agreed is another one than they asked for.
    expect(screen.getByText("We have Fri 15 Jan")).toBeVisible();
    // The row without a day is where it is given.
    noButton(/Give a day|Split/);
    type("Pieces of day 2", "1000");
    type("Day 2", "2027-01-20");
    fireEvent.click(button("Give a day"));
    expect(screen.getByLabelText("Day 3")).toHaveValue("");
    // It takes what waits; only the day is left to say.
    expect(screen.getByLabelText("Pieces of day 3")).toHaveValue("3,000");
    expect((await savedLine(save)).deliveries).toEqual([
      expect.objectContaining({ wantedOn: "2027-01-13", place: "Dock 2" }),
      {
        no: 3,
        quantity: { units: 1000, scale: 0 },
        wantedOn: "2027-01-20",
      },
    ]);
  });

  it("can wait until they need it, and be made only then", async () => {
    const save = writes("save");
    open();
    const make = () => screen.getByRole("switch", { name: /Make them now/ });
    expect(make()).toBeChecked();
    fireEvent.click(choice("Later"));
    expect(screen.queryByLabelText("Day 1")).toBeNull();
    fireEvent.click(make());
    expect(screen.getByText(/12,000 made later/)).toBeVisible();
    const out = await savedLine(save);
    expect(out.whenNeeded).toBe(true);
    // Nothing was said of any day, so no delivery is sent at all.
    expect(out.deliveries).toEqual([]);
  });

  it("gives the days back when Later was a slip", () => {
    open();
    fireEvent.click(choice("Later"));
    fireEvent.click(choice("On a day"));
    expect(screen.getByLabelText("Day 1")).toHaveValue("2027-01-13");
  });

  it("fills every month in one tap", async () => {
    const save = writes("save");
    open({
      ...made,
      lines: [
        {
          ...made.lines[0]!,
          quantity: { units: 30_000, scale: 0 },
          later: { units: 22_000, scale: 0 },
          deliveries: [made.lines[0]!.deliveries[0]!],
        },
      ],
    });
    fireEvent.click(button("8,000 every month"));
    expect((await savedLine(save)).deliveries).toMatchObject([
      { wantedOn: "2027-01-13", quantity: { units: 8000 } },
      { wantedOn: "2027-02-13", quantity: { units: 8000 }, place: "Dock 2" },
      { wantedOn: "2027-03-13", quantity: { units: 8000 } },
      { wantedOn: "2027-04-13", quantity: { units: 6000 } },
    ]);
  });

  it("takes a place of the customer", async () => {
    mocks.answers[PLACES] = [
      { siteId: "site-1", name: "Gate 4", address: "Rayong" },
    ];
    const save = writes("save");
    open();
    chooseOption("Where day 2 goes", "Gate 4");
    expect((await savedLine(save)).deliveries[1]).toMatchObject({
      siteId: "site-1",
      place: "Gate 4",
    });
  });

  it("shows what is free, and uses it only when somebody says so", async () => {
    mocks.answers[STOCK] = [{ productId: "p1", pieces: 5000, more: false }];
    const save = writes("save");
    open();
    expect(screen.getByText("5,000 pcs free in stock")).toBeVisible();
    fireEvent.click(button("Take 5,000 from stock"));
    // All that is free is taken, so no other delivery is offered any.
    noButton(/^Take /);
    expect(screen.getByText(/5,000 from stock/)).toBeVisible();
    expect((await savedLine(save)).deliveries[0]).toMatchObject({
      fromStock: { units: 5000, scale: 0 },
    });
  });

  it("keeps the stock field while another number is typed, and drops it when left empty", async () => {
    mocks.answers[STOCK] = [{ productId: "p1", pieces: 5000, more: false }];
    const save = writes("save");
    open();
    const clear = () => {
      fireEvent.click(button("Take 5,000 from stock"));
      const field = screen.getByLabelText("Pieces from stock");
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: "" } });
      expect(field).toBeVisible();
      expect(field).toHaveValue("");
      return field;
    };
    fireEvent.blur(clear());
    expect(screen.queryByLabelText("Pieces from stock")).toBeNull();

    const field = clear();
    fireEvent.change(field, { target: { value: "2000" } });
    fireEvent.blur(field);
    expect(field).toHaveValue("2,000");
    expect((await savedLine(save)).deliveries[0]).toMatchObject({
      fromStock: { units: 2000, scale: 0 },
    });
  });

  it("says at least so many when not all of the stock was read", () => {
    mocks.answers[STOCK] = [{ productId: "p1", pieces: 5000, more: true }];
    open();
    expect(screen.getByText("At least 5,000 pcs free in stock")).toBeVisible();
    expect(screen.queryByText(/^Only .* are free/)).toBeNull();
  });

  it("is only read by the Planner, with no price and no places asked", () => {
    const { container } = show(plannerOrder, "PLAN");
    tab("Deliveries");
    expect(screen.getByText("Fri 15 Jan")).toBeVisible();
    expect(screen.getByText("Dock 2")).toBeVisible();
    expect(screen.getByText(/4,000 without a day/)).toBeVisible();
    expect(container.querySelector("input")).toBeNull();
    noButton(/Give a day|Split|Take|Save/);
    expect(container.textContent).not.toMatch(/price|baht|paper|\d\.\d\d/i);
    for (const { name } of mocks.asked)
      expect([STOCK, PLACES]).not.toContain(name);
  });
});

describe("when they pay", () => {
  const parts: Order = {
    ...readyOrder,
    offer: { ...readyOrder.offer!, paysSuggested: "EACH" },
  };

  it("is suggested, can be changed, and goes with the confirm", async () => {
    const confirm = writes("confirm");
    show(parts, "CONTACT");
    expect(choice("With each delivery")).toBeChecked();
    fireEvent.click(choice("Once, with the order"));
    fireEvent.click(button("Confirm, I send the email"));
    expect(await sent(confirm)).toMatchObject({ pays: "ORDER" });
  });

  it("is no choice for an order that goes at once", () => {
    show(readyOrder, "CONTACT");
    expect(screen.queryByText("When do they pay?")).toBeNull();
  });

  it("is read afterwards", () => {
    show(
      { ...sentOrder, offer: { ...sentOrder.offer!, pays: "EACH" } },
      "CONTACT",
    );
    expect(screen.getByText("Billed with each delivery.")).toBeVisible();
  });
});

describe("stock that is less than was chosen", () => {
  const short = (args: Record<string, unknown>) =>
    args.makeMissing
      ? saved()
      : refused("STOCK_IS_LESS", {
          field: "lines.0.deliveries.0.fromStock",
          numbers: { wanted: 8000, left: 6500 },
        });

  it.each([
    ["confirm", readyOrder, "Confirm, I send the email"],
    ["agree", sentOrder, "They agreed"],
    ["startAnyway", sentOrder, "Start before they agreed"],
  ] as const)(
    "shows the numbers at %s, and makes the rest only when told",
    async (name, order, tap) => {
      const write = writes(name, short);
      show(order, "CONTACT");
      fireEvent.click(button(tap));
      expect(
        await screen.findByText(
          /Mailer box: 8,000 pieces were to come from stock, and 6,500 are free/,
        ),
      ).toBeVisible();
      expect(await sent(write)).not.toHaveProperty("makeMissing");
      // It is not sent again by itself.
      expect(write).toHaveBeenCalledTimes(1);
      fireEvent.click(button("Make the missing ones"));
      expect(await sent(write, 2)).toMatchObject({ makeMissing: true });
      expect(write.mock.calls[1]![0].requestId).not.toBe(
        write.mock.calls[0]![0].requestId,
      );
    },
  );

  it("can be put right on the deliveries instead", async () => {
    writes("confirm", short);
    show(readyOrder, "CONTACT");
    fireEvent.click(button("Confirm, I send the email"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Change the deliveries" }),
    );
    expect(
      screen.getByRole("tab", { name: "Deliveries", selected: true }),
    ).toBeVisible();
  });
});

describe("following a running order", () => {
  it.each([
    [{ state: "WAITING" }, "Not ready"],
    [{ state: "PACKED", here: 2400 }, "2,400 packed"],
    [{ state: "PACKED", here: 0, left: 2000 }, "2,000 sent"],
    [{ state: "HERE", here: 8000 }, "Ready here"],
    [{ state: "HERE", here: 5000, left: 3000 }, "3,000 sent"],
    [{ state: "LEFT", left: 8000 }, "On the way"],
    [{ state: "ARRIVED", left: 8000, arrived: 8000 }, "Arrived"],
    [{ state: "NO_DAY" }, "No day"],
    [{ state: "ASKED" }, "Waits for Krit"],
  ] as const)("says how far a delivery is: %o", (delivery, words) => {
    follow({
      lines: [followLine({ deliveries: [followDelivery(delivery)] })],
    });
    expect(line().getByText(words)).toBeVisible();
  });

  it("never tags a partly sent delivery with nothing waiting as 0 packed", () => {
    follow({
      lines: [
        followLine({
          deliveries: [
            followDelivery({ state: "PACKED", here: 0, left: 2000 }),
          ],
        }),
      ],
    });
    expect(line().getByText("2,000 sent")).toBeVisible();
    expect(line().queryByText("0 packed")).toBeNull();
  });

  it("tells what is short, moved, from stock, and not of this order", () => {
    const job = {
      jobId: "job-1" as Order["jobs"][number]["jobId"],
      warehouseId: "w1" as Order["jobs"][number]["warehouseId"],
      number: "SO-0004-1",
      deliveryOn: "2027-01-18",
      status: "OPEN" as const,
      cancelled: false,
      ordered: 8000,
      here: 0,
      left: 0,
    };
    follow({
      more: true,
      lines: [
        followLine({
          left: 500,
          deliveries: [
            followDelivery({
              wantedOn: "2027-01-12",
              short: 600,
              jobs: [job],
              shipments: [
                {
                  shipmentId:
                    "s1" as Follow["lines"][number]["deliveries"][number]["shipments"][number]["shipmentId"],
                  number: "SH-0007",
                  leavesOn: "2027-01-13",
                  status: "PLANNED",
                  here: 100,
                  left: 0,
                },
              ],
            }),
          ],
          otherJobs: [{ ...job, number: "IMP-77" }],
        }),
      ],
    });
    for (const words of [
      "500 of 12,000 pcs sent",
      "They asked for Tue 12 Jan",
      "Job SO-0004-1 now says Mon 18 Jan",
      "From stock, shipment SH-0007",
      /600 pcs have no job and no stock now/,
      /Not of this order: job IMP-77/,
    ])
      expect(line().getByText(words)).toBeVisible();
    expect(screen.getByText(/More may have arrived/)).toBeVisible();
  });

  it("gives the Planner the numbers and days, and nothing to send", () => {
    const { container } = follow(null, ["PLAN"], {
      ...plannerOrder,
      status: "RUNNING",
      questions: [],
    });
    expect(line().getByText("Wed 13 Jan, 8,000 pcs")).toBeVisible();
    expect(line().getByText("4,000 pcs without a day")).toBeVisible();
    noButton(/Send some|I asked them|Keep until|Take back/);
    expect(container.textContent).not.toMatch(/price|baht|paper|\d\.\d\d/i);
  });

  const sentLater = followLine({
    deliveries: [
      followDelivery({
        kind: "SEND",
        no: 4,
        pieces: 3000,
        mayTakeBack: true,
      }),
    ],
  });

  it("takes back what was sent while nothing of it left", async () => {
    const takeBack = writes("takeBack");
    follow({ lines: [sentLater] });
    fireEvent.click(button("Take back"));
    expect(await sent(takeBack)).toEqual({
      requestId: expect.any(String),
      orderId: ORDER_ID,
      expectedRevision: 2,
      send: 4,
    });
  });

  it.each([
    ["ALREADY_LEFT", /Some of it left already/],
    ["ON_A_TRUCK", /It is on a truck already/],
    ["WAREHOUSE_NOT_YOURS", /in a warehouse that you cannot open/],
    ["STEP_IS_OVER", /The order went on already/],
    ["NOT_FOUND", /This delivery is not here any more/],
  ])("says why it was not taken back: %s", async (code, words) => {
    writes("takeBack", () => refused(code, { field: "send" }));
    follow({ lines: [sentLater] });
    fireEvent.click(button("Take back"));
    expect(await line().findByText(words)).toBeVisible();
  });
});

describe("boxes that are kept for them", () => {
  const ready = (over: object = {}) =>
    followLine({
      waits: {
        pieces: 4000,
        here: 4000,
        toMake: 0,
        jobs: [],
        ready: {
          since: Date.parse("2026-12-01T03:00:00Z"),
          remindAt: Date.parse("2026-12-31T03:00:00Z"),
          due: true,
          ...over,
        },
      },
    });
  const due = () => follow({ lines: [ready()] });

  it("ask to be asked about, and are quiet again in one tap", async () => {
    const keep = writes("keep");
    due();
    expect(line().getByText(/4,000 pcs have been ready since/)).toBeVisible();
    fireEvent.click(button("I asked them"));
    expect(await sent(keep)).toEqual({
      requestId: expect.any(String),
      orderId: ORDER_ID,
      expectedRevision: 2,
      line: 1,
    });
  });

  it("are kept until a day that they said", async () => {
    const keep = writes("keep");
    due();
    fireEvent.click(button("Keep until a day"));
    expect(dialog().getByRole("button", { name: "Keep" })).toBeDisabled();
    type("Keep until", "2027-02-01");
    fireEvent.click(dialog().getByRole("button", { name: "Keep" }));
    expect(await sent(keep)).toMatchObject({ until: "2027-02-01", line: 1 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("sends the opening revision when keeping until a day after another save", async () => {
    const keep = writes("keep");
    const view = due();
    fireEvent.click(button("Keep until a day"));
    type("Keep until", "2027-02-01");
    mocks.answers[GET] = {
      ...runningOrder,
      revision: runningOrder.revision + 1,
    };
    view.rerender(
      <EffectiveGrantsProvider
        value={{ ready: true, grantedCodes: codesOf(["CONTACT"]) }}
      >
        <OrderScreen orderId={ORDER_ID} />
      </EffectiveGrantsProvider>,
    );
    fireEvent.click(dialog().getByRole("button", { name: "Keep" }));
    expect(await sent(keep)).toMatchObject({
      until: "2027-02-01",
      expectedRevision: runningOrder.revision,
    });
  });

  it.each([
    [
      "FIELD_INVALID",
      { field: "until" },
      /choose a day after today, at most two years ahead/,
    ],
    ["NOTHING_KEPT", {}, /Nothing of Mailer box is ready and waiting now/],
    ["VERSION_CONFLICT", { changedBy: "Mai Dee" }, /Mai Dee/],
  ])("keep what was typed after %s", async (code, over, words) => {
    writes("keep", () => refused(code, over));
    due();
    fireEvent.click(button("Keep until a day"));
    type("Keep until", "2027-02-01");
    fireEvent.click(dialog().getByRole("button", { name: "Keep" }));
    expect(await dialog().findByText(words)).toBeVisible();
    expect(screen.getByLabelText("Keep until")).toHaveValue("2027-02-01");
  });

  it("say until when, and are quiet before their time", () => {
    follow({ lines: [ready({ due: false, until: "2027-02-01" })] });
    expect(line().getByText("Kept until Mon 1 Feb")).toBeVisible();
    expect(line().queryByText(/Ask them when/)).toBeNull();
  });
});

describe("sending some of what waits", () => {
  const here = (pieces: number) =>
    followLine({
      waits: { pieces: 4000, here: pieces, toMake: 4000 - pieces, jobs: [] },
    });
  const open = (pieces = 0) => {
    follow({ lines: [here(pieces)] });
    fireEvent.click(button("Send some"));
  };
  const submit = (name: string | RegExp = /^Send /) =>
    fireEvent.click(dialog().getByRole("button", { name }));

  it("opens filled in: all that waits, two weeks on when it is not made", async () => {
    const send = writes("send");
    open();
    expect(screen.getByLabelText("How many")).toHaveValue("4,000");
    expect(screen.getByLabelText("On")).toHaveValue("2027-01-18");
    expect(dialog().getByText(/Krit says if this day/)).toBeVisible();
    submit("Send 4,000");
    expect(await sent(send)).toEqual({
      requestId: expect.any(String),
      orderId: ORDER_ID,
      expectedRevision: 2,
      line: 1,
      quantity: { units: 4000, scale: 0 },
      on: "2027-01-18",
      place: "Dock 2",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("offers two days on when all of it is here", () => {
    open(4000);
    expect(screen.getByLabelText("On")).toHaveValue("2027-01-06");
    expect(dialog().getByText("It is ready for that day.")).toBeVisible();
    // What is kept for them goes first, so stock is no choice.
    expect(dialog().queryByRole("radio", { name: /^Stock/ })).toBeNull();
  });

  it("offers stock of which not all was read as at least so many", () => {
    mocks.answers[STOCK] = [{ productId: "p1", pieces: 5000, more: true }];
    open();
    expect(choice("Stock (at least 5,000)")).toBeVisible();
  });

  it("can come from stock, when somebody says so", async () => {
    mocks.answers[STOCK] = [{ productId: "p1", pieces: 5000, more: false }];
    const send = writes("send");
    open();
    fireEvent.click(choice("Stock (5,000)"));
    type("How many", "1500");
    submit("Send 1,500");
    expect(await sent(send)).toMatchObject({
      fromStock: true,
      quantity: { units: 1500, scale: 0 },
    });
  });

  it.each([
    [
      "MORE_THAN_WAITS",
      { numbers: { wanted: 5000, left: 4000 } },
      /4,000 pieces still wait, and this is 5,000/,
    ],
    [
      "KEPT_ARE_HERE",
      { numbers: { wanted: 3000, left: 1000 } },
      /Of these 3,000, 1,000 may come from other stock/,
    ],
    [
      "STOCK_IS_LESS",
      { numbers: { wanted: 3000, left: 200 } },
      /3,000 pieces were to come from stock, and 200 are free/,
    ],
    ["TOO_MANY_PALLETS", {}, /too many pallets from stock at once/],
    ["ON_A_TRUCK", { field: "quantity" }, /is on a truck now/],
    ["TOO_MANY_DELIVERIES", {}, /cannot take more days/],
    ["WAREHOUSE_NOT_YOURS", {}, /warehouse that you cannot open/],
    [
      "JOB_NOT_POSSIBLE",
      { field: "line", reason: "JOB_CUSTOMER_NEEDED" },
      /the customer is archived, so no new job can be made/,
    ],
    ["FIELD_INVALID", { field: "on" }, /choose a day from today/],
    ["FIELD_INVALID", { field: "quantity" }, /number of pieces cannot be used/],
    ["FIELD_INVALID", { field: "siteId" }, /this place cannot be used/],
  ])(
    "keeps what was typed and says why after %s",
    async (code, over, words) => {
      writes("send", () => refused(code, over));
      open();
      type("How many", "3000");
      submit();
      expect(await dialog().findByText(words)).toBeVisible();
      expect(screen.getByLabelText("How many")).toHaveValue("3000");
    },
  );

  it.each([
    ["Send some", "How many", "1200"],
    ["Keep until a day", "Keep until", "2027-02-01"],
  ])("asks before closing %s drops what is typed", async (tap, label, text) => {
    mocks.answers[FOLLOW] = {
      ...runningFollow,
      lines: [
        followLine({
          waits: {
            pieces: 4000,
            here: 4000,
            toMake: 0,
            jobs: [],
            ready: { since: 0, remindAt: 0, due: true },
          },
        }),
      ],
    };
    mocks.answers[GET] = runningOrder;
    render(
      <NavigationGuardProvider>
        <OrderScreen orderId={ORDER_ID} />
      </NavigationGuardProvider>,
      "CONTACT",
    );
    fireEvent.click(button(tap));
    type(label, text);
    fireEvent.click(
      dialog().getAllByRole("button", { name: "Cancel" }).at(-1)!,
    );
    expect(await screen.findByText("Discard changes?")).toBeVisible();
    fireEvent.click(button("Keep editing"));
    await waitFor(() =>
      expect(screen.queryByText("Discard changes?")).toBeNull(),
    );
    expect(screen.getByLabelText(label)).toHaveValue(text);
  });

  it("sends once for two taps", async () => {
    let finish = (_: unknown) => {};
    const send = writes(
      "send",
      () => new Promise((resolve) => (finish = resolve)),
    );
    open();
    submit();
    submit(/Saving|^Send /);
    await sent(send);
    expect(send).toHaveBeenCalledTimes(1);
    finish(saved());
  });

  it("sends the opening revision when another send landed meanwhile", async () => {
    const send = writes("send");
    const view = follow({ lines: [here(0)] });
    fireEvent.click(button("Send some"));
    mocks.answers[GET] = {
      ...runningOrder,
      revision: runningOrder.revision + 1,
    };
    view.rerender(
      <EffectiveGrantsProvider
        value={{ ready: true, grantedCodes: codesOf(["CONTACT"]) }}
      >
        <OrderScreen orderId={ORDER_ID} />
      </EffectiveGrantsProvider>,
    );
    submit("Send 4,000");
    expect(await sent(send)).toMatchObject({
      expectedRevision: runningOrder.revision,
    });
  });

  it("closes for good when nothing waits any more instead of reopening later", async () => {
    const view = follow({ lines: [here(0)] });
    fireEvent.click(button("Send some"));
    expect(screen.getByRole("dialog")).toBeVisible();
    const rerender = () =>
      view.rerender(
        <EffectiveGrantsProvider
          value={{ ready: true, grantedCodes: codesOf(["CONTACT"]) }}
        >
          <OrderScreen orderId={ORDER_ID} />
        </EffectiveGrantsProvider>,
      );
    const { waits: _, ...allSent } = followLine();
    mocks.answers[FOLLOW] = { ...runningFollow, lines: [allSent] };
    rerender();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // When pieces wait again later, it must stay closed.
    mocks.answers[FOLLOW] = { ...runningFollow, lines: [here(0)] };
    rerender();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the list of running orders", () => {
  it("keeps the orders that only wait apart", () => {
    mocks.answers["sales/ordersReads:waiting"] = { orders: [], more: false };
    mocks.answers["sales/ordersReads:list"] = {
      orders: [
        {
          orderId: ORDER_ID,
          number: "SO-0004",
          status: "RUNNING",
          versionNo: 1,
          updatedAt: 0,
          customer: { customerId: "customer-1", name: "Rayong" },
          items: [],
          itemCount: 0,
          open: [],
          onlyWaits: true,
        },
      ],
    };
    render(<OrderList />, "PLAN");
    expect(
      screen.getByText("Bought, waiting until they need them"),
    ).toBeVisible();
    const running = mocks.asked
      .filter(({ name }) => name === "sales/ordersReads:list")
      .map(({ args }) => args as { group: string; onlyWaits?: boolean })
      .filter(({ group }) => group === "RUNNING")
      .map(({ onlyWaits }) => onlyWaits);
    expect(new Set(running)).toEqual(new Set([true, false]));
  });
});

describe("the days of the reminder", () => {
  const answer = (written: boolean, code?: string) => ({
    ok: true,
    value: written
      ? { written, documentId: "s1", replayed: false }
      : { written, error: { code } },
  });
  const open = () => {
    mocks.answers["sales/settings:reminder"] = { remindDays: 30, version: 4 };
    render(<ReminderSetting />, "CONTACT");
    expect(
      screen.getByText("Kept boxes come back to you after 30 days"),
    ).toBeVisible();
    fireEvent.click(button("Change"));
  };

  it("are changed with the version that was seen", async () => {
    const save = writes("saveReminder", () => answer(true));
    open();
    type("Days", "14");
    fireEvent.click(dialog().getByRole("button", { name: "Save" }));
    expect(await sent(save)).toEqual({
      requestId: expect.any(String),
      remindDays: 14,
      expectedVersion: 4,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it.each(["0", "366", "2.5", "a"])("cannot be %s", (text) => {
    open();
    type("Days", text);
    expect(screen.getByText("Type whole days from 1 to 365.")).toBeVisible();
    expect(dialog().getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("say when another sales setting was saved first", async () => {
    writes("saveReminder", () => answer(false, "VERSION_CONFLICT"));
    open();
    type("Days", "14");
    fireEvent.click(dialog().getByRole("button", { name: "Save" }));
    expect(
      await dialog().findByText(/A sales setting was saved just now/),
    ).toBeVisible();
    expect(screen.getByLabelText("Days")).toHaveValue("14");
  });
});

describe("what came back and what is made another", () => {
  it.each([
    [
      { state: "ARRIVED", left: 8000, arrived: 8000, returned: 8000 },
      "Arrived",
    ],
    [{ state: "LEFT", left: 8000, returned: 8000 }, "On the way"],
  ] as const)(
    "is where a delivery is when all came back: %o",
    (over, words) => {
      follow({ lines: [followLine({ deliveries: [followDelivery(over)] })] });
      expect(line().getByText("8,000 came back")).toBeVisible();
      expect(line().queryByText(words)).toBeNull();
    },
  );

  it("is said under the delivery and the item when some came back", () => {
    const part = {
      state: "ARRIVED",
      left: 8000,
      arrived: 8000,
      returned: 200,
    } as const;
    follow({
      lines: [
        followLine({ returned: 200, deliveries: [followDelivery(part)] }),
      ],
    });
    expect(line().getByText("Arrived")).toBeVisible();
    expect(line().getAllByText("200 came back")).toHaveLength(2);
  });

  it("names the product that a job makes now", () => {
    follow({
      lines: [
        followLine({
          otherJobs: [
            {
              jobId: "job-9" as Order["jobs"][number]["jobId"],
              warehouseId: "w1" as Order["jobs"][number]["warehouseId"],
              number: "SO-0004-9",
              deliveryOn: null,
              status: "OPEN",
              cancelled: false,
              ordered: 100,
              here: 0,
              left: 0,
              otherProduct: { name: "Lid" },
            } as never,
          ],
        }),
      ],
    });
    expect(line().getByText("Job SO-0004-9 makes Lid now")).toBeVisible();
  });
});

describe("focus after a step that takes its button away", () => {
  it("goes to the page under the tabs", async () => {
    writes("takeBack");
    follow({
      lines: [
        followLine({
          deliveries: [
            followDelivery({ kind: "SEND", no: 4, mayTakeBack: true }),
          ],
        }),
      ],
    });
    const back = button("Take back");
    back.focus();
    back.blur();
    fireEvent.click(back);
    await waitFor(() => expect(screen.getByRole("tabpanel")).toHaveFocus());
  });
});
