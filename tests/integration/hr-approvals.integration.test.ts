import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as leave from "../../convex/hr/leave";
import * as review from "../../convex/hr/review";
import * as self from "../../convex/hr/self";
import type { ConvexTenantWorld } from "../fixtures/convex-tenant-world";
import {
  call,
  EMPLOYEE,
  fixture,
  result,
  rid,
  submit,
  written,
} from "../fixtures/hr-leave-world";

/**
 * UX-028: one Approvals list holds pending leave, cancellation requests,
 * pending time corrections and other open days, filterable by type, site
 * and employee, reusing each queue's own authorization and bounds.
 */
async function readAll(world: ConvexTenantWorld, args: object = {}) {
  const pages: any[][] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 20; guard += 1) {
    let scanCursor: string | undefined;
    let page: any;
    for (let scans = 0; scans < 20; scans += 1) {
      page = result(
        await call(world, review.approvalsPage, {
          ...args,
          ...(cursor ? { cursor } : {}),
          ...(scanCursor ? { scanCursor } : {}),
        }),
      );
      if (page.ok === false || page.status !== "scanning") break;
      scanCursor = page.scanCursor;
    }
    if (page.ok === false) return page;
    expect(page.status).toBe("ready");
    pages.push(page.page);
    if (page.isDone) break;
    cursor = page.continueCursor;
  }
  return pages;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-12T03:00:00Z"));
});
afterEach(() => vi.useRealTimers());

async function seed(world: ConvexTenantWorld) {
  const later = await submit(world, "ANNUAL", "2026-10-20");
  const sooner = await submit(world, "SICK", "2026-10-13");
  const approved = await submit(world, "ANNUAL", "2026-10-27");
  written(
    await call(world, leave.decide, {
      requestId: rid(),
      leaveRequestId: approved,
      expectedVersion: 1,
      decision: "APPROVE",
    }),
  );
  written(
    await call(
      world,
      leave.cancel,
      { requestId: rid(), leaveRequestId: approved, expectedVersion: 2 },
      EMPLOYEE,
    ),
  );
  written(
    await call(
      world,
      self.submitCorrection,
      {
        requestId: rid(),
        businessDate: "2026-10-09",
        start: { minute: 510, nextDay: false },
        end: { minute: 1050, nextDay: false },
        reason: "Forgot to clock in and out",
      },
      EMPLOYEE,
    ),
  );
  return { later, sooner, approved };
}
const range = { from: "2026-10-05", to: "2026-10-09" };

describe("approvals inbox", () => {
  it("lists leave, cancellations and then open days as one paged list", async () => {
    const { world } = await fixture();
    const { later, sooner, approved } = await seed(world);
    const pages: any[][] = await readAll(world, range);
    const rows = pages.flat();
    expect(
      rows.map((row: any) => [row.kind, row._id ?? row.employeeCode]),
    ).toEqual([
      ["LEAVE", sooner],
      ["LEAVE", later],
      ["CANCELLATION", approved],
      ["DAYS", "EMP1"],
    ]);
    // A page never mixes sources.
    for (const page of pages)
      expect(new Set(page.map((row: any) => row.kind === "DAYS")).size).toBe(1);
    const days = rows
      .at(-1)!
      .items.map((item: any) => [item.businessDate, item.issue]);
    expect(days).toEqual([
      ["2026-10-09", "PENDING_CORRECTION"],
      ["2026-10-08", "MISSING_RECORD"],
      ["2026-10-07", "MISSING_RECORD"],
      ["2026-10-06", "MISSING_RECORD"],
      ["2026-10-05", "MISSING_RECORD"],
    ]);
  });

  it("narrows to one type", async () => {
    const { world } = await fixture();
    const { later, sooner, approved } = await seed(world);
    const ids = async (type: string) =>
      (await readAll(world, { ...range, type }))
        .flat()
        .map((row: any) => row._id ?? row.employeeCode);
    expect(await ids("LEAVE")).toEqual([sooner, later]);
    expect(await ids("CANCELLATION")).toEqual([approved]);
    const corrections = (await readAll(world, { ...range, type: "CORRECTION" }))
      .flat()
      .flatMap((row: any) => row.items.map((item: any) => item.issue));
    expect(corrections).toEqual(["PENDING_CORRECTION"]);
    const open = (await readAll(world, { ...range, type: "OPEN_DAY" }))
      .flat()
      .flatMap((row: any) => row.items.map((item: any) => item.issue));
    expect(open).toEqual([
      "MISSING_RECORD",
      "MISSING_RECORD",
      "MISSING_RECORD",
      "MISSING_RECORD",
    ]);
    expect(await readAll(world, { type: "HOLIDAY" })).toEqual({
      ok: false,
      code: "APPROVAL_TYPE_INVALID",
    });
  });

  it("shares the site and search filters and keeps each queue's refusals", async () => {
    const { world } = await fixture();
    await seed(world);
    expect(
      (await readAll(world, { ...range, search: "nobody" })).flat(),
    ).toEqual([]);
    expect(
      (
        await readAll(world, {
          ...range,
          warehouseId: world.warehouses.bravoA,
        })
      ).flat(),
    ).toEqual([]);
    expect(
      await readAll(world, { ...range, warehouseId: world.warehouses.deltaA }),
    ).toEqual({ ok: false, code: "SITE_UNAVAILABLE" });
    expect(
      await readAll(world, { from: "2026-09-01", to: "2026-10-09" }),
    ).toEqual({ ok: false, code: "RANGE_TOO_LARGE" });
    // A cursor from another source set or a forged one restarts the list.
    expect(
      result(
        await call(world, review.approvalsPage, {
          type: "LEAVE",
          cursor: JSON.stringify({ s: "days", c: "" }),
        }),
      ),
    ).toMatchObject({ status: "reset", page: [] });
    expect(await call(world, review.approvalsPage, {}, EMPLOYEE)).toMatchObject(
      { ok: false, denial: { code: "AUTHORIZATION_DENIED" } },
    );
  });

  it("calls the registered query, so argument validator drift fails", async () => {
    const { world } = await fixture();
    await seed(world);
    // The arguments Approvals sends, including its clock refresh.
    expect(
      (await readAll(world, { type: "LEAVE", clockRefresh: 1 })).flat(),
    ).toHaveLength(2);
    await expect(
      call(world, review.approvalsPage, { clockRefreshed: 1 }),
    ).rejects.toThrow(/clockRefreshed/);
  });
});
