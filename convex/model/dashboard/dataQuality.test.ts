import { describe, expect, it } from "vitest";
import { jobQuality, palletQuality, type QualityScan } from "./dataQuality";

const scan = (extra: Partial<QualityScan> = {}): QualityScan => ({
  mapped: false,
  source: "MANUAL",
  ...extra,
});

describe("jobQuality", () => {
  it("splits delivery dates by status and counts matched locations and kept AI reads", () => {
    expect(
      jobQuality([
        scan({ deliveryDateStatus: "OK", mapped: true, source: "AI" }),
        scan({ deliveryDateStatus: "OK", source: "AI", correctedAt: 5 }),
        scan({ deliveryDateStatus: "UNREADABLE", mapped: true }),
        scan({ deliveryDateStatus: "MISSING", source: "BARCODE" }),
        // Saved before ticket dates were read.
        scan(),
      ]),
    ).toEqual({
      total: 5,
      dates: { readable: 2, unreadable: 1, missing: 1, notRead: 1 },
      located: 2,
      aiRead: 2,
      aiAccepted: 1,
    });
  });

  it("counts nothing without jobs", () => {
    expect(jobQuality([])).toMatchObject({ total: 0, located: 0, aiRead: 0 });
  });
});

describe("palletQuality", () => {
  it("counts a pallet as measured only with a length, width and height", () => {
    expect(
      palletQuality([
        { lengthMm: 1200, widthMm: 1000, heightMm: 900 },
        { lengthMm: 1200, widthMm: 1000 },
        { lengthMm: 0, widthMm: 1000, heightMm: 900 },
        {},
      ]),
    ).toEqual({ total: 4, measured: 1 });
  });
});
