import type { Infer } from "convex/values";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import type { customerLinkArg } from "./validators";
import { canReadCustomers } from "./warehouseScope";
import type { Doc, Id } from "../_generated/dataModel";
import type { writeContextOf } from "../lib/writeEnvelope";
import { appendSearchableAlias } from "./activitySummary";
import { bumpCustomerCatalogueGeneration } from "./catalogueGeneration";
import type { TenantDocumentAccess } from "../lib/tenantDb";
import {
  classifyExactCustomerMatches,
  compactCustomerStem,
  normalizeCustomerName,
} from "../model/customers/customers";

/** Operational pause for automatic assignments. Existing link maintenance stays live. */
export const autoLinkPaused = () =>
  process.env.CUSTOMER_AUTO_LINK_PAUSED === "true";

export type ResolvedExactCustomerMatch =
  | { readonly kind: "UNMATCHED" }
  | { readonly kind: "MATCHED"; readonly customerId: Id<"customers"> }
  | { readonly kind: "ARCHIVED"; readonly customerId: Id<"customers"> }
  | {
      readonly kind: "AMBIGUOUS";
      readonly customerIds: readonly Id<"customers">[];
    };

/**
 * Resolve captured customer text against exact canonical names and approved
 * aliases within the caller's tenant. Links automatically only when all exact
 * claims resolve to a single ACTIVE customer.
 */
export async function resolveExactCustomerMatch(
  tenantDb: TenantDocumentAccess,
  rawName: string | undefined,
): Promise<ResolvedExactCustomerMatch> {
  const normalized = normalizeCustomerName(rawName ?? "");
  if (!normalized) return { kind: "UNMATCHED" };

  // At most 3 rows from each index is enough to detect 0, 1, or ambiguous (>1).
  const [canonical, aliases] = await Promise.all([
    tenantDb
      .byIndex<Doc<"customers">>("customers", "by_orgId_normalizedName", [
        { field: "normalizedName", value: normalized },
      ])
      .take(3),
    tenantDb
      .byIndex<Doc<"customerAliases">>(
        "customerAliases",
        "by_orgId_normalizedAlias",
        [{ field: "normalizedAlias", value: normalized }],
      )
      .take(3),
  ]);

  const seen = new Map<Id<"customers">, "ACTIVE" | "ARCHIVED">();
  for (const row of canonical) seen.set(row._id, row.status);

  const missingAliasCustomerIds = [
    ...new Set(
      aliases.map((alias) => alias.customerId).filter((id) => !seen.has(id)),
    ),
  ];
  if (missingAliasCustomerIds.length > 0) {
    const docs = await Promise.all(
      missingAliasCustomerIds.map((id) =>
        tenantDb.get<Doc<"customers">>("customers", id),
      ),
    );
    for (const doc of docs) {
      if (doc) seen.set(doc._id, doc.status);
    }
  }

  const classified = classifyExactCustomerMatches(
    [...seen.entries()].map(([customerId, status]) => ({ customerId, status })),
  );
  switch (classified.kind) {
    case "UNMATCHED":
      return { kind: "UNMATCHED" };
    case "MATCHED":
      return {
        kind: "MATCHED",
        customerId: classified.customerId as Id<"customers">,
      };
    case "ARCHIVED":
      return {
        kind: "ARCHIVED",
        customerId: classified.customerId as Id<"customers">,
      };
    case "AMBIGUOUS":
      return {
        kind: "AMBIGUOUS",
        customerIds: classified.customerIds as readonly Id<"customers">[],
      };
  }
}

/** Claim an exact name and update its search projection and audit in the same mutation. */
export async function approveCustomerAlias(
  context: ReturnType<typeof writeContextOf>,
  customer: Doc<"customers">,
  validated: { alias: string; normalizedAlias: string },
  exampleJobScanId?: Id<"finishedGoodsJobScans">,
) {
  const { tenantDb } = context;
  const match = await resolveExactCustomerMatch(
    tenantDb,
    validated.normalizedAlias,
  );
  if (
    match.kind !== "UNMATCHED" &&
    (match.kind === "AMBIGUOUS" || match.customerId !== customer._id)
  ) {
    return { ok: false as const, code: "ALIAS_CONFLICT" as const };
  }
  const existing = await tenantDb
    .byIndex<Doc<"customerAliases">>(
      "customerAliases",
      "by_orgId_customerId_normalizedAlias",
      [
        { field: "customerId", value: customer._id },
        { field: "normalizedAlias", value: validated.normalizedAlias },
      ],
    )
    .unique();
  if (existing)
    return { ok: true as const, created: false, aliasId: existing._id };
  const aliasSearchText = appendSearchableAlias(
    customer,
    validated.normalizedAlias,
  );
  if (aliasSearchText === null)
    return { ok: false as const, code: "ALIAS_CAPACITY" as const };
  const aliasId = await tenantDb.insert("customerAliases", {
    customerId: customer._id,
    ...validated,
    ...(exampleJobScanId ? { exampleJobScanId } : {}),
    approvedAt: context.now,
    approvedByUserId: context.actorUserId,
  });
  await tenantDb.patch("customers", customer._id, { aliasSearchText });
  await tenantDb.insert("auditEvents", {
    occurredAt: context.now,
    actorKind: "USER",
    actorUserId: context.actorUserId,
    action: "customer.alias.add",
    permissionCode: context.permissionCode,
    entityTable: "customerAliases",
    entityId: aliasId,
    outcome: "ALLOWED",
    requestId: context.requestId,
    changes: [{ field: "customerId", to: customer._id }, { field: "alias" }],
  });
  await bumpCustomerCatalogueGeneration(tenantDb);
  return { ok: true as const, created: true, aliasId };
}

export async function resolveExplicitCustomerLink(
  ctx: TenantFunctionContext,
  command: Infer<typeof customerLinkArg> | undefined,
  before: Pick<
    Doc<"finishedGoodsJobScans">,
    "customerId" | "customerLinkSource"
  > | null,
) {
  if (!command || command.action === "KEEP") {
    return {
      ok: true as const,
      customerId: before?.customerId,
      customerLinkSource: before?.customerLinkSource,
    };
  }
  if (!(await canReadCustomers(ctx)))
    return { ok: false as const, code: "ACCESS_DENIED" };
  if (command.action === "CLEAR")
    return {
      ok: true as const,
      customerId: undefined,
      customerLinkSource: "UNLINKED" as const,
    };
  const customer = await ctx.tenantDb.get<Doc<"customers">>(
    "customers",
    command.customerId,
  );
  if (!customer) return { ok: false as const, code: "NOT_FOUND" };
  if (customer.status === "ARCHIVED" && before?.customerId !== customer._id)
    return { ok: false as const, code: "CUSTOMER_ARCHIVED" };
  return {
    ok: true as const,
    customerId: customer._id,
    customerLinkSource: "MANUAL" as const,
  };
}

type MatchKind = "AMBIGUOUS" | "ARCHIVED" | "SIMILAR" | "NONE";
/** Bounded fallback sample (99 + 1 sentinel = 100, fits single .take() without extra .paginate()). */
const ACTIVE_SAMPLE_SIZE = 99;
const STEM_INDEX_LIMIT = 10;
const STEM_SHORT_PREFIX_LEN = 4;
const DISPLAY_LIMIT = 5;

const STEM_INDEXES = [
  { index: "by_orgId_status_nameStem", field: "nameStem" },
  { index: "by_orgId_status_legalNameThStem", field: "legalNameThStem" },
  { index: "by_orgId_status_legalNameEnStem", field: "legalNameEnStem" },
] as const;

function customerStems(customer: Doc<"customers">): string[] {
  return [customer.name, customer.legalNameTh, customer.legalNameEn]
    .map((value) => compactCustomerStem(value ?? ""))
    .filter((stem) => stem.length >= 2);
}

/**
 * Narrow grouped pending names to those that can possibly match `customer`
 * (by exact name, exact customer alias, or shared compact stem), avoiding
 * org-wide customer index fan-out for unrelated names.
 */
export async function filterPlausibleCustomerReviewGroups<
  T extends { readonly display: string },
>(
  db: TenantDocumentAccess,
  customer: Doc<"customers">,
  groups: ReadonlyMap<string, T>,
): Promise<readonly T[]> {
  if (groups.size === 0) return [];
  const targetAliases = await db
    .byIndex<Doc<"customerAliases">>(
      "customerAliases",
      "by_orgId_customerId_normalizedAlias",
      [{ field: "customerId", value: customer._id }],
    )
    .upTo(200);
  const aliasSet = new Set(targetAliases.rows.map((a) => a.normalizedAlias));
  const targetStems =
    customer.status === "ACTIVE" ? customerStems(customer) : [];
  return [...groups.entries()].flatMap(([normalized, group]) => {
    if (
      targetAliases.truncated ||
      normalized === customer.normalizedName ||
      aliasSet.has(normalized)
    )
      return [group];
    if (targetStems.length === 0) return [];
    const stem = compactCustomerStem(group.display);
    return stem.length >= 2 &&
      targetStems.some((other) => other.includes(stem) || stem.includes(other))
      ? [group]
      : [];
  });
}

/**
 * Indexed stem lookup plus a bounded fallback sample for infix/legacy matches,
 * with one doc cache per query shared across unresolved names.
 */
export function createReviewCandidateReader(db: TenantDocumentAccess) {
  const customers = new Map<
    Id<"customers">,
    Promise<Doc<"customers"> | null>
  >();
  function readCustomer(id: Id<"customers">) {
    let doc = customers.get(id);
    if (!doc) {
      doc = db.get<Doc<"customers">>("customers", id);
      customers.set(id, doc);
    }
    return doc;
  }

  async function loadSample() {
    const active = await db
      .byIndex<Doc<"customers">>(
        "customers",
        "by_orgId_status_normalizedName",
        [{ field: "status", value: "ACTIVE" }],
      )
      .take(ACTIVE_SAMPLE_SIZE + 1);
    const truncated = active.length > ACTIVE_SAMPLE_SIZE;
    const rows = truncated ? active.slice(0, ACTIVE_SAMPLE_SIZE) : active;
    return {
      truncated,
      entries: rows.map((customer) => {
        customers.set(customer._id, Promise.resolve(customer));
        return { customer, stems: customerStems(customer) };
      }),
    };
  }
  let sample: ReturnType<typeof loadSample> | undefined;

  async function queryStemRange(
    prefix: string,
    limit: number,
  ): Promise<{ rows: Doc<"customers">[]; truncated: boolean }> {
    const pages = await Promise.all(
      STEM_INDEXES.map(({ index, field }) =>
        db
          .byIndex<Doc<"customers">>(
            "customers",
            index,
            [{ field: "status", value: "ACTIVE" }],
            {
              field,
              lower: { value: prefix, inclusive: true },
              upper: { value: `${prefix}\uffff`, inclusive: false },
            },
          )
          .take(limit + 1),
      ),
    );
    let truncated = false;
    const rows: Doc<"customers">[] = [];
    for (const page of pages) {
      if (page.length > limit) truncated = true;
      rows.push(...page.slice(0, limit));
    }
    return { rows, truncated };
  }

  async function queryExactStem(
    stem: string,
  ): Promise<{ rows: Doc<"customers">[]; truncated: boolean }> {
    const pages = await Promise.all(
      STEM_INDEXES.map(({ index, field }) =>
        db
          .byIndex<Doc<"customers">>("customers", index, [
            { field: "status", value: "ACTIVE" },
            { field, value: stem },
          ])
          .take(DISPLAY_LIMIT + 1),
      ),
    );
    let truncated = false;
    const rows: Doc<"customers">[] = [];
    for (const page of pages) {
      if (page.length > DISPLAY_LIMIT) truncated = true;
      rows.push(...page.slice(0, DISPLAY_LIMIT));
    }
    return { rows, truncated };
  }

  return async function candidatesForName(name: string): Promise<{
    matchKind: MatchKind;
    candidates: Doc<"customers">[];
    suggestionsIncomplete?: true;
  }> {
    const exact = await resolveExactCustomerMatch(db, name);
    if (exact.kind === "AMBIGUOUS") {
      const docs = await Promise.all(exact.customerIds.map(readCustomer));
      return {
        matchKind: "AMBIGUOUS",
        candidates: docs
          .filter((doc): doc is Doc<"customers"> => doc?.status === "ACTIVE")
          .slice(0, DISPLAY_LIMIT),
      };
    }
    if (exact.kind !== "UNMATCHED") {
      const doc = await readCustomer(exact.customerId);
      return {
        matchKind: exact.kind === "ARCHIVED" ? "ARCHIVED" : "SIMILAR",
        candidates: doc ? [doc] : [],
      };
    }
    const stem = compactCustomerStem(name);
    if (stem.length < 2) return { matchKind: "NONE", candidates: [] };

    const seen = new Set<Id<"customers">>();
    const similar: Doc<"customers">[] = [];
    let incomplete = false;

    const addUnique = (customer: Doc<"customers">, cap: number) => {
      if (seen.has(customer._id) || similar.length >= cap) return;
      seen.add(customer._id);
      customers.set(customer._id, Promise.resolve(customer));
      similar.push(customer);
    };

    // 1. Exact stem matches via indexed fields (independent of directory size).
    const exactHits = await queryExactStem(stem);
    if (exactHits.truncated) incomplete = true;
    for (const customer of exactHits.rows) addUnique(customer, DISPLAY_LIMIT);

    // 2. Prefix stem matches (e.g. shorter captured name -> longer stored name)
    //    and shared-prefix matches (e.g. captured branch suffix -> shorter stored stem).
    if (similar.length < 3) {
      const prefixHits = await queryStemRange(stem, STEM_INDEX_LIMIT);
      if (prefixHits.truncated) incomplete = true;
      for (const customer of prefixHits.rows) {
        if (similar.length >= 3) break;
        const stems = customerStems(customer);
        if (stems.some((other) => other.includes(stem) || stem.includes(other)))
          addUnique(customer, 3);
      }
    }
    if (similar.length < 3 && stem.length > STEM_SHORT_PREFIX_LEN) {
      const shortHits = await queryStemRange(
        stem.slice(0, STEM_SHORT_PREFIX_LEN),
        STEM_INDEX_LIMIT,
      );
      if (shortHits.truncated) incomplete = true;
      for (const customer of shortHits.rows) {
        if (similar.length >= 3) break;
        const stems = customerStems(customer);
        if (stems.some((other) => other.includes(stem) || stem.includes(other)))
          addUnique(customer, 3);
      }
    }

    // 3. Bounded active sample fallback for infix matches and unbackfilled rows.
    if (similar.length < 3) {
      const loaded = await (sample ??= loadSample());
      for (const { customer, stems } of loaded.entries) {
        if (stems.includes(stem)) addUnique(customer, DISPLAY_LIMIT);
      }
      if (similar.length < 3) {
        for (const { customer, stems } of loaded.entries) {
          if (
            !seen.has(customer._id) &&
            stems.some((other) => other.includes(stem) || stem.includes(other))
          ) {
            addUnique(customer, 3);
            if (similar.length === 3) break;
          }
        }
      }
      if (loaded.truncated && similar.length < 3) incomplete = true;
    }

    return {
      matchKind:
        similar.length > 1 ? "AMBIGUOUS" : similar.length ? "SIMILAR" : "NONE",
      candidates: similar,
      ...(incomplete ? { suggestionsIncomplete: true as const } : {}),
    };
  };
}
