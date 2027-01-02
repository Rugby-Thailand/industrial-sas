import type { GenericDatabaseReader, UserIdentity } from "convex/server";
import type { Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  decideAuthorization,
  NO_AUTHORIZATION_POLICY_FACTS,
  resolveAuthorizationFacts,
} from "../lib/authorization";
import { createConvexAuthorizationLookups } from "../lib/authorizationLookupsConvex";
import {
  CUSTOMER_LINE_PERMISSION,
  PERMISSIONS_BY_CODE,
} from "../lib/permissions";
import { appOrigin } from "../lib/appOrigin";
import { resolveTenantContext } from "../lib/tenantContext";
import { createConvexTenantContextLookups } from "../lib/tenantContextLookups";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import { defaultNote } from "../model/customerLine/chats";
import type { DataModel } from "../schema";
import type { messageReason } from "./schema";

export const LIMITS = Object.freeze({
  page: 50,
  events: 100,
  accountName: 100,
  lineId: 64,
  /** One call to LINE fits in a lease. */
  leaseMs: 60_000,
  /** LINE keeps a retry key for 24h; stay well inside it. */
  retryWindowMs: 23 * 60 * 60 * 1000,
});

export const WEBHOOK_PATH_PREFIX = "/webhooks/customer-line/";

/** Grants each LINE capability needs, always together with customer read. */
export const CAPABILITY_GRANTS = Object.freeze({
  read: [NAVIGATION_PERMISSION.customers, CUSTOMER_LINE_PERMISSION.read],
  manageGroups: [
    NAVIGATION_PERMISSION.customers,
    CUSTOMER_LINE_PERMISSION.read,
    CUSTOMER_LINE_PERMISSION.manageGroups,
  ],
  send: [
    NAVIGATION_PERMISSION.customers,
    CUSTOMER_LINE_PERMISSION.read,
    CUSTOMER_LINE_PERMISSION.send,
  ],
  manageConnection: [
    NAVIGATION_PERMISSION.customers,
    CUSTOMER_LINE_PERMISSION.manageConnection,
  ],
} as const);

type Reader = GenericDatabaseReader<DataModel>;

/**
 * Whether a persisted actor still holds every code right now: active
 * organization, user and membership, through an active role. Used where no
 * caller identity exists (the send worker) or to recheck a stale grant.
 */
export async function actorHoldsAll(
  db: Reader,
  orgId: Id<"organizations">,
  actorUserId: Id<"users">,
  codes: readonly string[],
  /** Where a right counts that somebody can have in one warehouse only. */
  warehouseId?: Id<"warehouses">,
): Promise<boolean> {
  const now = Date.now();
  const [organization, user] = await Promise.all([
    db.get("organizations", orgId),
    db.get("users", actorUserId),
  ]);
  if (organization?.status !== "ACTIVE" || user?.status !== "ACTIVE")
    return false;
  const requestId = crypto.randomUUID();
  const lookups = createConvexAuthorizationLookups({ db }, requestId);
  const membership = await lookups.findMembership({
    orgId,
    userId: actorUserId,
  });
  if (membership === null) return false;
  for (const code of codes) {
    const permission = PERMISSIONS_BY_CODE.get(code);
    if (
      permission === undefined ||
      (permission.scope !== "ORG" && warehouseId === undefined)
    )
      return false;
    const where =
      permission.scope === "ORG" || warehouseId === undefined
        ? {}
        : { targetWarehouseId: warehouseId };
    const facts = await resolveAuthorizationFacts({
      permission,
      orgId,
      actorUserId,
      membershipId: membership._id,
      ...where,
      now,
      lookups,
    });
    if (!facts.ok) return false;
    const decision = decideAuthorization({
      permission,
      actorUserId,
      facts: facts.facts,
      policy: NO_AUTHORIZATION_POLICY_FACTS,
      ...where,
      now,
    });
    if (!decision.allowed) return false;
  }
  return true;
}

export interface TrustedActor {
  readonly orgId: Id<"organizations">;
  readonly actorId: Id<"users">;
}

/**
 * The caller's active organization and actor, from the authenticated
 * identity only, when they hold every code. Never trusts client fields.
 */
export async function trustedActor(
  ctx: {
    readonly db: Reader;
    readonly auth: { getUserIdentity(): Promise<UserIdentity | null> };
  },
  codes: readonly string[],
): Promise<TrustedActor | null> {
  const requestId = crypto.randomUUID();
  const resolved = await resolveTenantContext({
    requestId,
    identity: await ctx.auth.getUserIdentity(),
    lookups: createConvexTenantContextLookups(ctx, requestId),
  });
  if (!resolved.ok) return null;
  const orgId = resolved.context.organization._id;
  const actorId = resolved.context.actor._id;
  return (await actorHoldsAll(ctx.db, orgId, actorId, codes))
    ? { orgId, actorId }
    : null;
}

/** Recheck that a caller-claimed org/actor is the authenticated one. */
export async function confirmActor(
  ctx: Parameters<typeof trustedActor>[0],
  claimed: { readonly orgId: string; readonly actorId: string },
  codes: readonly string[],
): Promise<TrustedActor | null> {
  const actor = await trustedActor(ctx, codes);
  return actor !== null &&
    actor.orgId === claimed.orgId &&
    actor.actorId === claimed.actorId
    ? actor
    : null;
}

export type Connection = Doc<"customerLineConnections">;
export type Chat = Doc<"customerLineChats">;
/** What a function may write on a chat. */
export type ChatFields = Partial<Omit<Chat, "_id" | "_creationTime" | "orgId">>;
export type Person = Doc<"customerLinePeople">;
export type Message = Doc<"customerLineMessages">;

/**
 * Why nothing can be sent to this chat now, or null. A chat nobody linked can
 * be answered, as the customer may be a new one. A paper is for one customer
 * (`paperFor`), so it only goes to a chat that is theirs.
 */
export function sendProblem(
  chat: Chat | null,
  connection: Connection | null,
  customer: Doc<"customers"> | null,
  paperFor?: Id<"customers">,
): Infer<typeof messageReason> | null {
  if (chat === null || chat.state === "NOT_CUSTOMER" || chat.away)
    return "LINE_CHAT_CLOSED";
  if (
    connection?._id !== chat.connectionId ||
    connection.orgId !== chat.orgId ||
    connection.state !== "active" ||
    connection.sealedSender === undefined
  )
    return "LINE_CONNECTION_CLOSED";
  if (chat.state === "NEW" && paperFor === undefined) return null;
  return customer !== null &&
    customer._id === chat.customerId &&
    customer.orgId === chat.orgId &&
    customer.status === "ACTIVE" &&
    (paperFor === undefined || paperFor === customer._id)
    ? null
    : "LINE_CUSTOMER_CHANGED";
}

export function projectConnection(connection: Connection) {
  return {
    _id: connection._id,
    name: connection.name,
    basicId: connection.basicId,
    state: connection.state,
    webhookPath: `${WEBHOOK_PATH_PREFIX}${connection.webhookKey}`,
    identityVerifiedAt: connection.identityVerifiedAt,
    ...(connection.webhookVerifiedAt === undefined
      ? {}
      : { webhookVerifiedAt: connection.webhookVerifiedAt }),
    ...(connection.testSentAt === undefined
      ? {}
      : { testSentAt: connection.testSentAt }),
    ...(connection.note === undefined ? {} : { note: connection.note }),
    defaultNote: defaultNote(connection.name, appOrigin()),
  };
}
