import { describe, expect, it } from "vitest";

import {
  CARRIER_LIMITS,
  carrierPage,
  carriersProblem,
  sameCarriers,
  usualDelivery,
  type Carrier,
} from "./carriers";

const chai: Carrier = {
  ...{ id: "chai", name: "Chai Express", hours: 24 },
  page: "https://track.example.com/parcel/{number}?lang=th",
};

describe("the page of a company", () => {
  it("has the number in it, and nothing else of what was typed", () => {
    expect(carrierPage(chai.page, "CE 12/07?x=1#a&b")).toBe(
      "https://track.example.com/parcel/CE%2012%2F07%3Fx%3D1%23a%26b?lang=th",
    );
    expect(
      carrierPage("https://example.com/?a={number}&b={number}", "$&1"),
    ).toBe("https://example.com/?a=%24%261&b=%24%261");
  });

  it("waits for the number only when the address needs it", () => {
    expect(carrierPage(chai.page, undefined)).toBeNull();
    expect(carrierPage("https://example.com", undefined)).toBe(
      "https://example.com/",
    );
    expect(carrierPage(undefined, "CE1")).toBeNull();
  });

  it.each([
    "http://example.com/{number}",
    "javascript:alert(1)//{number}",
    "https://{number}.example.com/",
    "https://example.com{number}",
    "https://user:secret@example.com/",
    "https://example.com\\@other.example/",
    "https://local/{number}",
    "https://example.com/a b",
    "example.com/{number}",
    "https://",
    "//example.com",
  ])("is never opened at %s", (page) => {
    expect(carrierPage(page, "1")).toBeNull();
    expect(carriersProblem([{ ...chai, page }])).toBe("CARRIER_PAGE");
  });
});

describe("the companies of a warehouse", () => {
  const other: Carrier = { id: "own", name: "Our own driver" };

  it("can be none, or several with one that is the usual", () => {
    expect(carriersProblem([])).toBeNull();
    expect(carriersProblem([{ ...chai, usual: true }, other])).toBeNull();
  });

  it.each([
    ["CARRIERS_COUNT", [chai, { ...other, id: chai.id }]],
    [
      "CARRIERS_COUNT",
      [
        { ...chai, usual: true as const },
        { ...other, usual: true as const },
      ],
    ],
    [
      "CARRIERS_COUNT",
      Array.from({ length: CARRIER_LIMITS.carriers + 1 }, (_, i) => ({
        ...{ id: `${i}`, name: `${i}` },
      })),
    ],
    ["CARRIER_NAME", [{ ...chai, name: " " }]],
    ["CARRIER_NAME", [chai, { ...other, name: " chai EXPRESS" }]],
    ["CARRIER_HOURS", [{ ...chai, hours: 0 }]],
    ["CARRIER_HOURS", [{ ...chai, hours: 1.5 }]],
    ["CARRIER_HOURS", [{ ...chai, hours: CARRIER_LIMITS.hours + 1 }]],
  ])("says %s", (code, carriers) => {
    expect(carriersProblem(carriers)).toBe(code);
  });

  it("are the same only when everything is", () => {
    expect(sameCarriers([chai], [{ ...chai }])).toBe(true);
    for (const less of ["page", "hours", "usual"] as const) {
      const full: Carrier = { ...chai, usual: true };
      const { [less]: _, ...rest } = full;
      expect(sameCarriers([full], [rest])).toBe(false);
    }
  });
});

describe("a truck that leaves", () => {
  it("gets the usual company and the time it usually takes", () => {
    const usual: Carrier = { ...chai, usual: true };
    expect(usualDelivery([usual], 1_000)).toEqual({
      carrier: { id: "chai", name: "Chai Express" },
      expectedAt: 1_000 + 24 * 60 * 60 * 1000,
    });
    const { hours: _, ...noHours } = usual;
    expect(usualDelivery([noHours], 1_000)).toEqual({
      carrier: { id: "chai", name: "Chai Express" },
    });
    expect(usualDelivery([chai], 1_000)).toEqual({});
  });
});
