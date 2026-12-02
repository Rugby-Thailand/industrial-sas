import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  applyHoldings,
  compareEnvelope,
  groupSources,
  holdingUnits,
  nextOrderAction,
  openUnits,
  orderNumber,
  priceLine,
  type AllocationQuantities,
  type DemandBalance,
} from "./orders";

const demand = (approvedUnits: number, heldUnits = 0): DemandBalance => ({
  approvedUnits,
  canceledUnits: 0,
  heldUnits,
});

describe("allocation balances", () => {
  it("splits 100 approved units into orders of 60 and 40 and refuses a 101st", () => {
    const lines = new Map([["d1", demand(100)]]);
    const first = applyHoldings(lines, [
      { demandId: "d1", before: 0, after: 60 },
    ]);
    expect(first).toEqual({ ok: true, value: new Map([["d1", 60]]) });
    const second = applyHoldings(new Map([["d1", demand(100, 60)]]), [
      { demandId: "d1", before: 0, after: 40 },
    ]);
    expect(second).toEqual({ ok: true, value: new Map([["d1", 100]]) });
    expect(openUnits(demand(100, 100))).toBe(0);
    expect(
      applyHoldings(new Map([["d1", demand(100, 100)]]), [
        { demandId: "d1", before: 0, after: 1 },
      ]),
    ).toEqual({ ok: false, error: { demandId: "d1" } });
  });

  it("checks every change before applying any, including repeated lines", () => {
    const lines = new Map([
      ["d1", demand(10)],
      ["d2", demand(10)],
    ]);
    expect(
      applyHoldings(lines, [
        { demandId: "d1", before: 0, after: 6 },
        { demandId: "d1", before: 0, after: 5 },
      ]),
    ).toEqual({ ok: false, error: { demandId: "d1" } });
    expect(
      applyHoldings(lines, [{ demandId: "missing", before: 0, after: 1 }]),
    ).toMatchObject({ ok: false });
    expect(
      applyHoldings(lines, [{ demandId: "d2", before: 0, after: -1 }]),
    ).toMatchObject({ ok: false });
  });

  it("holds max(draft, ordered) while active and nothing once released", () => {
    const issued: AllocationQuantities = {
      status: "ACTIVE",
      draftUnits: 60,
      orderedUnits: 60,
    };
    // A pending reduction keeps the issued 60 until it is sent.
    expect(holdingUnits({ ...issued, draftUnits: 40 })).toBe(60);
    // A pending increase reserves the extra now.
    expect(holdingUnits({ ...issued, draftUnits: 70 })).toBe(70);
    expect(holdingUnits({ ...issued, status: "RELEASED" })).toBe(0);
  });

  it("never allocates beyond approved demand and releases each draft exactly once", () => {
    type Step =
      | { kind: "reserve"; units: number }
      | { kind: "cancel"; index: number }
      | { kind: "issue"; index: number };
    const step: fc.Arbitrary<Step> = fc.oneof(
      fc.record({
        kind: fc.constant("reserve" as const),
        units: fc.integer({ min: 1, max: 60 }),
      }),
      fc.record({
        kind: fc.constant("cancel" as const),
        index: fc.nat(20),
      }),
      fc.record({ kind: fc.constant("issue" as const), index: fc.nat(20) }),
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 200 }),
        fc.array(step, { maxLength: 40 }),
        (approvedUnits, steps) => {
          let balance = demand(approvedUnits);
          const allocations: {
            status: "ACTIVE" | "RELEASED";
            draftUnits: number;
            orderedUnits: number;
          }[] = [];
          const apply = (before: number, after: number) => {
            const result = applyHoldings(new Map([["d", balance]]), [
              { demandId: "d", before, after },
            ]);
            if (result.ok)
              balance = { ...balance, heldUnits: result.value.get("d")! };
            return result.ok;
          };
          for (const next of steps) {
            if (next.kind === "reserve") {
              const open = openUnits(balance);
              const accepted = apply(0, next.units);
              expect(accepted).toBe(next.units <= open);
              if (accepted)
                allocations.push({
                  status: "ACTIVE",
                  draftUnits: next.units,
                  orderedUnits: 0,
                });
              continue;
            }
            const allocation = allocations[next.index];
            if (allocation === undefined || allocation.status !== "ACTIVE")
              continue;
            if (next.kind === "issue") {
              expect(
                apply(holdingUnits(allocation), allocation.draftUnits),
              ).toBe(true);
              allocation.orderedUnits = allocation.draftUnits;
            } else if (allocation.orderedUnits === 0) {
              // Cancel a never-issued draft: release once, then it holds nothing.
              expect(apply(holdingUnits(allocation), 0)).toBe(true);
              allocation.status = "RELEASED";
            }
          }
          const held = allocations.reduce(
            (sum, allocation) => sum + holdingUnits(allocation),
            0,
          );
          expect(balance.heldUnits).toBe(held);
          expect(held).toBeLessThanOrEqual(approvedUnits);
          expect(openUnits(balance)).toBe(approvedUnits - held);
        },
      ),
    );
  });
});

describe("order pricing and the approval envelope", () => {
  it("prices a line after discount, then tax, rounding half up once each", () => {
    expect(
      priceLine({
        quantityUnits: 2500,
        quantityScale: 3,
        unitPriceMinor: 1999,
        discountBasisPoints: 1000,
        taxRateBasisPoints: 700,
      }),
    ).toEqual({ netMinor: 4498, taxMinor: 315, amountMinor: 4813 });
    expect(
      priceLine({
        quantityUnits: 1,
        quantityScale: 0,
        unitPriceMinor: 100,
        discountBasisPoints: 10_001,
        taxRateBasisPoints: 0,
      }),
    ).toBeNull();
    expect(
      priceLine({
        quantityUnits: 0,
        quantityScale: 0,
        unitPriceMinor: 100,
        discountBasisPoints: 0,
        taxRateBasisPoints: 0,
      }),
    ).toBeNull();
  });

  it("compares the aggregate commitment of split orders exactly against the approved envelope", () => {
    const approved = [
      { quantityUnits: 1000, quantityScale: 1, unitPriceMinor: 333 },
    ];
    // 60 + 40 at the approved price is exactly the envelope, without rounding drift.
    expect(
      compareEnvelope(approved, [
        {
          proposed: [
            { quantityUnits: 600, quantityScale: 1, unitPriceMinor: 333 },
          ],
        },
        {
          proposed: [
            { quantityUnits: 400, quantityScale: 1, unitPriceMinor: 333 },
          ],
        },
      ]),
    ).toEqual({ approvedMinor: 33300, committedMinor: 33300, exceeded: false });
    // A dearer first order fits until the second one pushes the total over.
    expect(
      compareEnvelope(approved, [
        {
          proposed: [
            { quantityUnits: 600, quantityScale: 1, unitPriceMinor: 400 },
          ],
        },
      ]).exceeded,
    ).toBe(false);
    expect(
      compareEnvelope(approved, [
        {
          proposed: [
            { quantityUnits: 600, quantityScale: 1, unitPriceMinor: 400 },
          ],
        },
        {
          proposed: [
            { quantityUnits: 400, quantityScale: 1, unitPriceMinor: 333 },
          ],
        },
      ]).exceeded,
    ).toBe(true);
    // A discount brings a higher list price back within the envelope.
    expect(
      compareEnvelope(approved, [
        {
          proposed: [
            {
              quantityUnits: 1000,
              quantityScale: 1,
              unitPriceMinor: 370,
              discountBasisPoints: 1000,
            },
          ],
        },
      ]).exceeded,
    ).toBe(false);
  });

  it("uses the greater complete revision per split order and checks tax before rounding", () => {
    const line = (quantityUnits: number, unitPriceMinor: number) => ({
      quantityUnits,
      quantityScale: 1,
      unitPriceMinor,
    });
    expect(
      compareEnvelope(
        [line(10, 200)],
        [
          {
            proposed: [line(6, 100), line(4, 200)],
            issued: [line(6, 200), line(4, 100)],
          },
        ],
      ),
    ).toEqual({ approvedMinor: 200, committedMinor: 160, exceeded: false });
    expect(
      compareEnvelope(
        [line(10, 1)],
        [
          {
            proposed: [{ ...line(10, 1), taxRateBasisPoints: 1 }],
          },
        ],
      ),
    ).toEqual({ approvedMinor: 1, committedMinor: 1, exceeded: true });
  });

  it("counts the rounded amount each split order states, so rounding cannot add up past the approval", () => {
    const tenth = (quantityUnits: number) => ({
      quantityUnits,
      quantityScale: 1,
      unitPriceMinor: 1,
    });
    // 1.0 unit at 1 minor unit; each 0.5-unit order states 1 after rounding.
    expect(compareEnvelope([tenth(10)], [{ proposed: [tenth(5)] }])).toEqual({
      approvedMinor: 1,
      committedMinor: 1,
      exceeded: false,
    });
    expect(
      compareEnvelope(
        [tenth(10)],
        [{ proposed: [tenth(5)] }, { proposed: [tenth(5)] }],
      ),
    ).toEqual({ approvedMinor: 1, committedMinor: 2, exceeded: true });
    // One order for the whole approved quantity matches what was approved.
    expect(compareEnvelope([tenth(15)], [{ proposed: [tenth(15)] }])).toEqual({
      approvedMinor: 2,
      committedMinor: 2,
      exceeded: false,
    });
  });

  it("splits a shared line's rounded amount across its requests exactly once", () => {
    // 0.5 + 0.5 units of two requests on one line state 1 minor unit in total.
    const share = (offsetUnits: number) => ({
      quantityUnits: 5,
      quantityScale: 1,
      unitPriceMinor: 1,
      line: { quantityUnits: 10, offsetUnits },
    });
    const first = compareEnvelope([share(0)], [{ proposed: [share(0)] }]);
    const second = compareEnvelope([share(5)], [{ proposed: [share(5)] }]);
    expect(first.committedMinor + second.committedMinor).toBe(1);
    // A source placed outside its line cannot be priced and fails closed.
    expect(
      compareEnvelope(
        [share(0)],
        [
          {
            proposed: [
              { ...share(0), line: { quantityUnits: 4, offsetUnits: 0 } },
            ],
          },
        ],
      ).exceeded,
    ).toBe(true);
  });

  it("merges the same item, unit and precision at the lowest estimate and keeps other units apart", () => {
    const lines = groupSources([
      {
        demandId: "a",
        description: "Gloves",
        unit: "box",
        quantityScale: 0,
        unitPriceMinor: 120,
        quantityUnits: 3,
      },
      {
        demandId: "b",
        description: " gloves ",
        unit: "BOX",
        quantityScale: 0,
        unitPriceMinor: 100,
        quantityUnits: 2,
      },
      {
        demandId: "c",
        description: "Gloves",
        unit: "pair",
        quantityScale: 0,
        unitPriceMinor: 10,
        quantityUnits: 5,
      },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ unit: "box", unitPriceMinor: 100 });
    expect(lines[0]!.sources.map((source) => source.demandId)).toEqual([
      "a",
      "b",
    ]);
    expect(lines[1]!.sources.map((source) => source.demandId)).toEqual(["c"]);
  });

  it("keeps sign-off, dispatch and receipt as distinct next actions", () => {
    const base = {
      status: "ACTIVE" as const,
      revisionStatus: "DRAFT" as const,
      dispatchStatus: "NOT_SENT" as const,
    };
    expect(nextOrderAction(base)).toBe("AUTHORIZE");
    expect(
      nextOrderAction({ ...base, revisionStatus: "REAPPROVAL_REQUIRED" }),
    ).toBe("REAPPROVE");
    expect(nextOrderAction({ ...base, revisionStatus: "AUTHORIZED" })).toBe(
      "SEND",
    );
    expect(
      nextOrderAction({
        ...base,
        revisionStatus: "AUTHORIZED",
        dispatchStatus: "ISSUED",
      }),
    ).toBe("AWAIT_RECEIPT");
    expect(nextOrderAction({ ...base, status: "CANCELED" })).toBe("NONE");
    expect(orderNumber(42)).toBe("PO-000042");
  });

  it("keeps lines separate when automatic merging would inflate any source's rounded approval comparison (PUR-05)", () => {
    // 1.1 kg @ 33.33 THB/kg => 36.663 -> 36.66 each; combined 2.2 kg => 73.326 -> 73.33
    // which would attribute 36.67 (> 36.66) to the first source if merged.
    const twoEleven = groupSources([
      {
        demandId: "d1",
        description: "Solvent",
        unit: "kg",
        quantityScale: 3,
        unitPriceMinor: 3333,
        quantityUnits: 1100,
      },
      {
        demandId: "d2",
        description: "Solvent",
        unit: "kg",
        quantityScale: 3,
        unitPriceMinor: 3333,
        quantityUnits: 1100,
      },
    ]);
    expect(twoEleven).toHaveLength(2);
    expect(twoEleven[0]!.sources.map((s) => s.demandId)).toEqual(["d1"]);
    expect(twoEleven[1]!.sources.map((s) => s.demandId)).toEqual(["d2"]);

    // Control: two 1.2 kg @ 33.33 THB/kg => 39.996 -> 40.00 each; combined 2.4 kg => 79.992 -> 79.99
    // (shares 40.00 and 39.99, both <= 40.00) still merge into one line.
    const preserving = groupSources([
      {
        demandId: "p1",
        description: "Solvent",
        unit: "kg",
        quantityScale: 3,
        unitPriceMinor: 3333,
        quantityUnits: 1200,
      },
      {
        demandId: "p2",
        description: "Solvent",
        unit: "kg",
        quantityScale: 3,
        unitPriceMinor: 3333,
        quantityUnits: 1200,
      },
    ]);
    expect(preserving).toHaveLength(1);
    expect(preserving[0]!.sources.map((s) => s.demandId)).toEqual(["p1", "p2"]);

    // Mixed / partial quantities: 1.1 kg + 1.0 kg @ 33.33 => 2.1 kg => 69.993 -> 69.99
    // shares 36.66 (<= 36.66) and 33.33 (<= 33.33) can merge cleanly while a second 1.1 kg stays separate.
    const mixed = groupSources([
      {
        demandId: "m1",
        description: "Solvent",
        unit: "kg",
        quantityScale: 3,
        unitPriceMinor: 3333,
        quantityUnits: 1100,
      },
      {
        demandId: "m2",
        description: "Solvent",
        unit: "kg",
        quantityScale: 3,
        unitPriceMinor: 3333,
        quantityUnits: 1100,
      },
      {
        demandId: "m3",
        description: "Solvent",
        unit: "kg",
        quantityScale: 3,
        unitPriceMinor: 3333,
        quantityUnits: 1000,
      },
    ]);
    expect(mixed).toHaveLength(2);
    expect(mixed[0]!.sources.map((s) => s.demandId)).toEqual(["m1", "m3"]);
    expect(mixed[1]!.sources.map((s) => s.demandId)).toEqual(["m2"]);
  });
});
