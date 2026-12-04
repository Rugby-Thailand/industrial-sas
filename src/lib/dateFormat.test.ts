import { describe, expect, it } from "vitest";

import * as hrFormat from "@/features/hr/format";
import {
  businessDateIn,
  formatBusinessDate,
  formatDateTime,
  formatTime,
} from "@/lib/dateFormat";

describe("shared calendar and clock display formatting", () => {
  it("formats civil business dates in English (Gregorian) and Thai (Buddhist Era) without timezone drift", () => {
    expect(formatBusinessDate("2026-10-09", "en")).toBe("9 October 2026");
    expect(
      formatBusinessDate("2026-10-09", "en", { weekday: true, short: true }),
    ).toBe("Fri, 9 Oct 2026");
    expect(formatBusinessDate("2026-10-09", "en", { monthOnly: true })).toBe(
      "October 2026",
    );

    expect(formatBusinessDate("2026-10-09", "th")).toBe("9 ตุลาคม 2569");
    expect(formatBusinessDate("2026-10-09", "th", { short: true })).toBe(
      "9 ต.ค. 2569",
    );
    expect(formatBusinessDate("2026-10-09", "th", { weekday: true })).toContain(
      "2569",
    );

    // Non-ISO input passes through untouched.
    expect(formatBusinessDate("not-a-date", "en")).toBe("not-a-date");
  });

  it("formats instants in the supplied organization timezone", () => {
    const instant = Date.UTC(2026, 9, 9, 1, 30, 0); // 08:30 Asia/Bangkok
    expect(formatTime(undefined, "en", "Asia/Bangkok")).toBe("");
    expect(formatTime(instant, "en", "Asia/Bangkok")).toBe("08:30");
    expect(formatTime(instant, "th", "Asia/Bangkok")).toBe("08:30");
    expect(formatDateTime(undefined, "en", "Asia/Bangkok")).toBe("");
    expect(formatDateTime(instant, "en", "Asia/Bangkok")).toContain("08:30");
    expect(businessDateIn(Date.UTC(2026, 9, 8, 18, 0, 0), "Asia/Bangkok")).toBe(
      "2026-10-09",
    );
  });

  it("keeps HR feature format re-exports bound to the shared owner", () => {
    expect(hrFormat.formatBusinessDate).toBe(formatBusinessDate);
    expect(hrFormat.formatTime).toBe(formatTime);
    expect(hrFormat.formatDateTime).toBe(formatDateTime);
    expect(hrFormat.businessDateIn).toBe(businessDateIn);
  });
});
