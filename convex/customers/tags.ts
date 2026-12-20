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
    // The same name, in any case or spacing, is the tag that already exists.
    const existing = await ctx.tenantDb
      .byIndex<TagRow>("customerTags", "by_orgId_normalizedName", [
        { field: "normalizedName", value: name.normalizedName },
      ])
      .first();
    if (existing)
      return { ok: true as const, tagId: existing._id, replayed: false };
    const count = (
      await ctx.tenantDb
        .byIndex<TagRow>("customerTags", "by_orgId_normalizedName")
        .take(MAX_CUSTOMER_TAGS)
    ).length;
    if (count >= MAX_CUSTOMER_TAGS)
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
        colour: (count % CUSTOMER_TAG_COLOURS) + 1,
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
