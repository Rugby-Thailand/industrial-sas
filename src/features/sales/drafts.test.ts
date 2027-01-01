/** What a draft starts with, and what it sends. */
import { describe, expect, it } from "vitest";
import { LINE_ID, pricedOffer, quotation } from "@tests/fixtures/quotation";

import {
  addQuantity,
  costArgs,
  costDraftOf,
  missingInCost,
  newCostLine,
  setCostEach,
} from "./costDraft";
import {
  costLineTaken,
  newPriceLine,
  priceDraftOf,
  priceNeeds,
  priceSums,
} from "./priceDraft";
import { setPays, type PriceLine } from "./priceLine";
import { EMPTY_REQUEST, requestArgs, requestDraftOf } from "./requestDraft";

describe("the request", () => {
  it("leaves out every field nobody filled in", () => {
    expect(
      requestArgs({ ...EMPTY_REQUEST, what: "Box", conditions: " " }),
    ).toEqual({ what: "Box" });
    const full = {
      what: "Box",
      quantities: "500",
      hopedSatang: 400,
      neededOn: "2027-02-01",
      conditions: "Dry",
      cameBy: "LINE" as const,
    };
    expect(requestArgs(requestDraftOf(full))).toEqual(full);
  });
});

describe("the cost", () => {
  it("starts with the quantities the customer asked for", () => {
    const { lines } = costDraftOf(quotation({ lines: [], costs: [] }));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      text: "Mailer box",
      quantities: [{ units: 8000 }, { units: 12_000 }],
    });
  });

  it("follows the last typed cost until a quantity has its own", () => {
    const two = addQuantity(newCostLine("Box", [{ units: 500, scale: 0 }]));
    const first = setCostEach(two, 0, 70_000);
    expect(first.eachE4).toEqual([70_000, 70_000]);
    const own = setCostEach(first, 1, 60_000);
    expect(setCostEach(own, 0, 80_000).eachE4).toEqual([80_000, 60_000]);
  });

  it("names the first thing in the way", () => {
    const line = newCostLine("Box", [{ units: 500, scale: 0 }]);
    expect(missingInCost({ lines: [line] }, false)).toBeNull();
    expect(missingInCost({ lines: [line] }, true)?.code).toBe("COST_MISSING");
    expect(missingInCost({ lines: [{ ...line, text: " " }] }, false)).toEqual({
      code: "TEXT_MISSING",
      line: 0,
    });
    const extra = { name: "", amountE4: 5, per: "ONCE" as const };
    expect(
      missingInCost({ lines: [{ ...line, extras: [extra] }] }, false)?.code,
    ).toBe("EXTRA_NAME_MISSING");
  });

  it("starts with the saved note, and sends none when it is empty", () => {
    const draft = costDraftOf(
      quotation({ costNote: { text: "Board\nis up", by: "B", mine: true } }),
    );
    expect(costArgs(draft).note).toBe("Board\nis up");
    expect(costArgs({ ...draft, note: " \n" })).not.toHaveProperty("note");
  });

  it("sends a saved line back under its own ID", () => {
    const one = quotation({ offer: pricedOffer });
    expect(costArgs(costDraftOf(one)).lines).toEqual([
      {
        lineId: LINE_ID,
        kind: "PRODUCT",
        text: "Mailer box",
        unit: "ใบ",
        quantities: one.lines[0]!.quantities,
        eachE4: [37_720, 34_440],
        extras: [],
      },
    ]);
  });
});

describe("what a price needs before it goes on", () => {
  const LIMIT = 1_000;
  const one = quotation({ offer: pricedOffer });
  const draft = priceDraftOf(one, { limitBps: LIMIT });
  const at = (eachSatang: number, line: PriceLine = draft.lines[0]!) => {
    const next = setPays(line, eachSatang);
    if (!next.ok) throw new Error(next.problem);
    return next.value;
  };
  const needs = (lines: readonly PriceLine[], taken = false) => {
    const typed = { ...draft, lines };
    return priceNeeds(typed, priceSums(typed, LIMIT), taken);
  };
  const without = { ...draft, lines: [at(500, newPriceLine("Box", "ใบ"))] };

  it("is a yes under the limit, and says when it loses", () => {
    const nothing = { under: false, replaced: false, loses: false };
    expect(needs([at(100_000)])).toEqual(nothing);
    expect(needs([at(1)])).toEqual({ ...nothing, under: true, loses: true });
  });

  it("is nothing while a line has no price yet", () => {
    expect(needs([at(1), newPriceLine("Plate", "งาน")], true)).toEqual({
      under: false,
      replaced: false,
      loses: false,
    });
  });

  it("is a yes when a line of the Cost maker was replaced", () => {
    expect(costLineTaken(one, draft, new Set(["PRICE"]))).toBe(false);
    expect(costLineTaken(one, without, new Set(["PRICE"]))).toBe(true);
    // Their own line is theirs to take out.
    expect(costLineTaken(one, without, new Set(["PRICE", "COST"]))).toBe(false);
    expect(needs(without.lines, true).replaced).toBe(true);
    expect(needs(without.lines, false).replaced).toBe(false);
  });
});
