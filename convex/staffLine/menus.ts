import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import {
  internalAction,
  internalMutation,
  type ActionCtx,
  type MutationCtx,
} from "../_generated/server";
import { memberChat, staffEnabled } from "../authorization";
import { decryptLineCredential, readBoundedBody } from "../customerLine";
import { appOrigin } from "../lib/appOrigin";
import {
  connectionOf,
  kickMenuSync,
  menuWritesOn,
  queueAllMenus,
  senderBinding,
  tenantWriter,
  type Tdb,
} from "../lib/staffLineBindings";
import { UNLINKED_KEY, menuImagePath } from "../model/chat/menuLayout";
import {
  ALL_MENU_KEYS,
  memberMenuKey,
  menuAliasId,
  menuLayoutHash,
  richMenuBody,
  richMenuName,
  richMenuNamePrefix,
} from "../model/chat/menus";
import type { Binding, Connection } from "./policy";
import * as line from "./provider";

/**
 * Rich menus (3.4, 2.3). Each linked member gets a per-user menu built from
 * their chat topics and Yongkit language; tabs switch through rich menu
 * aliases, so no message is sent. People who aren't linked see the default
 * menu with 1 button, Link to Yongkit.
 *
 * Bindings carry the queue: `queueMenuSync` marks one pending, and `sync`
 * drains an organization's pending bindings under a lease, creating any menu
 * it needs first. A nightly `reconcile` re-checks LINE's menu and alias lists
 * and re-links everyone, a page of routes at a time with organizations
 * spread out. Users who share a menu are linked with one bulk call.
 *
 * Menus are bot-wide and dev shares production's bot, so every LINE write
 * here runs only with `STAFF_LINE_MENU_WRITES=on`; otherwise sync logs and
 * does nothing.
 */

type MenuState = Doc<"staffLineMenuState">;
type MenuRow = Doc<"staffLineMenus">;

export const MENU_LIMITS = Object.freeze({
  /** LINE users per sync run. */
  batch: 25,
  /** Below Convex's 10-minute action limit. */
  leaseMs: 9 * 60_000,
  retries: 5,
  /** Backoff after LINE didn't answer; index is the attempt. */
  retryMs: [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 60 * 60_000],
  /** Creating rich menus is limited to 100 an hour. */
  rateLimitedMs: 30 * 60_000,
  imageBytes: 1024 * 1024,
  imageTimeoutMs: 10_000,
  /** Staff LINE routes (organizations) read per nightly reconcile run. */
  reconcilePage: 50,
  /** Gap between organizations' nightly rebuilds, across pages too. */
  reconcileSpacingMs: 3_000,
});

const WRITES_OFF =
  "Staff LINE menu writes are off (STAFF_LINE_MENU_WRITES is not 'on'); menu sync skipped.";

const leaseRef = { orgId: v.string(), leaseId: v.string() };

const usable = (connection: Connection | null): connection is Connection =>
  connection !== null &&
  connection.state === "active" &&
  connection.enabled &&
  connection.sealedSender !== undefined;

async function stateOf(tdb: Tdb, connectionId: Id<"staffLineConnections">) {
  return tdb
    .byIndex<MenuState>("staffLineMenuState", "by_orgId_connectionId", [
      { field: "connectionId", value: connectionId },
    ])
    .unique();
}

async function scope(ctx: MutationCtx, orgIdText: string) {
  const orgId = ctx.db.normalizeId("organizations", orgIdText);
  if (orgId === null) return null;
  if ((await ctx.db.get("organizations", orgId))?.status !== "ACTIVE")
    return null;
  const tdb = tenantWriter(ctx.db, orgId);
  if (!(await staffEnabled(tdb))) return null;
  const connection = await connectionOf(tdb);
  return usable(connection) ? { tdb, connection } : null;
}

/**
 * Ask for every menu to be built and checked against LINE, and for every
 * linked member's menu to be synced. On enable, key replace and nightly.
 */
export async function requestMenuBuild(
  scheduler: MutationCtx["scheduler"] | undefined,
  tdb: Tdb,
  { _id: connectionId, orgId }: Pick<Connection, "_id" | "orgId">,
) {
  const state = await stateOf(tdb, connectionId);
  const fields = {
    buildRequested: true,
    verifyRequested: true,
    updatedAt: Date.now(),
  };
  if (state) await tdb.patch("staffLineMenuState", state._id, fields);
  else await tdb.insert("staffLineMenuState", { connectionId, ...fields });
  await queueAllMenus(scheduler, tdb, orgId);
  await kickMenuSync(scheduler, tdb);
}

/** The next page of `queueAllMenus`; each page starts a sync for itself. */
export const queueAllPage = internalMutation({
  args: { orgId: v.string(), cursor: v.string() },
  returns: v.null(),
  handler: async (ctx, { orgId, cursor }) => {
    const scoped = await scope(ctx, orgId);
    if (scoped === null) return null;
    const { tdb, connection } = scoped;
    await queueAllMenus(ctx.scheduler, tdb, connection.orgId, cursor);
    await kickMenuSync(ctx.scheduler, tdb);
    return null;
  },
});

/** Forget a released connection's menus; its bot keys are gone. */
export async function forgetMenus(
  tdb: Tdb,
  connectionId: Id<"staffLineConnections">,
) {
  const rows = await tdb
    .byIndex<MenuRow>("staffLineMenus", "by_orgId_connectionId_key", [
      { field: "connectionId", value: connectionId },
    ])
    .all(ALL_MENU_KEYS.length + 1);
  for (const row of rows) await tdb.delete("staffLineMenus", row._id);
  const state = await stateOf(tdb, connectionId);
  if (state) await tdb.delete("staffLineMenuState", state._id);
}

/** The menu this LINE user should see now: a tab menu key, or null. */
async function desiredKey(
  ctx: MutationCtx,
  tdb: Tdb,
  connection: Connection,
  lineUserId: string,
): Promise<{ key: string | null; skip: boolean }> {
  const binding = await senderBinding(tdb, lineUserId);
  if (binding === null || binding.connectionId !== connection._id)
    return { key: null, skip: false };
  // A blocked account can't show a menu; unblocking queues a sync again.
  if (!binding.reachable) return { key: null, skip: true };
  const user = await ctx.db.get("users", binding.userId);
  if (user?.status !== "ACTIVE") return { key: null, skip: false };
  const { topics } = await memberChat(
    tdb,
    binding.membershipId,
    binding.userId,
    Date.now(),
  );
  return {
    key: memberMenuKey(topics, user.preferredLocale ?? "th"),
    skip: false,
  };
}

const planItem = v.object({
  lineUserId: v.string(),
  key: v.union(v.null(), v.string()),
  skip: v.boolean(),
  bindings: v.array(
    v.object({ bindingId: v.id("staffLineBindings"), seq: v.number() }),
  ),
});

export const begin = internalMutation({
  args: { orgId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      leaseId: v.string(),
      senderCiphertext: v.string(),
      connectionTag: v.string(),
      build: v.boolean(),
      verify: v.boolean(),
      defaultRichMenuId: v.union(v.null(), v.string()),
      menus: v.array(
        v.object({
          key: v.string(),
          richMenuId: v.string(),
          layoutHash: v.string(),
        }),
      ),
      items: v.array(planItem),
    }),
  ),
  handler: async (ctx, { orgId }) => {
    const scoped = await scope(ctx, orgId);
    if (scoped === null) return null;
    const { tdb, connection } = scoped;
    const now = Date.now();
    let state = await stateOf(tdb, connection._id);
    if (state && (state.leaseExpiresAt ?? 0) > now) return null;
    const leaseId = crypto.randomUUID();
    const lease = { leaseId, leaseExpiresAt: now + MENU_LIMITS.leaseMs };
    if (state) await tdb.patch("staffLineMenuState", state._id, lease);
    else {
      const id = await tdb.insert("staffLineMenuState", {
        connectionId: connection._id,
        buildRequested: false,
        verifyRequested: false,
        updatedAt: now,
        ...lease,
      });
      state = await tdb.get<MenuState>("staffLineMenuState", id);
    }
    const rows = await tdb
      .byIndex<MenuRow>("staffLineMenus", "by_orgId_connectionId_key", [
        { field: "connectionId", value: connection._id },
      ])
      .all(ALL_MENU_KEYS.length + 1);
    const pending = await tdb
      .byIndex<Binding>("staffLineBindings", "by_orgId_menuPending", [
        { field: "menuPending", value: true },
      ])
      .take(MENU_LIMITS.batch);
    const items = new Map<string, Infer<typeof planItem>>();
    for (const binding of pending) {
      let item = items.get(binding.lineUserId);
      if (!item) {
        item = {
          lineUserId: binding.lineUserId,
          ...(await desiredKey(ctx, tdb, connection, binding.lineUserId)),
          bindings: [],
        };
        items.set(binding.lineUserId, item);
      }
      item.bindings.push({ bindingId: binding._id, seq: binding.menuSeq ?? 0 });
    }
    return {
      leaseId,
      senderCiphertext: connection.sealedSender!,
      connectionTag: connection._id,
      build: state?.buildRequested ?? false,
      verify: state?.verifyRequested ?? false,
      defaultRichMenuId: state?.defaultRichMenuId ?? null,
      menus: rows.map(({ key, richMenuId, layoutHash }) => ({
        key,
        richMenuId,
        layoutHash,
      })),
      items: [...items.values()],
    };
  },
});

async function leased(ctx: MutationCtx, orgId: string, leaseId: string) {
  const scoped = await scope(ctx, orgId);
  if (scoped === null) return null;
  const state = await stateOf(scoped.tdb, scoped.connection._id);
  if (state?.leaseId !== leaseId || (state.leaseExpiresAt ?? 0) <= Date.now())
    return null;
  return { ...scoped, state };
}

/** Record a menu just created on LINE; returns the one it replaces. */
export const recordMenu = internalMutation({
  args: {
    ...leaseRef,
    key: v.string(),
    richMenuId: v.string(),
    layoutHash: v.string(),
  },
  returns: v.object({
    ok: v.boolean(),
    previous: v.union(v.null(), v.string()),
  }),
  handler: async (ctx, { orgId, leaseId, key, richMenuId, layoutHash }) => {
    const held = await leased(ctx, orgId, leaseId);
    if (held === null) return { ok: false, previous: null };
    const { tdb, connection } = held;
    const row = await tdb
      .byIndex<MenuRow>("staffLineMenus", "by_orgId_connectionId_key", [
        { field: "connectionId", value: connection._id },
        { field: "key", value: key },
      ])
      .unique();
    const fields = { richMenuId, layoutHash, createdAt: Date.now() };
    if (row === null) {
      await tdb.insert("staffLineMenus", {
        connectionId: connection._id,
        key,
        ...fields,
      });
      return { ok: true, previous: null };
    }
    await tdb.patch("staffLineMenus", row._id, fields);
    // Members on the replaced menu fall back to the default until relinked.
    if (row.richMenuId !== richMenuId)
      await queueAllMenus(ctx.scheduler, tdb, connection.orgId);
    return { ok: true, previous: row.richMenuId };
  },
});

export const finish = internalMutation({
  args: {
    ...leaseRef,
    done: v.array(
      v.object({
        bindingId: v.id("staffLineBindings"),
        seq: v.number(),
        menuKey: v.union(v.null(), v.string()),
      }),
    ),
    defaultRichMenuId: v.union(v.null(), v.string()),
    built: v.boolean(),
    verified: v.boolean(),
  },
  returns: v.object({ more: v.boolean() }),
  handler: async (ctx, args) => {
    const held = await leased(ctx, args.orgId, args.leaseId);
    if (held === null) return { more: false };
    const { tdb, state } = held;
    for (const { bindingId, seq, menuKey } of args.done) {
      const binding = await tdb.get<Binding>("staffLineBindings", bindingId);
      // A newer request since this run read the binding stays pending.
      if (binding && (binding.menuSeq ?? 0) === seq)
        await tdb.patch("staffLineBindings", bindingId, {
          menuPending: false,
          menuKey: menuKey ?? undefined,
        });
    }
    await tdb.patch("staffLineMenuState", state._id, {
      leaseId: undefined,
      leaseExpiresAt: undefined,
      updatedAt: Date.now(),
      ...(args.built ? { buildRequested: false } : {}),
      ...(args.verified ? { verifyRequested: false } : {}),
      ...(args.defaultRichMenuId
        ? { defaultRichMenuId: args.defaultRichMenuId }
        : {}),
    });
    const more = await tdb
      .byIndex<Binding>("staffLineBindings", "by_orgId_menuPending", [
        { field: "menuPending", value: true },
      ])
      .first();
    return { more: more !== null };
  },
});

export const release = internalMutation({
  args: leaseRef,
  returns: v.null(),
  handler: async (ctx, { orgId, leaseId }) => {
    const held = await leased(ctx, orgId, leaseId);
    if (held)
      await held.tdb.patch("staffLineMenuState", held.state._id, {
        leaseId: undefined,
        leaseExpiresAt: undefined,
      });
    return null;
  },
});

/** A LINE call that didn't succeed; `result` decides the retry. */
class MenuWriteError extends Error {
  constructor(readonly result: line.MenuResult) {
    super(`LINE rich menu call: ${result}`);
  }
}
const must = async (call: Promise<line.MenuResult>) => {
  const result = await call;
  if (result !== "ok") throw new MenuWriteError(result);
};

/** The committed artwork, served by the web app from public/. */
async function menuImage(key: string) {
  const origin = appOrigin();
  if (!origin) return null;
  try {
    const response = await fetch(origin + menuImagePath(key), {
      redirect: "error",
      signal: AbortSignal.timeout(MENU_LIMITS.imageTimeoutMs),
    });
    if (
      !response.ok ||
      !response.headers.get("content-type")?.startsWith("image/png")
    )
      return null;
    return await readBoundedBody(response, MENU_LIMITS.imageBytes);
  } catch {
    return null;
  }
}

/** Create the menu, upload its artwork and point its alias at it. */
async function createMenu(token: string, connectionTag: string, key: string) {
  const body = richMenuBody(key);
  if (!body) throw new MenuWriteError("rejected");
  const created = await line.createRichMenu(token, {
    ...body,
    name: richMenuName(connectionTag, key),
  });
  if ("failed" in created) throw new MenuWriteError(created.failed);
  const { richMenuId } = created;
  try {
    const image = await menuImage(key);
    if (!image) throw new MenuWriteError("unknown");
    await must(line.uploadRichMenuImage(token, richMenuId, image));
    if (key !== UNLINKED_KEY)
      await must(line.setRichMenuAlias(token, menuAliasId(key), richMenuId));
    return richMenuId;
  } catch (error) {
    await line.deleteRichMenu(token, richMenuId);
    throw error;
  }
}

async function runPlan(
  ctx: ActionCtx,
  token: string,
  plan: {
    orgId: string;
    leaseId: string;
    connectionTag: string;
    build: boolean;
    verify: boolean;
    defaultRichMenuId: string | null;
    menus: { key: string; richMenuId: string; layoutHash: string }[];
    items: Infer<typeof planItem>[];
  },
) {
  const lease = { orgId: plan.orgId, leaseId: plan.leaseId };
  const menus = new Map(plan.menus.map((menu) => [menu.key, menu]));
  let aliases: Map<string, string> | null = null;
  if (plan.verify) {
    const [lineMenus, lineAliases] = await Promise.all([
      line.listRichMenus(token),
      line.listRichMenuAliases(token),
    ]);
    if (!lineMenus || !lineAliases) throw new MenuWriteError("unknown");
    const live = new Set(lineMenus.map((menu) => menu.richMenuId));
    for (const [key, menu] of menus)
      if (!live.has(menu.richMenuId)) menus.delete(key);
    // Menus this connection created but never recorded (a crashed run).
    const known = new Set([...menus.values()].map((menu) => menu.richMenuId));
    const prefix = richMenuNamePrefix(plan.connectionTag);
    for (const menu of lineMenus)
      if (menu.name.startsWith(prefix) && !known.has(menu.richMenuId))
        await line.deleteRichMenu(token, menu.richMenuId);
    aliases = new Map(
      lineAliases.map((alias) => [alias.richMenuAliasId, alias.richMenuId]),
    );
  }

  const wanted = plan.build
    ? ALL_MENU_KEYS
    : [
        ...new Set([
          UNLINKED_KEY,
          ...plan.items.flatMap((item) => (item.key ? [item.key] : [])),
        ]),
      ];
  for (const key of wanted) {
    const menu = menus.get(key);
    if (menu?.layoutHash === menuLayoutHash(key)) {
      const alias = menuAliasId(key);
      if (
        aliases &&
        key !== UNLINKED_KEY &&
        aliases.get(alias) !== menu.richMenuId
      )
        await must(line.setRichMenuAlias(token, alias, menu.richMenuId));
      continue;
    }
    const richMenuId = await createMenu(token, plan.connectionTag, key);
    const layoutHash = menuLayoutHash(key);
    const recorded = await ctx.runMutation(
      internal.staffLine.menus.recordMenu,
      {
        ...lease,
        key,
        richMenuId,
        layoutHash,
      },
    );
    if (!recorded.ok) {
      await line.deleteRichMenu(token, richMenuId);
      throw new MenuWriteError("unknown");
    }
    menus.set(key, { key, richMenuId, layoutHash });
    if (recorded.previous && recorded.previous !== richMenuId)
      await line.deleteRichMenu(token, recorded.previous);
  }

  const unlinked = menus.get(UNLINKED_KEY)!;
  if (plan.verify || plan.defaultRichMenuId !== unlinked.richMenuId)
    await must(line.setDefaultRichMenu(token, unlinked.richMenuId));

  // One call per target menu (null: back to the default menu).
  const groups = new Map<string | null, string[]>();
  for (const item of plan.items) {
    if (item.skip) continue;
    const target = (item.key && menus.get(item.key)?.richMenuId) || null;
    groups.set(target, [...(groups.get(target) ?? []), item.lineUserId]);
  }
  const results = new Map<string, line.MenuResult>();
  for (const [richMenuId, users] of groups) {
    const outcome = await linkMenus(token, richMenuId, users, plan.verify);
    users.forEach((user, index) => results.set(user, outcome[index]!));
  }

  let transient: line.MenuResult | null = null;
  const done = [];
  for (const item of plan.items) {
    if (!item.skip) {
      const result = results.get(item.lineUserId) ?? "unknown";
      if (result === "rate_limited" || result === "unknown") {
        transient ??= result;
        continue;
      }
      // A definite refusal isn't retried here; the nightly pass tries again.
      if (result !== "ok")
        console.warn(`Staff LINE menu link refused: ${result}`);
    }
    for (const binding of item.bindings)
      done.push({ ...binding, menuKey: item.key });
  }
  const { more } = await ctx.runMutation(internal.staffLine.menus.finish, {
    ...lease,
    done,
    defaultRichMenuId: unlinked.richMenuId,
    built: plan.build,
    verified: plan.verify,
  });
  return { transient, more };
}

/**
 * Link these users to a menu, or back to the default with null; one result
 * per user. Bulk calls run only during nightly reconcile (`useBulk`), since
 * LINE applies 202 bulk links in the background and an incremental bulk link
 * could race with an immediate single-user unlink. A bulk call is refused
 * whole for one bad user, so `rejected` falls back to per-user calls.
 */
async function linkMenus(
  token: string,
  richMenuId: string | null,
  users: string[],
  useBulk: boolean,
): Promise<line.MenuResult[]> {
  if (useBulk && users.length > 1) {
    const bulk = richMenuId
      ? await line.linkUsersMenu(token, users, richMenuId)
      : await line.unlinkUsersMenu(token, users);
    if (
      bulk === "ok" ||
      bulk === "missing" ||
      bulk === "rate_limited" ||
      bulk === "unknown"
    )
      return users.map(() => bulk);
  }
  const results: line.MenuResult[] = [];
  for (const user of users)
    results.push(
      richMenuId
        ? await line.linkUserMenu(token, user, richMenuId)
        : await line.unlinkUserMenu(token, user),
    );
  return results;
}

function retryDelay(result: line.MenuResult, attempt: number) {
  if (result === "rejected" || result === "missing" || result === "ok")
    return null;
  if (attempt >= MENU_LIMITS.retries) return null;
  return result === "rate_limited"
    ? MENU_LIMITS.rateLimitedMs
    : MENU_LIMITS.retryMs[attempt]!;
}

/**
 * `menus.sync`: drain this organization's pending menus. Runs after link,
 * unlink, unblock, role and Chat level changes, and nightly.
 */
export const sync = internalAction({
  args: { orgId: v.string(), attempt: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { orgId, attempt = 0 }) => {
    if (!menuWritesOn()) {
      console.info(WRITES_OFF);
      return null;
    }
    const plan = await ctx.runMutation(internal.staffLine.menus.begin, {
      orgId,
    });
    if (plan === null) return null;
    const lease = { orgId, leaseId: plan.leaseId };
    const token = await decryptLineCredential(
      plan.senderCiphertext,
      "access-token",
      process.env.LINE_SECRETS_KEY,
      "staff-line",
    ).catch(() => null);
    let retry: number | null = null;
    try {
      if (token === null) throw new MenuWriteError("rejected");
      const { transient, more } = await runPlan(ctx, token, {
        ...plan,
        ...lease,
      });
      if (transient) retry = retryDelay(transient, attempt);
      else if (more)
        await ctx.scheduler.runAfter(0, internal.staffLine.menus.sync, {
          orgId,
        });
    } catch (error) {
      await ctx.runMutation(internal.staffLine.menus.release, lease);
      const result = error instanceof MenuWriteError ? error.result : "unknown";
      console.warn(`Staff LINE menu sync stopped: ${result}`);
      retry = retryDelay(result, attempt);
    }
    if (retry !== null)
      await ctx.scheduler.runAfter(retry, internal.staffLine.menus.sync, {
        orgId,
        attempt: attempt + 1,
      });
    return null;
  },
});

/**
 * Nightly: rebuild what LINE lost and re-link every linked member. Reads a
 * page of routes per run and spaces organizations `reconcileSpacingMs` apart,
 * so the next page starts where this one's schedule ends.
 */
export const reconcile = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    if (!menuWritesOn()) {
      console.info(WRITES_OFF);
      return null;
    }
    const { page, isDone, continueCursor } = await ctx.db
      .query("staffLineRoutes")
      .paginate({
        numItems: MENU_LIMITS.reconcilePage,
        cursor: cursor ?? null,
      });
    const spacing = MENU_LIMITS.reconcileSpacingMs;
    for (const [index, route] of page.entries())
      await ctx.scheduler.runAfter(
        index * spacing,
        internal.staffLine.menus.reconcileOrg,
        { orgId: route.ownerOrganizationId },
      );
    if (!isDone)
      await ctx.scheduler.runAfter(
        page.length * spacing,
        internal.staffLine.menus.reconcile,
        { cursor: continueCursor },
      );
    return null;
  },
});

export const reconcileOrg = internalMutation({
  args: { orgId: v.string() },
  returns: v.null(),
  handler: async (ctx, { orgId }) => {
    const scoped = await scope(ctx, orgId);
    if (scoped)
      await requestMenuBuild(ctx.scheduler, scoped.tdb, scoped.connection);
    return null;
  },
});
