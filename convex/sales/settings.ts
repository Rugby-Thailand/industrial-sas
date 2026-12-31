/** The organization's limit for a low price. */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import {
  createMasterDataRow,
  replayTenantWriteIfPresent,
  updateMasterDataRow,
} from "../lib/masterDataStore";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import {
  refusal,
  writeContextOf,
  writeOutcomeValidator,
  written,
} from "../lib/writeEnvelope";
import { CODE } from "../model/authorization/featureRegistry";
import { WHOLE_BPS } from "../model/sales/money";
import { limitOf, readSettings } from "./content";
import { wholeNumber } from "./shared";

/** Customer contact and the Cost maker are not told that there is a limit. */
export const PRICE_READERS = [
  CODE.quotations.setPrice,
  CODE.quotations.approvePrice,
] as const;

export const get = queryWithOrg({
  anyPermissionCodes: PRICE_READERS,
  target: { table: "salesSettings" },
  args: {},
  returns: v.object({
    /** Hundredths of a percent of the price. */
    lowPriceBps: v.number(),
    /** 0 before anybody saved: the default counts. */
    version: v.number(),
  }),
  handler: async (ctx) => {
    const settings = await readSettings(ctx);
    return { lowPriceBps: limitOf(settings), version: settings?.version ?? 0 };
  },
});

/** Counts from the next save of a price; a finished price keeps its yes. */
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
    const settings = await readSettings(ctx);
    if ((settings?.version ?? 0) !== args.expectedVersion)
      return refusal({ code: "VERSION_CONFLICT" });
    const fields = {
      lowPriceBps: args.lowPriceBps,
      version: args.expectedVersion + 1,
      updatedAt: context.now,
      updatedByUserId: context.actorUserId,
    } satisfies Partial<Doc<"salesSettings">>;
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
  },
});
