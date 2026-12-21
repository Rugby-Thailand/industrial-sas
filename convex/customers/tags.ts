/**
 * The organization's customer tags. Anyone who can read customers sees the
 * list; anyone who can edit customers can add a tag while tagging one.
 */
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import {
  createMasterDataRow,
  replayTenantWriteIfPresent,
} from "../lib/masterDataStore";
import { mutationWithOrg, queryWithOrg } from "../lib/tenantFunctions";
import { writeContextOf } from "../lib/writeEnvelope";
import { NAVIGATION_PERMISSION } from "../model/authorization/navigationPermissions";
import {
  CUSTOMER_TAG_COLOURS,
  MAX_CUSTOMER_TAGS,
  normalizeCustomerTagName,
} from "../model/customers/customerFilters";
import { customerTag } from "./validators";

type TagRow = Doc<"customerTags">;

export const listCustomerTags = queryWithOrg({
  permissionCode: NAVIGATION_PERMISSION.customers,
  target: { table: "customerTags" },
  args: {},
  returns: v.array(customerTag),
  handler: async (ctx) => {
    const rows = await ctx.tenantDb
      .byIndex<TagRow>("customerTags", "by_orgId_normalizedName")
      .take(MAX_CUSTOMER_TAGS);
    return rows.map(({ _id, name, colour }) => ({ tagId: _id, name, colour }));
  },
});

export const createCustomerTag = mutationWithOrg({
  permissionCode: NAVIGATION_PERMISSION.customerManage,
  target: { table: "customerTags" },
  args: { requestId: v.string(), name: v.string() },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      tagId: v.id("customerTags"),
      replayed: v.boolean(),
    }),
    v.object({ ok: v.literal(false), code: v.string() }),
  ),
  handler: async (ctx, args) => {
    const context = writeContextOf(ctx, {
      table: "customerTags",
      operation: "customer.tag.create",
      requestId: args.requestId,
    });
    const replay = await replayTenantWriteIfPresent({
      ...context,
      fingerprint: args,
    });
    if (!replay.ok) return { ok: false as const, code: replay.error.code };
    if (replay.value)
      return {
        ok: true as const,
        tagId: replay.value.documentId as TagRow["_id"],
        replayed: true,
      };

    const name = normalizeCustomerTagName(args.name);
    if (!name.ok) return { ok: false as const, code: name.code };
    // Bounded to MAX_CUSTOMER_TAGS (50): one read checks both duplicates and the limit.
    const rows = await ctx.tenantDb
      .byIndex<TagRow>("customerTags", "by_orgId_normalizedName")
      .take(MAX_CUSTOMER_TAGS);
    // The same name, in any case or spacing, is the tag that already exists.
    const existing = rows.find(
      (row) => row.normalizedName === name.normalizedName,
    );
    if (existing)
      return { ok: true as const, tagId: existing._id, replayed: false };
    if (rows.length >= MAX_CUSTOMER_TAGS)
      return { ok: false as const, code: "TAG_LIMIT_REACHED" };

    const write = await createMasterDataRow({
      ...context,
      fingerprint: args,
      uniqueness: [
        {
          field: "name",
          index: "by_orgId_normalizedName",
          equality: [{ field: "normalizedName", value: name.normalizedName }],
        },
      ],
      document: {
        name: name.name,
        normalizedName: name.normalizedName,
        colour: (rows.length % CUSTOMER_TAG_COLOURS) + 1,
        createdAt: context.now,
        createdByUserId: context.actorUserId,
      },
    });
    if (!write.ok) return { ok: false as const, code: write.error.code };
    return {
      ok: true as const,
      tagId: write.value.documentId as TagRow["_id"],
      replayed: write.value.replayed,
    };
  },
});
