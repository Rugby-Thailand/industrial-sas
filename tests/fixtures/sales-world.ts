import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import {
  ORDER_PERMISSION,
  SALES_PERMISSION,
} from "../../convex/model/authorization/navigationPermissions";
import {
  createConvexTenantWorld,
  seedConvexAuthorization,
  type ConvexTenantWorld,
} from "./convex-tenant-world";
import { dashboardRows } from "./dashboard-world";

const MODULES = {
  "../convex/http.ts": () => import("../../convex/http"),
  "../convex/sales/approvals.ts": () => import("../../convex/sales/approvals"),
  "../convex/sales/costs.ts": () => import("../../convex/sales/costs"),
  "../convex/sales/customerPage.ts": () =>
    import("../../convex/sales/customerPage"),
  "../convex/sales/files.ts": () => import("../../convex/sales/files"),
  "../convex/sales/lineSending.ts": () =>
    import("../../convex/sales/lineSending"),
  "../convex/sales/links.ts": () => import("../../convex/sales/links"),
  "../convex/sales/prices.ts": () => import("../../convex/sales/prices"),
  "../convex/sales/reads.ts": () => import("../../convex/sales/reads"),
  "../convex/sales/requests.ts": () => import("../../convex/sales/requests"),
  "../convex/sales/sending.ts": () => import("../../convex/sales/sending"),
  "../convex/sales/settings.ts": () => import("../../convex/sales/settings"),
};
export const sales = api.sales;

type Answer<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly denial?: unknown };
/** What an allowed call answered. */
export function allowed<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(`Denied: ${JSON.stringify(answer.denial)}`);
  return answer.value;
}
type Saved =
  | {
      readonly ok: true;
      readonly quotationId: Id<"salesQuotations">;
      readonly revision: number;
      readonly status: Doc<"salesQuotations">["status"];
      readonly versionNo: number;
      readonly replayed: boolean;
    }
  | { readonly ok: false; readonly code: string; readonly field?: string };
export function saved(answer: Answer<Saved>) {
  const value = allowed(answer);
  if (!value.ok) throw new Error(`Refused: ${JSON.stringify(value)}`);
  return value;
}

/** The box of the drawing: 12,000 at a cost of 3.4440 each. */
export const BOX = {
  kind: "PRODUCT" as const,
  text: "Mailer box 260 × 180 × 60 mm",
  unit: "ใบ",
  quantities: [
    { units: 8_000, scale: 0 },
    { units: 12_000, scale: 0 },
  ],
};
export const BOX_COST = { eachE4: [35_120, 34_440], extras: [] };
/** Written by Beam with that cost. It names one, so most people never get it. */
export const COST_NOTE = "Board at 3.21 until Friday.\n\nAsk me above 20,000.";
export const TERMS = { paymentDays: 30, validUntil: "2099-01-31" };
export const REQUEST = {
  what: "Mailer box 260 × 180 × 60 mm, 2 colours",
  quantities: "8,000 or 12,000",
  hopedSatang: 400,
  neededOn: "2099-01-15",
  conditions: "Must hold 3 kg.",
  cameBy: "LINE" as const,
};

const lineId = (prefix: "U" | "C", seed: number) =>
  `${prefix}${seed.toString(16).padStart(32, "0")}`;
type LineRow<T extends "customerLineConnections" | "customerLineGroups"> =
  Partial<Omit<Doc<T>, "_id" | "_creationTime">>;

/** The organization's LINE account. Its token opens nothing by default. */
const lineConnection = (
  world: ConvexTenantWorld,
  fields: LineRow<"customerLineConnections"> = {},
) =>
  world.t.run((ctx) =>
    ctx.db.insert("customerLineConnections", {
      orgId: world.orgA,
      botUserId: lineId("U", 1),
      basicId: "@fixture",
      name: "Fixture OA",
      state: "active",
      primary: true,
      webhookKey: "00000000-0000-4000-8000-000000000001",
      revision: 1,
      sealedVerifier: "sealed-verifier",
      sealedSender: "sealed-sender",
      identityVerifiedAt: 0,
      updatedAt: 0,
      updatedByUserId: world.userA,
      ...fields,
    }),
  );
/** A LINE group somebody connected with a customer. */
export const lineGroup = (
  world: ConvexTenantWorld,
  seed: number,
  fields: LineRow<"customerLineGroups"> &
    Pick<Doc<"customerLineGroups">, "connectionId">,
) =>
  world.t.run((ctx) =>
    ctx.db.insert("customerLineGroups", {
      orgId: world.orgA,
      lineGroupId: lineId("C", seed),
      current: true,
      name: `Group ${seed}`,
      state: "active",
      version: 1,
      joinedAt: 0,
      lifecycleAt: 0,
      lastActivityAt: seed,
      contactCount: 0,
      updatedAt: 0,
      ...fields,
    }),
  );

/**
 * Two organizations. In A, one person for each quotation role, Fah who sets
 * prices and approves in one, and an administrator who has none of them. In B
 * the fixture member has every one. The customer has one LINE group.
 */
export async function salesWorld(
  more: Readonly<Record<string, () => Promise<unknown>>> = {},
) {
  const world = await createConvexTenantWorld({ ...MODULES, ...more });
  const { rolesA, rolesB, identities } = await seedConvexAuthorization(world, {
    roleA: "ORG_ADMIN",
    extraRoles: [
      {
        key: "EVERYTHING_SALES",
        permissionCodes: [
          ...new Set([
            ...Object.values(SALES_PERMISSION),
            ...Object.values(ORDER_PERMISSION),
          ]),
        ],
      },
    ],
  });
  const customerId = await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("RWS", "Rayong Wiring Systems"),
  );
  const connectionId = await lineConnection(world);
  const groupId = await lineGroup(world, 1, { connectionId, customerId });
  await world.t.run(async (ctx) => {
    await ctx.db.insert("membershipRoles", {
      orgId: world.orgB,
      membershipId: identities.membershipB,
      roleId: rolesB.get("EVERYTHING_SALES")!,
      grantedAt: 0,
    });
  });

  let people = 0;
  const member = async (name: string, ...roles: readonly string[]) => {
    const subject = `user_sales_${(people += 1)}`;
    const ids = await world.t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {
        clerkUserId: subject,
        displayName: name,
        status: "ACTIVE",
      });
      const membershipId = await ctx.db.insert("memberships", {
        orgId: world.orgA,
        userId,
        clerkMembershipId: `orgmem_${subject}`,
        status: "ACTIVE",
        scopeMode: "ORG_WIDE",
        effectiveFrom: 0,
      });
      for (const role of roles)
        await ctx.db.insert("membershipRoles", {
          orgId: world.orgA,
          membershipId,
          roleId: rolesA.get(role)!,
          grantedAt: 0,
        });
      return { userId, membershipId };
    });
    return {
      ...ids,
      as: world.t.withIdentity({ subject, org_id: "org_fixture_a" }),
    };
  };
  const nok = await member("Nok", "SALES_CONTACT");
  const beam = await member("Beam", "SALES_COST");
  const fah = await member("Fah", "SALES_PRICE");
  const korn = await member("Korn", "SALES_APPROVER");
  const admin = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_a",
  });
  const other = world.t.withIdentity({
    subject: "user_fixture_a",
    org_id: "org_fixture_b",
  });

  let requests = 0;
  const requestId = () => `sales-request-${(requests += 1)}`;
  type At = {
    readonly quotationId: Id<"salesQuotations">;
    readonly revision: number;
  };
  /** The arguments every step on a quotation has. */
  const at = ({ quotationId, revision }: At) => ({
    requestId: requestId(),
    quotationId,
    expectedRevision: revision,
  });

  const requested = async () =>
    saved(
      await nok.as.mutation(sales.requests.create, {
        requestId: requestId(),
        customerId,
        request: REQUEST,
        askForCost: true,
      }),
    );
  const costed = async () =>
    saved(
      await beam.as.mutation(sales.costs.save, {
        ...at(await requested()),
        lines: [{ ...BOX, ...BOX_COST }],
        note: COST_NOTE,
        finish: true,
      }),
    );
  /** What the Price setter gets of it now, with a price for each quantity. */
  const priceArgs = async (
    from: At,
    eachSatang: readonly number[] = [430, 420],
  ) => {
    const now = allowed(
      await fah.as.query(sales.reads.get, { quotationId: from.quotationId }),
    )!;
    return {
      ...at(from),
      lines: now.lines.map(({ addedBy: _addedBy, ...line }) => ({
        ...line,
        quantities: line.quantities.map((quantity, index) => ({
          ...quantity,
          eachSatang: eachSatang[index]!,
        })),
        chosen: 1,
      })),
      terms: TERMS,
      ready: true,
    };
  };
  const ready = async () =>
    saved(
      await fah.as.mutation(sales.prices.save, await priceArgs(await costed())),
    );
  const sent = async (way: "LINE" | "EMAIL" | "PRINT" = "LINE") =>
    saved(
      await nok.as.mutation(sales.sending.send, {
        ...at(await ready()),
        way,
      }),
    );

  /** A file of a quotation, saved without an upload. */
  const fileRow = async (
    ctx: Parameters<Parameters<typeof world.t.run>[0]>[0],
    quotationId: Id<"salesQuotations">,
    title: string,
    { toCustomer = false, mimeType = "application/pdf" } = {},
  ) => {
    const by = { byUserId: nok.userId, at: 1 };
    const documentId = await ctx.db.insert("customerDocuments", {
      orgId: world.orgA,
      customerId,
      kind: "DRAWING",
      title,
      r2Key: `org/${world.orgA}/customer-documents/${crypto.randomUUID()}`,
      mimeType,
      size: 2_048,
      state: "CURRENT",
      version: 1,
      createdAt: 1,
      createdByUserId: nok.userId,
      updatedAt: 1,
      updatedByUserId: nok.userId,
    });
    await ctx.db.insert("salesQuotationFiles", {
      orgId: world.orgA,
      quotationId,
      documentId,
      addedBy: "CONTACT",
      toCustomer,
      sent: false,
      ...by,
    });
    return documentId;
  };

  return {
    world,
    customerId,
    connectionId,
    groupId,
    fileRow,
    rolesA,
    member,
    nok,
    beam,
    fah,
    korn,
    admin,
    other,
    requestId,
    at,
    requested,
    costed,
    priceArgs,
    ready,
    sent,
  };
}
