import { describe, expect, it } from "vitest";

import {
  readStagedBreakdown,
  type StagedBreakdownSource,
} from "./stagedBreakdown";

const ok = (value: unknown) => ({ ok: true, requestId: "q", value });
const scope = {
  from: "2026-10-01",
  to: "2026-10-02",
  expectedTimezone: "Asia/Bangkok",
};

describe("staged breakdown read", () => {
  it("stops as failed, never exact, when Convex cut a page short", async () => {
    const calls: string[] = [];
    const source = {
      page: async () => {
        calls.push("page");
        return ok({ error: "PAGE_INCOMPLETE" });
      },
      revisions: async () => {
        calls.push("revisions");
        return ok({ revisions: [0], verifiedAt: 1 });
      },
    } as unknown as StagedBreakdownSource;
    expect(await readStagedBreakdown(source, scope, 1, () => true)).toEqual({
      kind: "FAILED",
    });
    expect(calls).toEqual(["page"]);
  });

  it("refuses a revision answer for a different number of days", async () => {
    const source = {
      page: async () =>
        ok({
          timezone: "Asia/Bangkok",
          utcDay: 1,
          revision: 0,
          rows: [],
          continueCursor: null,
        }),
      revisions: async () => ok({ revisions: [0, 0], verifiedAt: 1 }),
    } as unknown as StagedBreakdownSource;
    expect(await readStagedBreakdown(source, scope, 1, () => true)).toEqual({
      kind: "FAILED",
    });
  });

  it("stops without a result once the read is no longer current", async () => {
    let live = true;
    const source = {
      page: async () => {
        live = false;
        return ok({
          timezone: "Asia/Bangkok",
          utcDay: 1,
          revision: 0,
          rows: [],
          continueCursor: null,
        });
      },
      revisions: async () => ok({ revisions: [0], verifiedAt: 1 }),
    } as unknown as StagedBreakdownSource;
    expect(await readStagedBreakdown(source, scope, 1, () => live)).toEqual({
      kind: "CANCELLED",
    });
  });
});
