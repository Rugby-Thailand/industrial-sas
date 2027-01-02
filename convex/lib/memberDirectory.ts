import type { GenericDatabaseReader } from "convex/server";
import type { GenericId } from "convex/values";

import type { DataModel } from "../schema";
import { memoizeLookup } from "./tenantContextLookups";

type Membership = DataModel["memberships"]["document"];

export interface OrganizationMember {
  readonly userId: GenericId<"users">;
  readonly membershipId: GenericId<"memberships">;
  readonly displayName: string;
  readonly active: boolean;
}

/**
 * Read-only view of the active organization's members.
 *
 * `users` is a global table that the tenant accessor cannot read, so this port
 * resolves a user only through a membership of the current organization: a
 * user ID from another tenant answers exactly as an unknown one does.
 */
export interface MemberDirectoryPort {
  readonly get: (userId: string) => Promise<OrganizationMember | null>;
  /**
   * The member's display name only, for labels. It does not evaluate the
   * membership's effective window, so it never reads the clock; a former
   * (revoked) member keeps their name on historical records.
   */
  readonly displayName: (userId: string) => Promise<string | null>;
  /**
   * The same name for a membership already in hand, which is the proof the
   * search above looks for: a list of members costs one read each.
   */
  readonly nameOf: (
    membership: Pick<Membership, "orgId" | "userId">,
  ) => Promise<string | null>;
  /**
   * The active membership of a user whose account is on. Like `displayName` it
   * reads no clock: that its time has ended is for `get` to say.
   */
  readonly activeMembership: (
    userId: string,
  ) => Promise<GenericId<"memberships"> | null>;
  /** Active members in user order; null when more than `limit` exist. */
  readonly listActive: (
    limit: number,
  ) => Promise<readonly OrganizationMember[] | null>;
}

export const MEMBER_DIRECTORY_MAX = 500;

/** Rows read per status bucket: enough to detect an ambiguous duplicate. */
const BUCKET_TAKE = 2;

export function createMemberDirectory(
  db: GenericDatabaseReader<DataModel>,
  orgId: GenericId<"organizations">,
  querySnapshot = false,
): MemberDirectoryPort {
  const bucket = async (
    userId: GenericId<"users">,
    status: Membership["status"],
  ): Promise<readonly Membership[]> => {
    const rows = await db
      .query("memberships")
      .withIndex("by_orgId_status_userId", (query) =>
        query.eq("orgId", orgId).eq("status", status).eq("userId", userId),
      )
      .order("desc")
      .take(BUCKET_TAKE);
    return rows.filter(
      (row) =>
        row.orgId === orgId && row.userId === userId && row.status === status,
    );
  };

  /**
   * The member's membership in this organization. A re-add creates a new
   * row and keeps the revoked tombstone, so (as tenant context does) the
   * current ACTIVE/SUSPENDED membership wins and tombstones only answer
   * when nothing current exists; the newest tombstone then stands for the
   * former member. Ambiguous current rows resolve as `ambiguous`.
   */
  const lookupMembership = async (
    userId: GenericId<"users">,
  ): Promise<Membership | "ambiguous" | null> => {
    const [active, suspended] = await Promise.all([
      bucket(userId, "ACTIVE"),
      bucket(userId, "SUSPENDED"),
    ]);
    const current = [...active, ...suspended];
    if (current.length > 1) return "ambiguous";
    if (current.length === 1) return current[0]!;
    return (await bucket(userId, "REVOKED"))[0] ?? null;
  };

  // Query snapshots can share the underlying reads between get and displayName
  // while each still applies its own membership and clock rules.
  const membershipOf = querySnapshot
    ? memoizeLookup(lookupMembership)
    : lookupMembership;
  const lookupUser = (id: GenericId<"users">) => db.get("users", id);
  const userOf = querySnapshot ? memoizeLookup(lookupUser) : lookupUser;

  const describe = async (
    membership: Membership,
  ): Promise<OrganizationMember | null> => {
    if (membership.orgId !== orgId) return null;
    const user = await userOf(membership.userId);
    if (user === null) return null;
    const now = Date.now();
    return Object.freeze({
      userId: user._id,
      membershipId: membership._id,
      displayName: user.displayName,
      active:
        membership.status === "ACTIVE" &&
        user.status === "ACTIVE" &&
        membership.effectiveFrom <= now &&
        (membership.effectiveTo === undefined || now < membership.effectiveTo),
    });
  };

  const nameOf: MemberDirectoryPort["nameOf"] = async (membership) =>
    membership.orgId === orgId
      ? ((await userOf(membership.userId))?.displayName ?? null)
      : null;

  return Object.freeze({
    nameOf,
    get: async (userId: string) => {
      const id = db.normalizeId("users", userId);
      if (id === null) return null;
      const membership = await membershipOf(id);
      // Duplicate current memberships are refused, never guessed between.
      if (membership === null || membership === "ambiguous") return null;
      return await describe(membership);
    },
    displayName: async (userId: string) => {
      const id = db.normalizeId("users", userId);
      if (id === null) return null;
      // Any membership of this organization (current or tombstone) proves
      // the user belongs to it; the name lives on the user, not the row.
      const membership = await membershipOf(id);
      if (membership === null) return null;
      const user = await userOf(id);
      return user?.displayName ?? null;
    },
    activeMembership: async (userId: string) => {
      const id = db.normalizeId("users", userId);
      const membership = id === null ? null : await membershipOf(id);
      return membership !== null &&
        membership !== "ambiguous" &&
        membership.status === "ACTIVE" &&
        (await userOf(membership.userId))?.status === "ACTIVE"
        ? membership._id
        : null;
    },
    listActive: async (limit: number) => {
      const bounded = Math.min(
        Math.max(1, Math.floor(limit)),
        MEMBER_DIRECTORY_MAX,
      );
      const memberships = await db
        .query("memberships")
        .withIndex("by_orgId_status_userId", (query) =>
          query.eq("orgId", orgId).eq("status", "ACTIVE"),
        )
        .take(bounded + 1);
      if (memberships.length > bounded) return null;
      const members: OrganizationMember[] = [];
      for (const membership of memberships) {
        const member = await describe(membership);
        if (member?.active) members.push(member);
      }
      return Object.freeze(members);
    },
  });
}
