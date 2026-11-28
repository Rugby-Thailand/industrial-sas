import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  QUICK_MENU_PERMISSION_CODES,
  type QuickMenuCurrent,
  type QuickMenuSaveResult,
} from "../../convex/model/home/quickMenu";
import {
  readQuickMenuCommand,
  removeQuickMenuCommand,
  storeQuickMenuCommand,
  type QuickMenuCommand,
} from "../../src/features/dashboard/quickMenuStore";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "../fixtures/convex-tenant-world";

const currentRef = makeFunctionReference<"query">(
  "workspace/quickMenus:current",
);
const saveRef = makeFunctionReference<"mutation">("workspace/quickMenus:save");
const ACTOR = { subject: "user_fixture_a", org_id: "org_fixture_a" };
const SCOPE = { clerkOrgId: "org_fixture_a", clerkUserId: "user_fixture_a" };

// One browser profile's storage, shared by a current and an older Home tab.
beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
  } satisfies Storage);
});
afterEach(() => vi.unstubAllGlobals());

/**
 * The deployed v1 Home (bd036ba1) recovery: it scans only its own prefix and
 * rebuilds the command without `catalog`, then retries it.
 */
function olderTabCommand(actorUserId: string) {
  const prefix = `yongkit.home.quickMenu.v1:${JSON.stringify([SCOPE.clerkOrgId, SCOPE.clerkUserId, actorUserId])}:`;
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)!;
    if (!key.startsWith(prefix)) continue;
    const { requestId, expectedVersion, pinnedKeys } = JSON.parse(
      localStorage.getItem(key)!,
    ) as QuickMenuCommand;
    return {
      requestId,
      expectedClerkScope: SCOPE,
      expectedActorUserId: actorUserId,
      expectedVersion,
      pinnedKeys,
    };
  }
  return null;
}

async function world() {
  const world = await createConvexTenantWorld({
    "../convex/workspace/quickMenus.ts": () =>
      import("../../convex/workspace/quickMenus"),
  });
  await seedConvexAuthorization(world, {
    roleA: "ALL_QUICK_MENU",
    extraRoles: [
      { key: "ALL_QUICK_MENU", permissionCodes: QUICK_MENU_PERMISSION_CODES },
    ],
  });
  return world;
}
const save = async (world: ConvexTenantWorld, args: Record<string, unknown>) =>
  (await world.t.withIdentity(ACTOR).mutation(saveRef, args)) as {
    ok: boolean;
    value: QuickMenuSaveResult;
  };
const pins = async (world: ConvexTenantWorld) =>
  (
    (await world.t
      .withIdentity(ACTOR)
      .query(currentRef, { expectedClerkScope: SCOPE, catalog: 2 })) as {
      value: QuickMenuCurrent;
    }
  ).value.pinnedKeys;

describe("a stored v2 Home command and an older Home tab", () => {
  it.each([
    ["never reached the server", false],
    ["committed but lost its answer", true],
  ])("keeps its catalog when the save %s", async (_case, committed) => {
    const w = await world();
    await save(w, {
      requestId: "seed-open-work-pin",
      expectedClerkScope: SCOPE,
      expectedActorUserId: w.userA,
      expectedVersion: 0,
      pinnedKeys: ["planner.openWork", "hr.review"],
      catalog: 2,
    });
    // The current Home removes Open work; the command is kept for recovery.
    const removal: QuickMenuCommand = {
      requestId: "remove-open-work-0001",
      expectedClerkScope: SCOPE,
      expectedActorUserId: w.userA,
      expectedVersion: 1,
      pinnedKeys: ["hr.review"],
      catalog: 2,
    };
    storeQuickMenuCommand(removal);
    if (committed)
      expect((await save(w, { ...removal })).value).toMatchObject({
        ok: true,
        replayed: false,
      });

    // An older tab cannot find the command, so it never retries it as v1
    // (which would keep the removed pin, or conflict with its receipt).
    const older = olderTabCommand(w.userA);
    const olderAnswer = older && (await save(w, older)).value;
    expect(olderAnswer).toBeNull();

    // The current Home recovers it with its original catalog.
    const recovered = readQuickMenuCommand(SCOPE, w.userA);
    expect(recovered).toEqual(removal);
    expect((await save(w, { ...recovered })).value).toMatchObject({
      ok: true,
      replayed: committed,
      version: 2,
    });
    removeQuickMenuCommand(recovered!);
    expect(await pins(w)).toEqual(["hr.review"]);
    expect(readQuickMenuCommand(SCOPE, w.userA)).toBeNull();
  });

  it("still recovers a command an older Home stored under the v1 key", async () => {
    const w = await world();
    const legacy: QuickMenuCommand = {
      requestId: "legacy-command-0001",
      expectedClerkScope: SCOPE,
      expectedActorUserId: w.userA,
      expectedVersion: 0,
      pinnedKeys: ["hr.review"],
    };
    localStorage.setItem(
      `yongkit.home.quickMenu.v1:${JSON.stringify([SCOPE.clerkOrgId, SCOPE.clerkUserId, w.userA])}:${legacy.requestId}`,
      JSON.stringify(legacy),
    );
    const recovered = readQuickMenuCommand(SCOPE, w.userA);
    expect(recovered).toEqual(legacy);
    expect((await save(w, { ...recovered })).value).toMatchObject({
      ok: true,
      version: 1,
    });
    removeQuickMenuCommand(recovered!);
    expect(readQuickMenuCommand(SCOPE, w.userA)).toBeNull();
  });
});
