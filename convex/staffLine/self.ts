import { v } from "convex/values";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  connectionOf,
  fenceOf,
  kickMenuSync,
  latestForLine,
  latestForMember,
  memberBinding,
  reachability,
  revokeMember,
  senderBinding,
  userBinding,
} from "../lib/staffLineBindings";
import { eligibleMember, memberChat } from "../authorization";
import { chatTopic } from "../lib/validators";
import { FEATURE_REGISTRY } from "../model/authorization/featureRegistry";
import { STAFF_LINE_ENTITLEMENT } from "../model/authorization/navigationPermissions";
import { CHAT_TOPICS, CHAT_TOPIC_KEYS } from "../model/chat/topics";
import { HOME_ELIGIBILITY_PERMISSIONS } from "../model/home/quickMenu";
import {
  connectionLive,
  isRef,
  randomToken,
  sha256,
  type Attempt,
  type Binding,
  type Connection,
} from "./policy";

/**
 * Any member who can sign in to the app or holds an organization-wide chat
 * topic passes the gate; the handlers then require a chat topic. Warehouse
 * topics cannot join an organization gate, and the app's warehouse pages
 * already need Warehouses Read, which is a home permission.
 * Staff LINE administration is independent of using a chat topic.
 */
const anyPermissionCodes = [
  ...new Set([
    ...HOME_ELIGIBILITY_PERMISSIONS,
    ...CHAT_TOPIC_KEYS.filter(
      (key) => FEATURE_REGISTRY[CHAT_TOPICS[key].row].scope === "ORG",
    ).map((key) => CHAT_TOPICS[key].ask),
  ]),
];
const selfGate = {
  anyPermissionCodes,
  entitlementKeyByPermission: Object.fromEntries(
    anyPermissionCodes.map((code) => [code, STAFF_LINE_ENTITLEMENT]),
  ),
};
const ACCOUNT_LINK_URL = "https://access.line.me/dialog/bot/accountLink";

const usable = (connection: Connection | null): connection is Connection =>
  connection !== null &&
  connection.state === "active" &&
  connection.enabled &&
  connection.sealedSender !== undefined;

type Preview =
  | { ok: false }
  | {
      ok: true;
      attempt: Attempt;
      other: Binding | null;
      /** Opaque consent handle for `other`; compared, never decoded. */
      replacementRef?: string;
    };

/**
 * Binds replace consent to this attempt and the exact binding id and
 * generation the user saw, so any later change makes the consent stale.
 */
const replacementRefOf = (attempt: Attempt, other: Binding) =>
  sha256(`staff-line-replace:${attempt._id}:${other._id}:${other.generation}`);

/** All preview checks for the signed-in actor; failures are uniform. */
async function linkPreview(
  ctx: TenantFunctionContext,
  ref: string,
  now: number,
): Promise<Preview> {
  const fail = { ok: false as const };
  if (!isRef(ref)) return fail;
  const tdb = ctx.tenantDb;
  const actor = ctx.tenant.actor._id;
  const membershipId = ctx.tenant.membership._id;
  const attempt = await tdb
    .byIndex<Attempt>("staffLineLinkAttempts", "by_orgId_refHash", [
      { field: "refHash", value: await sha256(ref) },
    ])
    .unique();
  if (
    attempt === null ||
    attempt.expiresAt <= now ||
    !(
      attempt.state === "issued" ||
      (attempt.state === "confirmed" && attempt.userId === actor)
    )
  )
    return fail;
  const connection = await connectionOf(tdb);
  if (
    !usable(connection) ||
    connection._id !== attempt.connectionId ||
    !connectionLive(connection, attempt.connectionRevision)
  )
    return fail;
  const latest = await latestForLine(tdb, connection._id, attempt.lineUserId);
  if (latest?._id !== attempt._id) return fail;
  if (!(await eligibleMember(tdb, membershipId, actor, now))) return fail;
  if (
    attempt.state === "confirmed" &&
    (attempt.membershipId !== membershipId ||
      attempt.fenceGeneration !== (await fenceOf(tdb, membershipId)))
  )
    return fail;
  if (
    (await senderBinding(tdb, attempt.lineUserId)) ||
    (await reachability(tdb, connection._id, attempt.lineUserId))?.reachable ===
      false
  )
    return fail;
  const other = await userBinding(tdb, actor);
  if (other && other.membershipId !== membershipId) return fail;
  return other === null
    ? { ok: true, attempt, other }
    : {
        ok: true,
        attempt,
        other,
        replacementRef: await replacementRefOf(attempt, other),
      };
}

/** A confirmed attempt still waiting for LINE under its recorded fence. */
async function stillLinking(
  tdb: TenantFunctionContext["tenantDb"],
  connection: Connection | null,
  attempt: Attempt | undefined,
  now: number,
) {
  return (
    attempt?.state === "confirmed" &&
    attempt.expiresAt > now &&
    usable(connection) &&
    connection._id === attempt.connectionId &&
    connectionLive(connection, attempt.connectionRevision) &&
    attempt.membershipId !== undefined &&
    attempt.fenceGeneration === (await fenceOf(tdb, attempt.membershipId))
  );
}

export const context = queryWithOrg({
  args: { link: v.optional(v.string()) },
  returns: v.object({
    available: v.boolean(),
    /** The member's chat topics; My LINE and linking need at least one. */
    topics: v.array(chatTopic),
    memberName: v.string(),
    /** For older tabs; the labels come from `roles`. */
    roleNames: v.array(v.string()),
    roles: v.array(
      v.object({ key: v.string(), name: v.string(), seeded: v.boolean() }),
    ),
    linkedAt: v.optional(v.number()),
    reachable: v.optional(v.boolean()),
    status: v.union(
      v.literal("none"),
      v.literal("linking"),
      v.literal("linked"),
      v.literal("failed"),
    ),
    basicId: v.optional(v.string()),
    link: v.optional(
      v.union(
        v.object({ ok: v.literal(false) }),
        v.object({
          ok: v.literal(true),
          organizationName: v.string(),
          replacesOther: v.boolean(),
          /** Present with `replacesOther`; echo it to confirm replacing. */
          replacementRef: v.optional(v.string()),
        }),
      ),
    ),
  }),
  ...selfGate,
  target: { table: "staffLineBindings" },
  handler: async (ctx, args) => {
    // eslint-disable-next-line convex/no-clock-in-query -- Link attempts expire, and chat topics follow roles that start and end.
    const now = Date.now();
    const tdb = ctx.tenantDb;
    const actor = ctx.tenant.actor._id;
    const membershipId = ctx.tenant.membership._id;
    const connection = await connectionOf(tdb);
    const { roles, topics } = await memberChat(tdb, membershipId, actor, now);
    const available = usable(connection) && topics.length > 0;
    const linked = await memberBinding(tdb, membershipId);
    const latest = await latestForMember(tdb, membershipId);
    const status = linked
      ? ("linked" as const)
      : (await stillLinking(tdb, connection, latest, now))
        ? ("linking" as const)
        : latest?.state === "failed"
          ? ("failed" as const)
          : ("none" as const);
    let link;
    if (args.link !== undefined) {
      const preview = await linkPreview(ctx, args.link, now);
      link = preview.ok
        ? {
            ok: true as const,
            organizationName: ctx.tenant.organization.name,
            replacesOther: preview.other !== null,
            ...(preview.replacementRef === undefined
              ? {}
              : { replacementRef: preview.replacementRef }),
          }
        : { ok: false as const };
    }
    return {
      available,
      topics,
      memberName: (await ctx.members.displayName(actor)) ?? "",
      roleNames: roles.map(({ name }) => name),
      roles,
      ...(linked
        ? { linkedAt: linked.linkedAt, reachable: linked.reachable }
        : {}),
      status,
      ...(available ? { basicId: connection.basicId } : {}),
      ...(link === undefined ? {} : { link }),
    };
  },
});

export const confirmLink = mutationWithOrg({
  args: {
    link: v.string(),
    replace: v.optional(v.boolean()),
    replacementRef: v.optional(v.string()),
  },
  returns: v.union(
    v.object({ ok: v.literal(true), redirectUrl: v.string() }),
    v.object({
      ok: v.literal(false),
      code: v.union(
        v.literal("LINK_UNAVAILABLE"),
        v.literal("LINKED_ELSEWHERE"),
        v.literal("REPLACEMENT_CHANGED"),
      ),
    }),
  ),
  ...selfGate,
  target: { table: "staffLineLinkAttempts" },
  handler: async (ctx, args) => {
    const preview = await linkPreview(ctx, args.link, Date.now());
    if (!preview.ok || preview.attempt.state !== "issued")
      return { ok: false as const, code: "LINK_UNAVAILABLE" as const };
    const { attempt, other, replacementRef } = preview;
    // Consent counts only for the exact binding the user was shown; a stale
    // consent is refused even when the conflict has since disappeared.
    if (other === null) {
      if (args.replace || args.replacementRef !== undefined)
        return { ok: false as const, code: "REPLACEMENT_CHANGED" as const };
    } else if (!args.replace) {
      return { ok: false as const, code: "LINKED_ELSEWHERE" as const };
    } else if (args.replacementRef !== replacementRef) {
      return { ok: false as const, code: "REPLACEMENT_CHANGED" as const };
    }
    const nonce = randomToken(32);
    // From here the callback only executes this record.
    await ctx.tenantDb.patch("staffLineLinkAttempts", attempt._id, {
      state: "confirmed",
      membershipId: ctx.tenant.membership._id,
      userId: ctx.tenant.actor._id,
      fenceGeneration: await fenceOf(ctx.tenantDb, ctx.tenant.membership._id),
      nonceHash: await sha256(nonce),
      replace:
        other === null
          ? undefined
          : { bindingId: other._id, generation: other.generation },
    });
    const url = new URL(ACCOUNT_LINK_URL);
    url.searchParams.set("linkToken", attempt.linkHandle);
    url.searchParams.set("nonce", nonce);
    return { ok: true as const, redirectUrl: url.toString() };
  },
});

export const unlink = mutationWithOrg({
  args: {},
  returns: v.object({ unlinked: v.boolean() }),
  ...selfGate,
  target: { table: "staffLineBindings" },
  handler: async (ctx) => {
    const unlinked = await revokeMember(
      ctx.tenantDb,
      ctx.tenant.membership._id,
      "SELF_UNLINK",
    );
    await kickMenuSync(ctx.scheduler, ctx.tenantDb);
    return { unlinked };
  },
});
