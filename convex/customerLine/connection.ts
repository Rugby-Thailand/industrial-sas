/** The Official Account customers write to: who may do what, and its state. */
import { v } from "convex/values";

import { grantedPermissionsAmong } from "../lib/navigationGrants";
import { CUSTOMER_LINE_PERMISSION } from "../lib/permissions";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import { CHAT_LIMITS, wellFormed } from "../model/customerLine/chats";
import {
  CAPABILITY_GRANTS,
  projectConnection,
  type Connection,
} from "./policy";
import { connectionState } from "./schema";
import { connectionView, mutationResult } from "./validators";

export const refused = (code: string) => ({ code });

export async function holds(
  ctx: TenantFunctionContext,
  codes: readonly string[],
): Promise<boolean> {
  const granted = await grantedPermissionsAmong(ctx, codes);
  return codes.every((code) => granted.includes(code));
}

/** Whether this person may answer customers in LINE. */
export const mayAnswer = (ctx: TenantFunctionContext) =>
  holds(ctx, CAPABILITY_GRANTS.send);

export async function primaryConnection(
  ctx: TenantFunctionContext,
): Promise<Connection | null> {
  const rows = await ctx.tenantDb
    .byIndex<Connection>("customerLineConnections", "by_orgId_primary", [
      { field: "primary", value: true },
    ])
    .take(2);
  // More than one primary is a broken invariant; show none rather than guess.
  return rows.length === 1 ? rows[0]! : null;
}

export const viewer = queryWithOrg({
  permissionCode: NAVIGATION_PERMISSION.customers,
  target: { table: "customerLineChats" },
  args: {},
  returns: v.object({
    canRead: v.boolean(),
    canManageGroups: v.boolean(),
    canSend: v.boolean(),
    canManageConnection: v.boolean(),
  }),
  handler: async (ctx) => {
    const granted = new Set<string>(
      await grantedPermissionsAmong(ctx, [
        CUSTOMER_LINE_PERMISSION.read,
        CUSTOMER_LINE_PERMISSION.manageGroups,
        CUSTOMER_LINE_PERMISSION.send,
        CUSTOMER_LINE_PERMISSION.manageConnection,
      ]),
    );
    const canRead = granted.has(CUSTOMER_LINE_PERMISSION.read);
    return {
      canRead,
      canManageGroups:
        canRead && granted.has(CUSTOMER_LINE_PERMISSION.manageGroups),
      canSend: canRead && granted.has(CUSTOMER_LINE_PERMISSION.send),
      canManageConnection: granted.has(
        CUSTOMER_LINE_PERMISSION.manageConnection,
      ),
    };
  },
});

export const getPrimaryConnection = queryWithOrg({
  permissionCode: CUSTOMER_LINE_PERMISSION.manageConnection,
  target: { table: "customerLineConnections" },
  args: {},
  returns: v.union(v.null(), connectionView),
  handler: async (ctx) => {
    if (!(await holds(ctx, CAPABILITY_GRANTS.manageConnection))) return null;
    const connection = await primaryConnection(ctx);
    return connection === null ? null : projectConnection(connection);
  },
});

/** Readiness and invite handle for staff without connection grants. */
export const getPrimaryConnectionSummary = queryWithOrg({
  permissionCode: CUSTOMER_LINE_PERMISSION.read,
  target: { table: "customerLineConnections" },
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      basicId: v.string(),
      state: connectionState,
    }),
  ),
  handler: async (ctx) => {
    if (!(await holds(ctx, CAPABILITY_GRANTS.read))) return null;
    const connection = await primaryConnection(ctx);
    if (connection === null) return null;
    const { name, basicId, state } = connection;
    return { name, basicId, state };
  },
});

const ownConnection = {
  permissionCode: CUSTOMER_LINE_PERMISSION.manageConnection,
  returns: mutationResult,
  target: {
    table: "customerLineConnections",
    id: ({ connectionId }: { connectionId: string }) => connectionId,
  },
} as const;

/** The words a new chat gets. Empty: the app's own again. */
export const setNote = mutationWithOrg({
  ...ownConnection,
  args: { connectionId: v.string(), note: v.string() },
  handler: async (ctx, { connectionId, note }) => {
    if (!(await holds(ctx, CAPABILITY_GRANTS.manageConnection)))
      return refused("FORBIDDEN");
    const connection = await ctx.tenantDb.get<Connection>(
      "customerLineConnections",
      connectionId,
    );
    if (connection === null) return refused("CONNECTION_NOT_FOUND");
    const words = wellFormed(note).trim();
    if (words.length > CHAT_LIMITS.note) return refused("INVALID_TEXT");
    await ctx.tenantDb.patch("customerLineConnections", connection._id, {
      note: words || undefined,
      updatedAt: Date.now(),
      updatedByUserId: ctx.tenant.actor._id,
    });
    return null;
  },
});

export const disconnectConnection = mutationWithOrg({
  ...ownConnection,
  args: { connectionId: v.string() },
  handler: async (ctx, { connectionId }) => {
    if (!(await holds(ctx, CAPABILITY_GRANTS.manageConnection)))
      return refused("FORBIDDEN");
    const connection = await ctx.tenantDb.get<Connection>(
      "customerLineConnections",
      connectionId,
    );
    if (connection === null) return refused("CONNECTION_NOT_FOUND");
    if (connection.state === "disconnected") return null;
    // The chats keep what they have; nothing comes in or goes out until a
    // reconnect proves the webhook and a test send again.
    await ctx.tenantDb.patch("customerLineConnections", connection._id, {
      state: "disconnected",
      revision: connection.revision + 1,
      sealedVerifier: undefined,
      sealedSender: undefined,
      webhookVerifiedAt: undefined,
      testSentAt: undefined,
      updatedAt: Date.now(),
      updatedByUserId: ctx.tenant.actor._id,
    });
    return null;
  },
});
