import type { GenericDatabaseWriter } from "convex/server";

import type { Id } from "../_generated/dataModel";
import type { DataModel } from "../schema";

/**
 * Cross-domain LINE OA claim (§8.1). A bot belongs to exactly one
 * (domain, organization). Call `checkLineOaClaim` before writing a route and
 * `writeLineOaClaim` in the same mutation; Convex mutations are serializable,
 * so concurrent Customer/HR provisioning has a single winner.
 *
 * Until the Customer backfill has run, an unclaimed bot that already has a
 * route in the other domain also counts as claimed.
 */
type Db = GenericDatabaseWriter<DataModel>;
export type LineDomain = "customer" | "hr";

interface Claimant {
  readonly botUserId: string;
  readonly domain: LineDomain;
  readonly ownerOrganizationId: Id<"organizations">;
}

export async function checkLineOaClaim(
  db: Db,
  { botUserId, domain, ownerOrganizationId }: Claimant,
): Promise<"ok" | "LINE_OA_IN_USE"> {
  const claim = await db
    .query("lineOaClaims")
    .withIndex("by_botUserId", (q) => q.eq("botUserId", botUserId))
    .unique();
  if (claim !== null)
    return claim.domain === domain &&
      claim.ownerOrganizationId === ownerOrganizationId
      ? "ok"
      : "LINE_OA_IN_USE";
  const [customerRoute, hrRoute] = await Promise.all([
    db
      .query("customerLineRoutes")
      .withIndex("by_botUserId", (q) => q.eq("botUserId", botUserId))
      .unique(),
    db
      .query("hrLineRoutes")
      .withIndex("by_botUserId", (q) => q.eq("botUserId", botUserId))
      .unique(),
  ]);
  const other = domain === "hr" ? customerRoute : hrRoute;
  const same = domain === "hr" ? hrRoute : customerRoute;
  if (other !== null) return "LINE_OA_IN_USE";
  if (same !== null && same.ownerOrganizationId !== ownerOrganizationId)
    return "LINE_OA_IN_USE";
  return "ok";
}

export async function writeLineOaClaim(
  db: Db,
  claimant: Claimant & { readonly connectionId: string },
): Promise<void> {
  const claim = await db
    .query("lineOaClaims")
    .withIndex("by_botUserId", (q) => q.eq("botUserId", claimant.botUserId))
    .unique();
  if (claim === null) {
    await db.insert("lineOaClaims", { ...claimant, claimedAt: Date.now() });
  } else if (claim.connectionId !== claimant.connectionId) {
    await db.patch("lineOaClaims", claim._id, {
      connectionId: claimant.connectionId,
    });
  }
}

/** Released only when the owning route is deleted in the same transaction. */
export async function releaseLineOaClaim(
  db: Db,
  { botUserId, domain, ownerOrganizationId }: Claimant,
): Promise<void> {
  const claim = await db
    .query("lineOaClaims")
    .withIndex("by_botUserId", (q) => q.eq("botUserId", botUserId))
    .unique();
  if (
    claim !== null &&
    claim.domain === domain &&
    claim.ownerOrganizationId === ownerOrganizationId
  )
    await db.delete("lineOaClaims", claim._id);
}
