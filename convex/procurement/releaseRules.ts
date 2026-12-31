import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import {
  DEFAULT_RELEASE_TIME_ZONE,
  RELEASE_LIMITS,
  isRefused,
  modeTransition,
  releaseDay,
  ruleNumbers,
} from "../model/procurement/autoRelease";
import { isProcurementCurrency } from "../model/procurement/money";
import { ok } from "../model/result";
import { scopedRows } from "./destinations";
import { text } from "./orders";
import {
  ORGANIZATION_SCOPE,
  basisReader,
  canEnableRelease,
  currentRule,
  decisionView,
  describeDecision,
  ledgerTotals,
  loadLedger,
  loadPause,
  type ReleaseRule,
} from "./releasePolicy";
import { releaseMode, releaseScope } from "./schema";
import {
  RELEASE_ADMIN,
  commandOutcome,
  loadSettings,
  nameReader,
  refuse,
  runCommand,
  supplierDirectory,
} from "./shared";

/*
 * Automatic release administration (`procurement.release.manage`): the
 * versioned organization and supplier rules, the day's reservations, the
 * decision log and the dispatch pause. Publishing a rule appends its next
 * immutable version. Only the policy owner or a policy administrator may
 * publish an enabled version or resume dispatch; anyone who manages
 * release may turn a rule down or pause.
 */

const HISTORY_LIMIT = 10;
const DECISION_LIMIT = 50;

type Decision = Doc<"procurementReleaseDecisions">;

const person = v.object({ userId: v.string(), name: v.string() });
const ruleView = v.object({
  ruleId: v.string(),
  scope: releaseScope,
  version: v.number(),
  mode: releaseMode,
  currency: v.string(),
  perOrderLimitMinor: v.number(),
  dailyLimitMinor: v.optional(v.number()),
  windowDays: v.optional(v.number()),
  priceVarianceBasisPoints: v.optional(v.number()),
  timeZone: v.optional(v.string()),
  note: v.optional(v.string()),
  createdAt: v.number(),
  createdBy: person,
});
const pauseView = v.object({
  paused: v.boolean(),
  /** 0 until the scope is first paused. */
  version: v.number(),
  changedAt: v.optional(v.number()),
  changedBy: v.optional(person),
  note: v.optional(v.string()),
});

type Names = ReturnType<typeof nameReader>;

async function describeRule(names: Names, row: ReleaseRule) {
  return {
    ruleId: row._id,
    scope: row.scope,
    version: row.version,
    mode: row.mode,
    currency: row.currency,
    perOrderLimitMinor: row.perOrderLimitMinor,
    ...(row.dailyLimitMinor === undefined
      ? {}
      : { dailyLimitMinor: row.dailyLimitMinor }),
    ...(row.windowDays === undefined ? {} : { windowDays: row.windowDays }),
    ...(row.priceVarianceBasisPoints === undefined
      ? {}
      : { priceVarianceBasisPoints: row.priceVarianceBasisPoints }),
    ...(row.timeZone === undefined ? {} : { timeZone: row.timeZone }),
    ...(row.note === undefined ? {} : { note: row.note }),
    createdAt: row.createdAt,
    createdBy: {
      userId: row.createdByUserId,
      name: await names(row.createdByUserId),
    },
  };
}

async function describePause(
  names: Names,
  row: Doc<"procurementDispatchPauses"> | null,
) {
  if (row === null) return { paused: false, version: 0 };
  return {
    paused: row.paused,
    version: row.version,
    changedAt: row.changedAt,
    changedBy: {
      userId: row.changedByUserId,
      name: await names(row.changedByUserId),
    },
    ...(row.note === undefined ? {} : { note: row.note }),
  };
}

export const overview = queryWithOrg({
  ...RELEASE_ADMIN,
  target: { table: "procurementReleaseRules" },
  args: { supplierNamePrefix: v.optional(v.string()) },
  returns: v.object({
    configured: v.boolean(),
    /** The viewer may publish an enabled version and resume dispatch. */
    canEnable: v.boolean(),
    organization: v.object({
      current: v.optional(ruleView),
      history: v.array(ruleView),
      pause: pauseView,
      /** The current organization-local day's reservations. */
      usage: v.optional(
        v.object({
          day: v.string(),
          currency: v.string(),
          reservedMinor: v.number(),
          simulatedMinor: v.number(),
          dailyLimitMinor: v.number(),
        }),
      ),
    }),
    suppliers: v.array(
      v.object({
        supplierId: v.string(),
        name: v.string(),
        status: v.union(v.literal("ACTIVE"), v.literal("INACTIVE")),
        currency: v.string(),
        contactEmailVerified: v.boolean(),
        dispatchOptIn: v.boolean(),
        rule: v.optional(ruleView),
        pause: pauseView,
      }),
    ),
  }),
  handler: async (ctx, { supplierNamePrefix }) => {
    const names = nameReader(ctx);
    const [settings, history, pause, suppliers, canEnable] = await Promise.all([
      loadSettings(ctx.tenantDb),
      ctx.tenantDb
        .byIndex<ReleaseRule>(
          "procurementReleaseRules",
          "by_orgId_scopeKey_version",
          [{ field: "scopeKey", value: ORGANIZATION_SCOPE }],
        )
        .take(HISTORY_LIMIT, "desc"),
      loadPause(ctx, ORGANIZATION_SCOPE),
      supplierDirectory(ctx.tenantDb, supplierNamePrefix),
      canEnableRelease(ctx),
    ]);
    const current = history[0];
    const day =
      current === undefined
        ? null
        : // eslint-disable-next-line convex/no-clock-in-query -- Only picks today's usage, and the answer names its day. For the policy owner the approver check reads the clock too.
          releaseDay(Date.now(), current.timeZone ?? DEFAULT_RELEASE_TIME_ZONE);
    const ledger =
      current !== undefined && day?.ok
        ? ledgerTotals(await loadLedger(ctx, day.value, current.currency))
        : null;
    return {
      configured: settings !== null,
      canEnable,
      organization: {
        ...(current === undefined
          ? {}
          : { current: await describeRule(names, current) }),
        history: await Promise.all(
          history.map((row) => describeRule(names, row)),
        ),
        pause: await describePause(names, pause),
        ...(ledger === null || !day?.ok || current === undefined
          ? {}
          : {
              usage: {
                day: day.value,
                currency: current.currency,
                ...ledger,
                dailyLimitMinor: current.dailyLimitMinor ?? 0,
              },
            }),
      },
      suppliers: await Promise.all(
        suppliers.map(async (row) => {
          const [rule, supplierPause] = await Promise.all([
            currentRule(ctx, row._id),
            loadPause(ctx, row._id),
          ]);
          return {
            supplierId: row._id,
            name: row.name,
            status: row.status,
            currency: row.currency,
            contactEmailVerified:
              row.contactEmail !== undefined &&
              row.contactVerification?.email === row.contactEmail,
            dispatchOptIn: row.dispatchOptIn !== undefined,
            ...(rule === null ? {} : { rule: await describeRule(names, rule) }),
            pause: await describePause(names, supplierPause),
          };
        }),
      ),
    };
  },
});

/**
 * The latest automatic decisions on orders at destinations the viewer
 * reaches, dry runs included, newest first. Scope applies before the bound,
 * and a repeat-order basis elsewhere is left out of each explanation.
 */
export const decisions = queryWithOrg({
  ...RELEASE_ADMIN,
  target: { table: "procurementReleaseDecisions" },
  args: {},
  returns: v.object({ items: v.array(decisionView), isDone: v.boolean() }),
  handler: async (ctx) => {
    const found = await scopedRows(ctx, (destination) =>
      (destination === undefined
        ? ctx.tenantDb.byIndex<Decision>(
            "procurementReleaseDecisions",
            "by_orgId_evaluatedAt",
          )
        : ctx.tenantDb.byIndex<Decision>(
            "procurementReleaseDecisions",
            "by_orgId_destinationWarehouseId_evaluatedAt",
            [{ field: "destinationWarehouseId", value: destination }],
          )
      ).take(DECISION_LIMIT + 1, "desc"),
    );
    const rows = [...found.rows].sort((a, b) => b.evaluatedAt - a.evaluatedAt);
    const basis = basisReader(ctx);
    return {
      items: await Promise.all(
        rows
          .slice(0, DECISION_LIMIT)
          .map(async (row) =>
            describeDecision(
              row,
              row.dispatchId === undefined
                ? null
                : await ctx.tenantDb.get<Doc<"procurementDispatches">>(
                    "procurementDispatches",
                    row.dispatchId,
                  ),
              await basis(row),
            ),
          ),
      ),
      isDone: found.complete && rows.length <= DECISION_LIMIT,
    };
  },
});

/**
 * Publish the next immutable version of the organization rule, or of one
 * supplier's rule when `supplierId` is given. `expectedVersion` is the
 * version in force (0 for the first).
 */
export const publishRule = mutationWithOrg({
  ...RELEASE_ADMIN,
  target: { table: "procurementReleaseRules" },
  args: {
    requestId: v.string(),
    supplierId: v.optional(v.string()),
    expectedVersion: v.number(),
    mode: releaseMode,
    /** Organization currency. For a supplier, optionally confirm that currency. */
    currency: v.optional(v.string()),
    perOrderLimitMinor: v.number(),
    dailyLimitMinor: v.optional(v.number()),
    windowDays: v.optional(v.number()),
    priceVarianceBasisPoints: v.optional(v.number()),
    note: v.optional(v.string()),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: "procurement.releaseRule.publish",
        requestId,
        table: "procurementReleaseRules",
        fingerprint: input,
      },
      async (audit) => {
        if ((await loadSettings(ctx.tenantDb)) === null)
          return refuse("MODULE_NOT_CONFIGURED");
        const note = text(input.note, "note", RELEASE_LIMITS.note);
        if (!note.ok) return note;
        const supplierScope = input.supplierId !== undefined;
        const scopeKey = input.supplierId ?? ORGANIZATION_SCOPE;
        const [current, organization] = await Promise.all([
          currentRule(ctx, scopeKey),
          currentRule(ctx, ORGANIZATION_SCOPE),
        ]);
        if ((current?.version ?? 0) !== input.expectedVersion)
          return refuse("VERSION_CONFLICT");
        let currency: string;
        if (supplierScope) {
          const supplier = await ctx.tenantDb.get<Doc<"procurementSuppliers">>(
            "procurementSuppliers",
            input.supplierId!,
          );
          if (supplier === null)
            return refuse("REFERENCE_NOT_FOUND", "supplierId");
          if (organization === null)
            return refuse("ORGANIZATION_RULE_REQUIRED");
          for (const field of [
            "dailyLimitMinor",
            "windowDays",
            "priceVarianceBasisPoints",
          ] as const)
            if (input[field] !== undefined)
              return refuse("FIELD_INVALID", field);
          if (
            supplier.currency !== organization.currency ||
            (input.currency !== undefined &&
              input.currency !== organization.currency)
          )
            return refuse("CURRENCY_MISMATCH");
          currency = organization.currency;
        } else {
          if (!isProcurementCurrency(input.currency))
            return refuse("FIELD_INVALID", "currency");
          for (const field of [
            "dailyLimitMinor",
            "windowDays",
            "priceVarianceBasisPoints",
          ] as const)
            if (input[field] === undefined)
              return refuse("FIELD_INVALID", field);
          currency = input.currency;
        }
        const numbers = ruleNumbers({
          perOrderLimitMinor: input.perOrderLimitMinor,
          ...(input.dailyLimitMinor === undefined
            ? {}
            : { dailyLimitMinor: input.dailyLimitMinor }),
          ...(input.windowDays === undefined
            ? {}
            : { windowDays: input.windowDays }),
          ...(input.priceVarianceBasisPoints === undefined
            ? {}
            : { varianceBasisPoints: input.priceVarianceBasisPoints }),
        });
        if (!numbers.ok) return refuse("FIELD_INVALID", numbers.error.field);
        const transition = modeTransition(
          current?.mode,
          input.mode,
          input.mode === "ENABLED" && (await canEnableRelease(ctx)),
        );
        if (isRefused(transition)) return refuse(transition.refused);

        if (input.mode === "ENABLED") {
          if (
            current === null ||
            current.currency !== currency ||
            current.perOrderLimitMinor !== input.perOrderLimitMinor ||
            current.dailyLimitMinor !== input.dailyLimitMinor ||
            current.windowDays !== input.windowDays ||
            current.priceVarianceBasisPoints !== input.priceVarianceBasisPoints
          )
            return refuse("DRY_RUN_REQUIRED");
          if (current.mode === "DRY_RUN") {
            const field = supplierScope
              ? "supplierRule.ruleId"
              : "organizationRule.ruleId";
            const [evidence] = await ctx.tenantDb
              .byIndex<Doc<"procurementReleaseDecisions">>(
                "procurementReleaseDecisions",
                supplierScope
                  ? "by_orgId_supplierRule_outcome"
                  : "by_orgId_organizationRule_outcome",
                [
                  { field, value: current._id },
                  { field: "outcome", value: "WOULD_RELEASE" },
                ],
              )
              .take(1);
            if (evidence === undefined) return refuse("DRY_RUN_REQUIRED");
          }
        }

        const id = await ctx.tenantDb.insert("procurementReleaseRules", {
          scope: supplierScope
            ? ("SUPPLIER" as const)
            : ("ORGANIZATION" as const),
          scopeKey,
          ...(supplierScope ? { supplierId: input.supplierId } : {}),
          version: (current?.version ?? 0) + 1,
          mode: input.mode,
          currency,
          perOrderLimitMinor: input.perOrderLimitMinor,
          ...(supplierScope
            ? {}
            : {
                dailyLimitMinor: input.dailyLimitMinor,
                windowDays: input.windowDays,
                priceVarianceBasisPoints: input.priceVarianceBasisPoints,
                timeZone: DEFAULT_RELEASE_TIME_ZONE,
              }),
          ...(note.value === undefined ? {} : { note: note.value }),
          createdAt: Date.now(),
          createdByUserId: ctx.tenant.actor._id,
        });
        await audit(id, ["version", "mode", "perOrderLimitMinor"]);
        return ok(id);
      },
    ),
});

/**
 * Pause or resume supplier dispatch for the organization, or for one
 * supplier. A pause stops new claims and new automatic queuing; sends
 * already in flight still settle and reconcile. Resuming is explicit and
 * needs the policy owner or a policy administrator.
 */
export const setPause = mutationWithOrg({
  ...RELEASE_ADMIN,
  target: { table: "procurementDispatchPauses" },
  args: {
    requestId: v.string(),
    supplierId: v.optional(v.string()),
    paused: v.boolean(),
    /** The pause version seen; 0 before the scope was first paused. */
    expectedVersion: v.number(),
    note: v.optional(v.string()),
  },
  returns: commandOutcome,
  handler: (ctx, { requestId, ...input }) =>
    runCommand(
      ctx,
      {
        operation: input.paused
          ? "procurement.dispatch.pause"
          : "procurement.dispatch.resume",
        requestId,
        table: "procurementDispatchPauses",
        fingerprint: input,
      },
      async (audit) => {
        if ((await loadSettings(ctx.tenantDb)) === null)
          return refuse("MODULE_NOT_CONFIGURED");
        const note = text(input.note, "note", RELEASE_LIMITS.note);
        if (!note.ok) return note;
        if (
          input.supplierId !== undefined &&
          (await ctx.tenantDb.get("procurementSuppliers", input.supplierId)) ===
            null
        )
          return refuse("REFERENCE_NOT_FOUND", "supplierId");
        const scopeKey = input.supplierId ?? ORGANIZATION_SCOPE;
        const row = await loadPause(ctx, scopeKey);
        if ((row?.version ?? 0) !== input.expectedVersion)
          return refuse("VERSION_CONFLICT");
        if ((row?.paused ?? false) === input.paused)
          return refuse("NO_CHANGES");
        if (!input.paused && !(await canEnableRelease(ctx)))
          return refuse("RESUME_NOT_ALLOWED");
        const now = Date.now();
        const fields = {
          paused: input.paused,
          note: note.value,
          changedAt: now,
          changedByUserId: ctx.tenant.actor._id,
        };
        if (row === null) {
          const id = await ctx.tenantDb.insert("procurementDispatchPauses", {
            scopeKey,
            ...(input.supplierId === undefined
              ? {}
              : { supplierId: input.supplierId }),
            ...Object.fromEntries(
              Object.entries(fields).filter(([, value]) => value !== undefined),
            ),
            version: 1,
          });
          await audit(id, ["paused"]);
          return ok(id);
        }
        await ctx.tenantDb.patch("procurementDispatchPauses", row._id, {
          ...fields,
          version: row.version + 1,
        });
        await audit(row._id, ["paused"]);
        return ok(row._id);
      },
    ),
});
