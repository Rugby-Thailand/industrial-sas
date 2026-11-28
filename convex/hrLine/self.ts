/**
 * Signed-in web side of HR LINE: the LINE profile status, the bind page and
 * the `?ref=` handoff. Each function resolves the actor and organization
 * from the session (the wrapper also requires `hr.self.access`); nothing in
 * a URL or argument identifies a user, employee or organization.
 */
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  bindingLive,
  connectionOf,
  employeeBinding,
  fenceOf,
  linkedEmployeeOf,
  revokeBinding,
  senderBinding,
  userBindings,
} from "./bindings";
import {
  connectionLive,
  employeeEligible,
  isRef,
  randomToken,
  SELF_ACCESS,
  sha256,
  TARGET_PATHS,
  type Attempt,
  type Binding,
  type Connection,
  type Handoff,
} from "./policy";
import { hrLineTarget } from "./schema";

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
      employee: Doc<"hrEmployees">;
      other: Binding | null;
      /** Opaque consent handle for `other`; compared, never decoded. */
      replacementRef?: string;
    };

/**
 * Binds replace consent to this attempt and the exact binding id and
 * generation the user saw, so any later change makes the consent stale.
 */
const replacementRefOf = (attempt: Attempt, other: Binding) =>
  sha256(`hr-line-replace:${attempt._id}:${other._id}:${other.generation}`);

/** Every §8.2 step-2 check for the signed-in actor; failures are uniform. */
async function linkPreview(
  ctx: TenantFunctionContext,
  ref: string,
  now: number,
): Promise<Preview> {
  const fail = { ok: false as const };
  if (!isRef(ref)) return fail;
  const tdb = ctx.tenantDb;
  const actor = ctx.tenant.actor._id as Id<"users">;
  const attempt = await tdb
    .byIndex<Attempt>("hrLineLinkAttempts", "by_orgId_refHash", [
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
  const [latest] = await tdb
    .byIndex<Attempt>(
      "hrLineLinkAttempts",
      "by_orgId_connectionId_lineUserId_seq",
      [
        { field: "connectionId", value: connection._id },
        { field: "lineUserId", value: attempt.lineUserId },
      ],
    )
    .take(1, "desc");
  if (latest?._id !== attempt._id) return fail;
  const employee = await linkedEmployeeOf(tdb, actor);
  if (!employeeEligible(employee, actor, ctx.tenant.organization, now))
    return fail;
  // A confirmed attempt is reusable only under the exact employee and fence
  // it recorded; any fence move (unlink, offboard, membership loss) ends it.
  if (
    attempt.state === "confirmed" &&
    (attempt.employeeId !== employee._id ||
      attempt.fenceGeneration !== (await fenceOf(tdb, employee._id)))
  )
    return fail;
  // A LINE account already bound elsewhere is never silently reassigned.
  if ((await senderBinding(tdb, connection._id, attempt.lineUserId)) !== null)
    return fail;
  const other = await employeeBinding(tdb, connection._id, employee._id);
  return other === null
    ? { ok: true, attempt, employee, other }
    : {
        ok: true,
        attempt,
        employee,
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
    attempt.employeeId !== undefined &&
    attempt.fenceGeneration === (await fenceOf(tdb, attempt.employeeId))
  );
}

export const context = queryWithOrg({
  args: { link: v.optional(v.string()) },
  returns: v.object({
    available: v.boolean(),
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
          employeeName: v.string(),
          organizationName: v.string(),
          replacesOther: v.boolean(),
          /** Present with `replacesOther`; echo it to confirm replacing. */
          replacementRef: v.optional(v.string()),
        }),
      ),
    ),
  }),
  permissionCode: SELF_ACCESS,
  target: { table: "hrLineBindings" },
  handler: async (ctx, args) => {
    const now = Date.now();
    const tdb = ctx.tenantDb;
    const actor = ctx.tenant.actor._id as Id<"users">;
    const connection = await connectionOf(tdb);
    const available = usable(connection);
    const linked = (await userBindings(tdb, actor)).some(
      (binding) => available && binding.connectionId === connection._id,
    );
    const [latest] = await tdb
      .byIndex<Attempt>("hrLineLinkAttempts", "by_orgId_userId_createdAt", [
        { field: "userId", value: actor },
      ])
      .take(1, "desc");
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
            employeeName: preview.employee.displayName,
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
      status,
      ...(available ? { basicId: connection.basicId } : {}),
      ...(link === undefined ? {} : { link }),
    };
  },
});

export const confirmLink = mutationWithOrg({
  args: {
    link: v.string(),
    replace: v.boolean(),
    replacementRef: v.optional(v.string()),
  },
  returns: v.union(
    v.object({ ok: v.literal(true), redirectUrl: v.string() }),
    v.object({
      ok: v.literal(false),
      code: v.union(
        v.literal("LINK_UNAVAILABLE"),
        v.literal("REPLACE_REQUIRED"),
        v.literal("REPLACEMENT_CHANGED"),
      ),
    }),
  ),
  permissionCode: SELF_ACCESS,
  target: { table: "hrLineLinkAttempts" },
  handler: async (ctx, args) => {
    const preview = await linkPreview(ctx, args.link, Date.now());
    if (!preview.ok)
      return { ok: false as const, code: "LINK_UNAVAILABLE" as const };
    const { attempt, employee, other, replacementRef } = preview;
    // Consent counts only for the exact binding the user was shown; a stale
    // consent is refused even when the conflict has since disappeared.
    if (other === null) {
      if (args.replace || args.replacementRef !== undefined)
        return { ok: false as const, code: "REPLACEMENT_CHANGED" as const };
    } else if (!args.replace) {
      return { ok: false as const, code: "REPLACE_REQUIRED" as const };
    } else if (args.replacementRef !== replacementRef) {
      return { ok: false as const, code: "REPLACEMENT_CHANGED" as const };
    }
    const nonce = randomToken(32);
    // From here the callback only executes this record (§8.2 step 4).
    await ctx.tenantDb.patch("hrLineLinkAttempts", attempt._id, {
      state: "confirmed",
      employeeId: employee._id,
      userId: ctx.tenant.actor._id,
      fenceGeneration: await fenceOf(ctx.tenantDb, employee._id),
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

export const resolveHandoff = mutationWithOrg({
  args: { ref: v.string() },
  returns: v.union(
    v.object({ ok: v.literal(false) }),
    v.object({
      ok: v.literal(true),
      handoffId: v.string(),
      target: hrLineTarget,
      path: v.string(),
      fixedType: v.optional(v.literal("PERSONAL")),
    }),
  ),
  permissionCode: SELF_ACCESS,
  target: { table: "hrLineHandoffs" },
  handler: async (ctx, args) => {
    const fail = { ok: false as const };
    if (!isRef(args.ref)) return fail;
    const now = Date.now();
    const tdb = ctx.tenantDb;
    const actor = ctx.tenant.actor._id;
    const handoff = await tdb
      .byIndex<Handoff>("hrLineHandoffs", "by_orgId_refHash", [
        { field: "refHash", value: await sha256(args.ref) },
      ])
      .unique();
    if (
      handoff === null ||
      handoff.expiresAt <= now ||
      handoff.userId !== actor
    )
      return fail;
    const connection = await connectionOf(tdb);
    if (
      !usable(connection) ||
      connection._id !== handoff.connectionId ||
      connection.revision !== handoff.connectionRevision
    )
      return fail;
    const binding = await bindingLive(
      tdb,
      ctx.tenant.organization,
      {
        connectionId: handoff.connectionId,
        bindingId: handoff.bindingId,
        generation: handoff.bindingGeneration,
      },
      now,
    );
    if (
      binding === null ||
      binding.userId !== actor ||
      binding.employeeId !== handoff.employeeId
    )
      return fail;
    return {
      ok: true as const,
      handoffId: handoff._id,
      target: handoff.target,
      path: TARGET_PATHS[handoff.target],
      ...(handoff.target === "PERSONAL_LEAVE"
        ? { fixedType: "PERSONAL" as const }
        : {}),
    };
  },
});

export const unlink = mutationWithOrg({
  args: {},
  returns: v.object({ unlinked: v.boolean() }),
  permissionCode: SELF_ACCESS,
  target: { table: "hrLineBindings" },
  handler: async (ctx) => {
    const bindings = await userBindings(
      ctx.tenantDb,
      ctx.tenant.actor._id as Id<"users">,
    );
    for (const binding of bindings)
      await revokeBinding(ctx.tenantDb, binding, "SELF_UNLINK");
    return { unlinked: bindings.length > 0 };
  },
});
