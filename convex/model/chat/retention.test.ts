import { describe, expect, it } from "vitest";

import { CHAT_RETENTION_MS, replyMonth } from "./retention";

describe("chat retention rules", () => {
  it("keeps text 30 days", () => {
    expect(CHAT_RETENTION_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it("counts replies by calendar month in Bangkok time", () => {
    expect(replyMonth(Date.UTC(2026, 10, 30, 16, 59, 59, 999))).toBe("2026-11");
    expect(replyMonth(Date.UTC(2026, 10, 30, 17))).toBe("2026-12");
    expect(replyMonth(Date.UTC(2026, 11, 31, 17))).toBe("2027-01");
  });
});
