/** What somebody types of an order, and what of it is sent. */
import { describe, expect, it } from "vitest";
import { contactOrder } from "@tests/fixtures/order";

import type { Id } from "../../../../convex/_generated/dataModel";
import {
  EMPTY_ORDER,
  missingInOrder,
  newDay,
  newLine,
  orderArgs,
  orderDraftOf,
  withoutDay,
  type LineDraft,
} from "./orderDraft";

const boxes = (over: Partial<LineDraft> = {}): LineDraft => ({
  ...newLine({ text: "Tray" }),
  quantity: { units: 6000, scale: 0 },
  ...over,
});
const sent = (line: LineDraft) =>
  orderArgs({ ...EMPTY_ORDER, lines: [line] }).lines[0]!;
const [rest] = boxes().days as [LineDraft["days"][number]];

describe("the days of an item", () => {
  it("sends no day at all when they did not say one", () => {
    expect(sent(boxes()).deliveries).toEqual([]);
    expect(sent(boxes())).not.toHaveProperty("theirSatang");
  });

  it("gives the one day all pieces, also when their number changes", () => {
    const line = boxes({ days: [{ ...rest, wantedOn: "2027-01-13" }] });
    expect(sent(line).deliveries).toEqual([
      { quantity: { units: 6000, scale: 0 }, wantedOn: "2027-01-13" },
    ]);
    expect(
      sent({ ...line, quantity: { units: 9000, scale: 0 } }).deliveries[0]
        ?.quantity,
    ).toEqual({ units: 9000, scale: 0 });
  });

  it("splits only what was typed, and says what is left without a day", () => {
    const second = { ...newDay({ units: 2000, scale: 0 }) };
    const line = boxes({
      days: [{ ...rest, wantedOn: "2027-01-13" }, second],
    });
    expect(sent(line).deliveries).toEqual([
      { quantity: { units: 4000, scale: 0 }, wantedOn: "2027-01-13" },
    ]);
    const only = boxes({
      days: [{ ...second, wantedOn: "2027-01-13" }, newDay(null)],
    });
    expect(withoutDay(only)).toEqual({ units: 4000, scale: 0 });
  });
});

describe("what the page of the deliveries chose", () => {
  const order = {
    ...contactOrder,
    lines: contactOrder.lines.map((line) => ({
      ...line,
      whenNeeded: true as const,
      deliveries: line.deliveries.map((one) => ({
        ...one,
        siteId: "site-1" as Id<"customerSites">,
        fromStock: { units: 3000, scale: 0 },
      })),
    })),
  };
  const line = orderDraftOf(order).lines[0]!;

  it("is sent again as it was when somebody only changes the order", () => {
    expect(sent(line)).toMatchObject({
      whenNeeded: true,
      deliveries: [
        { no: 2, siteId: "site-1", fromStock: { units: 3000, scale: 0 } },
        { no: 3, siteId: "site-1", fromStock: { units: 3000, scale: 0 } },
      ],
    });
  });

  it("never takes more from stock than goes that day", () => {
    const fewer = { units: 1000, scale: 0 };
    const [first, second] = line.days;
    expect(
      sent({ ...line, days: [{ ...first!, quantity: fewer }, second!] })
        .deliveries[0]?.fromStock,
    ).toEqual(fewer);
  });

  it("goes away with an item that we do not make", () => {
    const text = sent({ ...line, kind: "TEXT" });
    expect(text).not.toHaveProperty("whenNeeded");
    expect(text.deliveries[0]).not.toHaveProperty("fromStock");
  });
});

describe("what is missing", () => {
  const missing = (line: LineDraft) =>
    missingInOrder({ ...EMPTY_ORDER, lines: [line] })?.code ?? null;
  it.each([
    ["TEXT_MISSING", boxes({ text: " " })],
    ["QUANTITY_MISSING", boxes({ quantity: null })],
    ["UNIT_MISSING", boxes({ unit: "" })],
    [
      "DAY_QUANTITY_MISSING",
      boxes({ days: [rest, { ...newDay(null), wantedOn: "2027-01-13" }] }),
    ],
    ["MORE_THAN_ORDERED", boxes({ days: [newDay({ units: 7000, scale: 0 })] })],
    [null, boxes()],
  ])("is %s", (code, line) => {
    expect(missing(line)).toBe(code);
  });
  it("is an item when there is none", () => {
    expect(missingInOrder(EMPTY_ORDER)?.code).toBe("LINE_MISSING");
  });
});

it("sends a saved order back as it came, with the numbers that keep the answers", () => {
  expect(orderArgs(orderDraftOf(contactOrder))).toEqual({
    poNumber: "PO-7782",
    cameBy: "EMAIL",
    said: "Call Khun Dao",
    lines: [
      {
        no: 1,
        kind: "PRODUCT",
        text: "Mailer box\n260 × 180 × 60 mm",
        unit: "pcs",
        quantity: { units: 12_000, scale: 0 },
        theirSatang: 400,
        deliveries: [
          {
            no: 2,
            quantity: { units: 8000, scale: 0 },
            wantedOn: "2027-01-13",
            place: "Dock 2",
          },
        ],
      },
    ],
  });
});
