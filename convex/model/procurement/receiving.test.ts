import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { holdingUnits } from "./orders";
import {
  lineOutstanding,
  netShares,
  outstandingUnits,
  receivingStatus,
  routeReceiptLine,
  splitOutstanding,
  splitReversal,
  type AllocationReceipt,
  type Share,
} from "./receiving";

const allocation = (
  id: string,
  orderedUnits: number,
  receivedUnits = 0,
  canceledUnits = 0,
): AllocationReceipt => ({ id, orderedUnits, receivedUnits, canceledUnits });

describe("receipt and cancellation splits", () => {
  it("fills the first source first and cancels from the last", () => {
    const line = [allocation("a", 40), allocation("b", 20)];
    expect(splitOutstanding(line, 50, "FIRST")).toEqual([
      { allocationId: "a", units: 40 },
      { allocationId: "b", units: 10 },
    ]);
    expect(splitOutstanding(line, 30, "LAST")).toEqual([
      { allocationId: "b", units: 20 },
      { allocationId: "a", units: 10 },
    ]);
    expect(splitOutstanding(line, 61, "FIRST")).toBeNull();
    expect(splitOutstanding(line, 0, "FIRST")).toBeNull();
    expect(
      splitOutstanding(
        [allocation("a", 40, 30, 10), allocation("b", 20)],
        21,
        "FIRST",
      ),
    ).toBeNull();
  });

  it("reverses a receipt's net shares latest first", () => {
    const net = netShares([
      [
        { allocationId: "a", units: 40 },
        { allocationId: "b", units: 10 },
      ],
      [{ allocationId: "b", units: -4 }],
    ]);
    expect(net).toEqual([
      { allocationId: "a", units: 40 },
      { allocationId: "b", units: 6 },
    ]);
    expect(splitReversal(net, 10)).toEqual([
      { allocationId: "b", units: -6 },
      { allocationId: "a", units: -4 },
    ]);
    expect(splitReversal(net, 47)).toBeNull();
  });

  it("reverses the latest booking even when it revisits an earlier allocation", () => {
    const original = [
      { allocationId: "a", units: 5 },
      { allocationId: "b", units: 3 },
    ];
    const adjustment = [{ allocationId: "a", units: 2 }];
    const first = splitReversal(netShares([original, adjustment]), 3)!;
    expect(first).toEqual([
      { allocationId: "a", units: -2 },
      { allocationId: "b", units: -1 },
    ]);
    const remaining = netShares([original, adjustment, first]);
    expect(splitReversal(remaining, 7)).toEqual([
      { allocationId: "b", units: -2 },
      { allocationId: "a", units: -5 },
    ]);
    expect(splitReversal(remaining, 8)).toBeNull();
  });

  it("no longer withholds canceled outstanding units from buyers", () => {
    expect(
      holdingUnits({
        status: "ACTIVE",
        draftUnits: 30,
        orderedUnits: 60,
        canceledUnits: 30,
      }),
    ).toBe(30);
  });
});

describe("receiving progress", () => {
  const line = (issuedUnits: number, acceptedUnits = 0, canceledUnits = 0) => ({
    issuedUnits,
    acceptedUnits,
    canceledUnits,
  });

  it("awaits, progresses, closes and reopens", () => {
    const status = (
      lines: ReturnType<typeof line>[],
      openExceptions = 0,
      amendmentPending = false,
    ) => receivingStatus({ lines, openExceptions, amendmentPending });
    expect(status([line(60)])).toBe("AWAITING");
    expect(status([line(60, 30)])).toBe("PARTIAL");
    expect(status([line(60, 30, 30)])).toBe("CLOSED");
    expect(status([line(60, 0, 60)])).toBe("CLOSED");
    // An unresolved exception or amendment holds a zero balance open.
    expect(status([line(60, 60)], 1)).toBe("PARTIAL");
    expect(status([line(60, 60)], 0, true)).toBe("PARTIAL");
    expect(lineOutstanding(line(60, 20, 10))).toBe(30);
  });
});

describe("routing a received line", () => {
  const open = { outstandingUnits: 30, reductionPending: false };

  it("counts accepted units within the balance and holds damage for review", () => {
    expect(
      routeReceiptLine(
        { acceptedUnits: 25, exceptionUnits: 5, exceptionReason: "DAMAGED" },
        open,
      ),
    ).toEqual({
      ok: true,
      value: { accepted: 25, exceptions: [{ reason: "DAMAGED", units: 5 }] },
    });
    expect(routeReceiptLine({ acceptedUnits: 31 }, open)).toEqual({
      ok: false,
      error: "OVER_RECEIPT",
    });
  });

  it("refuses unreadable input and accepts a whole service only", () => {
    for (const line of [
      { acceptedUnits: 0 },
      { acceptedUnits: -1 },
      { acceptedUnits: 1.5 },
      { acceptedUnits: 1, exceptionUnits: 1 },
      { acceptedUnits: 1, exceptionReason: "EXCESS" as const },
      {
        acceptedUnits: 1,
        exceptionUnits: 1,
        exceptionReason: "AMENDMENT_PENDING" as const,
      },
      { acceptedUnits: 29, service: true },
    ])
      expect(routeReceiptLine(line, open)).toEqual({
        ok: false,
        error: "FIELD_INVALID",
      });
    expect(
      routeReceiptLine({ acceptedUnits: 30, service: true }, open),
    ).toEqual({ ok: true, value: { accepted: 30, exceptions: [] } });
  });

  it("holds a receipt against a pending reduction for review", () => {
    expect(
      routeReceiptLine(
        { acceptedUnits: 40, exceptionUnits: 2, exceptionReason: "WRONG_ITEM" },
        { outstandingUnits: 30, reductionPending: true },
      ),
    ).toEqual({
      ok: true,
      value: {
        accepted: 0,
        exceptions: [
          { reason: "AMENDMENT_PENDING", units: 40 },
          { reason: "WRONG_ITEM", units: 2 },
        ],
      },
    });
  });
});

type Operation =
  | { readonly kind: "receive"; readonly units: number }
  | { readonly kind: "cancel"; readonly units: number }
  | {
      readonly kind: "reverse";
      readonly receipt: number;
      readonly units: number;
    };

describe("receipt conservation", () => {
  it("keeps accepted + canceled + outstanding equal to issued, and corrections net out", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 50 }), {
          minLength: 1,
          maxLength: 3,
        }),
        fc.array(
          fc.oneof(
            fc.record({
              kind: fc.constant("receive" as const),
              units: fc.integer({ min: 1, max: 60 }),
            }),
            fc.record({
              kind: fc.constant("cancel" as const),
              units: fc.integer({ min: 1, max: 60 }),
            }),
            fc.record({
              kind: fc.constant("reverse" as const),
              receipt: fc.nat(10),
              units: fc.integer({ min: 1, max: 60 }),
            }),
          ),
          { maxLength: 25 },
        ),
        (ordered, operations: Operation[]) => {
          let allocations = ordered.map((units, index) =>
            allocation(`a${index}`, units),
          );
          const receipts: Share[][][] = [];
          const book = (
            shares: readonly Share[],
            field: "receivedUnits" | "canceledUnits",
          ) => {
            allocations = allocations.map((row) => {
              const share = shares.find((item) => item.allocationId === row.id);
              return share
                ? { ...row, [field]: row[field] + share.units }
                : row;
            });
          };
          for (const operation of operations) {
            if (operation.kind === "reverse") {
              const events = receipts[operation.receipt];
              if (events === undefined) continue;
              const split = splitReversal(netShares(events), operation.units);
              if (split === null) continue;
              events.push([...split]);
              book(split, "receivedUnits");
              continue;
            }
            const split = splitOutstanding(
              allocations,
              operation.units,
              operation.kind === "receive" ? "FIRST" : "LAST",
            );
            if (split === null) continue;
            if (operation.kind === "receive") receipts.push([[...split]]);
            book(
              split,
              operation.kind === "receive" ? "receivedUnits" : "canceledUnits",
            );
          }
          for (const row of allocations) {
            expect(row.receivedUnits).toBeGreaterThanOrEqual(0);
            expect(outstandingUnits(row)).toBeGreaterThanOrEqual(0);
            expect(
              row.receivedUnits + row.canceledUnits + outstandingUnits(row),
            ).toBe(row.orderedUnits);
          }
          const accepted = allocations.reduce(
            (sum, row) => sum + row.receivedUnits,
            0,
          );
          const booked = receipts
            .flat(2)
            .reduce((sum, share) => sum + share.units, 0);
          expect(booked).toBe(accepted);
        },
      ),
    );
  });
});
