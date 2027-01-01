/** What the organization sets: the limit for a low price, and the reminder. */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import {
  createMasterDataRow,
  replayTenantWriteIfPresent,
  updateMasterDataRow,
} from "../lib/masterDataStore";
import {
  mutationWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import {
  refusal,
  writeContextOf,
  writeOutcomeValidator,
  written,
} from "../lib/writeEnvelope";
import { CODE } from "../model/authorization/featureRegistry";
import { ORDER_PERMISSION_CODES } from "../model/authorization/navigationPermissions";
import { DELIVERY_LIMITS, REMIND_DAYS } from "../model/sales/deliveries";
import { WHOLE_BPS } from "../model/sales/money";
import { limitOf, readSettings } from "./content";
import { limitFor, loweredLimit } from "./lowPrice";
import { personName } from "./lists";
import { defined, wholeNumber } from "./common";

type Settings = Doc<"salesSettings">;

/** Customer contact and the Cost maker are not told that there is a limit. */
export const PRICE_READERS = [
  CODE.quotations.setPrice,
  CODE.quotations.approvePrice,
] as const;

export const get = queryWithOrg({
  anyPermissionCodes: PRICE_READERS,
  target: { table: "salesSettings" },
  args: {
    /**
     * The reader's time, rounded (`reads.people`). Without it nobody is taken
     * for the only Price approver.
     */
    at: v.optional(v.number()),
  },
  returns: v.object({
    /** Hundredths of a percent of the price. */
    lowPriceBps: v.number(),
    /** What counts for a price the reader makes; higher after `lowered`. */
    mineBps: v.number(),
    /**
     * Somebody lowered it, and no other Price approver saved it since: for
     * their own prices `fromBps` counts.
     */
    lowered: v.optional(
      v.object({ by: v.string(), mine: v.boolean(), fromBps: v.number() }),
    ),
    /** 0 before anybody saved: the default counts. */
    version: v.number(),
  }),
  handler: async (ctx, { at }) => {
    const settings = await readSettings(ctx);
    const me = ctx.tenant.actor._id;
    const lowered = loweredLimit(settings);
    return defined({
      lowPriceBps: limitOf(settings),
      mineBps: await limitFor(ctx, settings, [me], at),
      lowered: lowered
        ? {
            by: await personName(ctx, lowered.byUserId),
            mine: lowered.byUserId === me,
            fromBps: lowered.beforeBps,
          }
        : undefined,
      version: settings?.version ?? 0,
    });
  },
});

/**
 * Counts from the next save of a price; a finished price keeps its yes. For
 * the prices of who lowers it, it counts after another Price approver saved it
 * too, also the same number (`limitFor`).
 */
export const save = mutationWithOrg({
  permissionCode: CODE.quotations.approvePrice,
  target: { table: "salesSettings" },
  args: {
    requestId: v.string(),
    lowPriceBps: v.number(),
    expectedVersion: v.number(),
  },
  returns: writeOutcomeValidator,
  handler: async (ctx, args) => {
    const context = writeContextOf(ctx, {
      table: "salesSettings",
      operation: "sales.settings.save",
      requestId: args.requestId,
    });
    const replay = await replayTenantWriteIfPresent({
      ...context,
      fingerprint: args,
    });
    if (!replay.ok) return refusal(replay.error);
    if (replay.value) return written({ ...replay.value, replayed: true });
    if (!wholeNumber(args.lowPriceBps, 0, WHOLE_BPS - 1))
      return refusal({ code: "FIELD_INVALID", field: "lowPriceBps" });
    return saveSettings(ctx, context, args, (settings) => {
      const byUserId = context.actorUserId;
      const last = settings?.lowPriceChange;
      return {
        lowPriceBps: args.lowPriceBps,
        lowPriceChange: {
          byUserId,
          beforeBps:
            last?.byUserId === byUserId ? last.beforeBps : limitOf(settings),
        },
      };
    });
  },
});

/** One row holds all of them, so a save names the version of all. */
async function saveSettings(
  ctx: TenantFunctionContext,
  context: ReturnType<typeof writeContextOf>,
  args: { readonly expectedVersion: number },
  changed: (
    settings: Settings | null,
  ) => Partial<Pick<Settings, "lowPriceBps" | "lowPriceChange" | "remindDays">>,
) {
  const settings = await readSettings(ctx);
  if ((settings?.version ?? 0) !== args.expectedVersion)
    return refusal({ code: "VERSION_CONFLICT" });
  const fields = {
    lowPriceBps: limitOf(settings),
    ...changed(settings),
    version: args.expectedVersion + 1,
    updatedAt: context.now,
    updatedByUserId: context.actorUserId,
  } satisfies Partial<Settings>;
  const saved = settings
    ? await updateMasterDataRow({
        ...context,
        documentId: settings._id,
        fingerprint: args,
        uniqueness: [],
        patch: fields,
      })
    : await createMasterDataRow({
        ...context,
        fingerprint: args,
        uniqueness: [],
        document: fields,
      });
  return saved.ok ? written(saved.value) : refusal(saved.error);
}

/** After how many days kept boxes come back to Customer contact. */
export const reminder = queryWithOrg({
  anyPermissionCodes: ORDER_PERMISSION_CODES,
  target: { table: "salesSettings" },
  args: {},
  returns: v.object({
    remindDays: v.number(),
    /** Of all settings: it also goes up when the low price is saved. */
    version: v.number(),
  }),
  handler: async (ctx) => {
    const settings = await readSettings(ctx);
    return {
      remindDays: settings?.remindDays ?? REMIND_DAYS,
      version: settings?.version ?? 0,
    };
  },
});

/** Counts for the times that start from now on; those that run stay. */
export const saveReminder = mutationWithOrg({
  permissionCode: CODE.quotations.contactCustomer,
  target: { table: "salesSettings" },
  args: {
    requestId: v.string(),
    remindDays: v.number(),
    expectedVersion: v.number(),
  },
  returns: writeOutcomeValidator,
  handler: async (ctx, args) => {
    const context = writeContextOf(ctx, {
      table: "salesSettings",
      operation: "sales.settings.saveReminder",
      requestId: args.requestId,
    });
    const replay = await replayTenantWriteIfPresent({
      ...context,
      fingerprint: args,
    });
    if (!replay.ok) return refusal(replay.error);
    if (replay.value) return written({ ...replay.value, replayed: true });
    if (!wholeNumber(args.remindDays, 1, DELIVERY_LIMITS.remindDays))
      return refusal({ code: "FIELD_INVALID", field: "remindDays" });
    return saveSettings(ctx, context, args, () => ({
      remindDays: args.remindDays,
    }));
  },
});
