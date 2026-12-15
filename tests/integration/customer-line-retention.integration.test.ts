import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CUSTOMER_LINE_RETENTION } from "../../convex/customerLine/retention";
import { createConvexTenantWorld } from "../fixtures/convex-tenant-world";

const modules = Object.fromEntries(
  Object.entries(
    import.meta.glob([
      "../../convex/**/*.ts",
      "!../../convex/_generated/**",
      "!../../convex/**/*.test.ts",
    ]),
  ).map(([path, load]) => [path.replace("../../convex/", "../convex/"), load]),
);

const NOW = Date.UTC(2026, 11, 15, 3);
const DAY = 24 * 60 * 60 * 1000;
const retention = internal.customerLine.retention;
const { batch, eventsMs } = CUSTOMER_LINE_RETENTION;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function setup() {
  const world = await createConvexTenantWorld(modules);
  const connect = (orgId: Id<"organizations">, bot: string) =>
    world.t.run((ctx) =>
      ctx.db.insert("customerLineConnections", {
        orgId,
        botUserId: bot,
        basicId: "@fixture",
        name: "Fixture OA",
        state: "active",
        primary: true,
        webhookKey: crypto.randomUUID(),
        revision: 1,
        identityVerifiedAt: 0,
        updatedAt: 0,
        updatedByUserId: world.userA,
      }),
    );
  const a = await connect(world.orgA, `U${"a".repeat(32)}`);
  const b = await connect(world.orgB, `U${"b".repeat(32)}`);
  let sequence = 0;
  /** Event records received at each time; every third is an unsend tombstone. */
  const record = (
    orgId: Id<"organizations">,
    connectionId: Id<"customerLineConnections">,
    times: number[],
  ) =>
    world.t.run(async (ctx) => {
      for (const receivedAt of times) {
        sequence += 1;
        await ctx.db.insert("customerLineEvents", {
          orgId,
          connectionId,
          eventId: `event-${sequence}`,
          receivedAt,
          ...(sequence % 3 === 0 ? { unsentMessageId: `m${sequence}` } : {}),
        });
      }
    });
  const rows = () =>
    world.t.run((ctx) => ctx.db.query("customerLineEvents").collect());
  return { world, a, b, record, rows };
}

describe("customer LINE event retention", () => {
  it("deletes event records older than 30 days in bounded runs, one organization at a time", async () => {
    const { world, a, b, record, rows } = await setup();
    const cutoff = NOW - eventsMs;
    const old = Array.from({ length: batch * 2 + 5 }, (_, i) => cutoff - i - 1);
    await record(world.orgA, a, old);
    await record(world.orgA, a, [cutoff, cutoff + 1, NOW - DAY, NOW]);
    await record(world.orgB, b, [cutoff - 1, NOW]);

    await world.t.mutation(retention.runOrg, { orgId: world.orgA, cutoff });
    expect(await rows()).toHaveLength(old.length - batch + 4 + 2);
    await world.t.finishAllScheduledFunctions(vi.runAllTimers);
    const kept = (await rows()).map(({ orgId, receivedAt }) => [
      orgId,
      receivedAt,
    ]);
    // Organization B's old record waits for its own run.
    expect(kept).toEqual([
      [world.orgA, cutoff],
      [world.orgA, cutoff + 1],
      [world.orgA, NOW - DAY],
      [world.orgA, NOW],
      [world.orgB, cutoff - 1],
      [world.orgB, NOW],
    ]);

    await world.t.mutation(retention.dispatch, {});
    await world.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await rows()).map(({ receivedAt }) => receivedAt)).toEqual([
      cutoff,
      cutoff + 1,
      NOW - DAY,
      NOW,
      NOW,
    ]);
  });

  it("never deletes newer than 30 days whatever cutoff it is given", async () => {
    const { world, a, record, rows } = await setup();
    await record(world.orgA, a, [NOW - DAY]);
    await world.t.mutation(retention.runOrg, {
      orgId: world.orgA,
      cutoff: NOW,
    });
    await world.t.mutation(retention.dispatch, { cutoff: NOW });
    await world.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await rows()).toHaveLength(1);
  });
});
