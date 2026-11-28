import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as notifications from "../../convex/hr/notifications";
import * as recovery from "../../convex/hr/recovery";
import type { Id } from "../../convex/_generated/dataModel";
import { HR_WRITE_OPERATIONS } from "../../src/features/hr/hrWriteOperations";
import type { ConvexTenantWorld } from "../fixtures/convex-tenant-world";
import { call, fixture, result, rid, submit } from "../fixtures/hr-leave-world";

/**
 * "Check previous write" must reconcile the exact operation the original
 * command wrote, or the recovery answers OPERATION_INVALID, the UI re-enables
 * the action and a delayed original still commits.
 */
const root = join(__dirname, "../..");
const sources = (dir: string): string[] =>
  readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => readFileSync(join(root, dir, file), "utf8"));
/** Operations each registered HR command passes to `hrCommand`. */
const written = new Set(
  sources("convex/hr").flatMap((source) => [
    ...[...source.matchAll(/operation: "(hr\.[A-Za-z.]+)"/g)].map(
      (match) => match[1]!,
    ),
    // `saveMaster` names its operation after the master table it writes.
    ...(source.includes("operation: `hr.org.${table}.save`")
      ? ["hrDepartments", "hrPositions", "hrPositionLevels"].map(
          (table) => `hr.org.${table}.save`,
        )
      : []),
  ]),
);
/** Operations HR screens name explicitly when they submit a write. */
const explicit = sources("src/features/hr").flatMap((source) =>
  [...source.matchAll(/"(hr\.[A-Za-z]+\.[A-Za-z.]+)",?\s*\)/g)].map(
    (match) => match[1]!,
  ),
);
const operations = [
  ...new Set([...HR_WRITE_OPERATIONS.map(([, name]) => name), ...explicit]),
];
const noticesFor = (world: ConvexTenantWorld, userId: Id<"users">) =>
  world.t.run((ctx) =>
    ctx.db
      .query("hrReviewNotices")
      .withIndex("by_orgId_recipientUserId_createdAt", (q) =>
        q.eq("orgId", world.orgA).eq("recipientUserId", userId),
      )
      .collect(),
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-12T03:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("HR write recovery operations", () => {
  it("finds the explicit announcement operations it checks", () => {
    expect(explicit).toEqual(
      expect.arrayContaining([
        "hr.announcements.saveDraft",
        "hr.announcements.archive",
      ]),
    );
  });

  it.each(operations)(
    "reconciles %s, the exact operation its command writes",
    async (operation) => {
      expect(written).toContain(operation);
      const { world } = await fixture();
      expect(
        result(
          await call(world, recovery.reconcileRequest, {
            operation,
            requestId: rid(),
          }),
        ),
      ).toMatchObject({ resolved: true, status: "FENCED" });
    },
  );

  it("a reviewer's lost mark read is fenced, so the delayed original cannot commit", async () => {
    const { world } = await fixture();
    await submit(world, "ANNUAL", "2026-10-13");
    const [notice] = await noticesFor(world, world.userA);
    const requestId = rid();
    expect(
      result(
        await call(world, recovery.reconcileRequest, {
          operation: "hr.reviewNotices.markOne",
          requestId,
        }),
      ),
    ).toMatchObject({ resolved: true, status: "FENCED" });
    expect(
      result(
        await call(world, notifications.reviewMarkOne, {
          requestId,
          noticeId: notice!._id,
        }),
      ),
    ).toMatchObject({ written: false, error: { code: "REQUEST_RETIRED" } });
    expect((await noticesFor(world, world.userA))[0]).toMatchObject({
      unread: true,
    });
  });

  it("a reviewer's committed mark read reconciles as COMMITTED", async () => {
    const { world } = await fixture();
    await submit(world, "ANNUAL", "2026-10-13");
    const [notice] = await noticesFor(world, world.userA);
    const requestId = rid();
    result(
      await call(world, notifications.reviewMarkOne, {
        requestId,
        noticeId: notice!._id,
      }),
    );
    expect(
      result(
        await call(world, recovery.reconcileRequest, {
          operation: "hr.reviewNotices.markOne",
          requestId,
        }),
      ),
    ).toMatchObject({ resolved: true, status: "COMMITTED" });
  });
});
