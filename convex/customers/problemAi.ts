/**
 * Fills in a problem from pasted words or a picture. It only proposes: names
 * and numbers it read are looked up here, and nothing is given back that is
 * not in this organization or that this person may not see. Saving goes
 * through the same function, right and checks as typing it in.
 */
import { makeFunctionReference } from "convex/server";
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery } from "../_generated/server";
import { palletJobByNumber } from "../lib/palletJobs";
import { runStructuredAi } from "../lib/structuredAi";
import {
  actionWithOrg,
  queryWithOrg,
  type TenantFunctionContext,
  type TenantFunctionOutcome,
} from "../lib/tenantFunctions";
import { tenantHandler } from "../lib/tenantRegistry";
import { isCustomerFileLink } from "../lib/ticketPhotoStorage";
import { CODE } from "../model/authorization/featureRegistry";
import {
  problemRequestBody,
  readProblemAnswer,
  type ProblemPart,
} from "../model/customers/problemAi";
import { DOCUMENT_TYPES } from "../model/customers/records";
import {
  MAX_SETUP_CONTENT,
  validSetupText,
  type SetupSource,
} from "../model/customers/setupAi";
import { numberKey } from "../model/stock/packJobs";
import {
  createReviewCandidateReader,
  resolveExactCustomerMatch,
} from "./matching";
import { problemKind } from "./validators";
import { allowedCustomerWarehouses, readableProducts } from "./warehouseScope";

export const CUSTOMER_PROBLEM_AI_RATE_LIMIT = Object.freeze({
  key: "customers.problem.ai",
  limit: 30,
  windowMs: 10 * 60_000,
});
const POLICY = Object.freeze({
  attemptTimeoutMs: 45_000,
  totalDeadlineMs: 45_000,
  maxRetries: 0,
  minRetryBudgetMs: 0,
  maxResponseBytes: 256 * 1024,
});
/** Job numbers are looked up in so many of the reader's warehouses. */
const MAX_WAREHOUSES = 20;
/** Sheets of one number in one warehouse. */
const MAX_SHEETS = 5;

const onProblems = {
  permissionCode: CODE.customers.update,
  target: { table: "customerComplaints" },
} as const;

/* Looking up what was read. */

const lookUpArgs = {
  /** Whose problem it is, when that is known already. */
  customerId: v.optional(v.string()),
  name: v.optional(v.string()),
  jobs: v.array(v.string()),
};

interface Found {
  readonly customer: {
    readonly customerId: Id<"customers">;
    readonly name: string;
    readonly sure: boolean;
  } | null;
  readonly jobs: readonly string[];
  readonly products: readonly {
    readonly productId: Id<"finishedGoodsProducts">;
    readonly name: string;
  }[];
}

const NOTHING: Found = { customer: null, jobs: [], products: [] };

interface FoundJob {
  readonly number: string;
  readonly customerId?: Id<"customers"> | undefined;
  readonly productId?: Id<"finishedGoodsProducts"> | undefined;
}

/**
 * Jobs of these numbers in the reader's warehouses, packed or on sheets. None
 * for somebody who only works with finished goods, as on the customer's page.
 */
async function jobsOf(
  ctx: TenantFunctionContext,
  numbers: readonly string[],
): Promise<readonly FoundJob[]> {
  if (numbers.length === 0) return [];
  const { hasWarehouseRead, warehouses } = await allowedCustomerWarehouses(ctx);
  if (!hasWarehouseRead) return [];
  const found = await Promise.all(
    numbers.flatMap((number) =>
      warehouses.slice(0, MAX_WAREHOUSES).map(async ({ _id: warehouseId }) => {
        const [packed, sheets] = await Promise.all([
          palletJobByNumber(ctx.tenantDb, warehouseId, number),
          ctx.tenantDb
            .byIndex<Doc<"finishedGoodsJobScans">>(
              "finishedGoodsJobScans",
              "by_orgId_warehouseId_numberKey",
              [
                { field: "warehouseId", value: warehouseId },
                { field: "numberKey", value: numberKey(number) },
              ],
            )
            .take(MAX_SHEETS),
        ]);
        return [
          ...(packed ? [packed] : []),
          ...sheets
            .filter(({ voided }) => !voided)
            .map(({ factoryOrder, customerId }) => ({
              number: factoryOrder,
              customerId,
            })),
        ];
      }),
    ),
  );
  return found.flat();
}

/** The one customer of this name, or the only one with a name like it. */
async function customerNamed(ctx: TenantFunctionContext, name: string) {
  const exact = await resolveExactCustomerMatch(ctx.tenantDb, name);
  if (exact.kind === "MATCHED")
    return { customerId: exact.customerId, exact: true };
  if (exact.kind !== "UNMATCHED") return null;
  const { matchKind, candidates } = await createReviewCandidateReader(
    ctx.tenantDb,
  )(name);
  const [similar] = candidates;
  return matchKind === "SIMILAR" && similar
    ? { customerId: similar._id, exact: false }
    : null;
}

/** Not exported, so nobody can call it: only `match` below runs it. */
const lookUp = queryWithOrg({
  ...onProblems,
  args: lookUpArgs,
  returns: v.any(),
  handler: async (ctx, args): Promise<Found> => {
    const jobs = await jobsOf(ctx, args.jobs);
    const ofJobs = new Set(jobs.flatMap(({ customerId }) => customerId ?? []));
    const whose = async () => {
      if (args.customerId !== undefined)
        return { customerId: args.customerId, sure: true };
      const named = args.name ? await customerNamed(ctx, args.name) : null;
      if (named)
        return { ...named, sure: named.exact || ofJobs.has(named.customerId) };
      // A job says whose it is, but a number is easily a different one.
      const [only, ...others] = ofJobs;
      return only && others.length === 0
        ? { customerId: only, sure: false }
        : null;
    };
    const owner = await whose();
    const row =
      owner &&
      (await ctx.tenantDb.get<Doc<"customers">>("customers", owner.customerId));
    const customer =
      owner && row?.status === "ACTIVE" ? { ...row, sure: owner.sure } : null;
    // Asked about one customer, it says nothing of any other.
    if (args.customerId !== undefined && !customer) return NOTHING;
    // A sheet may not say whose it is.
    const kept = jobs.filter(
      ({ customerId }) =>
        !customer || !customerId || customerId === customer._id,
    );
    const productOf = readableProducts(ctx);
    const products = customer
      ? await Promise.all(
          [...new Set(kept.flatMap(({ productId }) => productId ?? []))].map(
            productOf,
          ),
        )
      : [];
    return {
      customer: customer && {
        customerId: customer._id,
        name: customer.name,
        sure: customer.sure,
      },
      jobs: [...new Set(kept.map(({ number }) => number))],
      products: products.flatMap((product) =>
        product && product.customerId === customer?._id
          ? [{ productId: product._id, name: product.name }]
          : [],
      ),
    };
  },
});
export const match = internalQuery({
  args: lookUpArgs,
  returns: v.any(),
  handler: async (ctx, args) =>
    (await tenantHandler(lookUp)(
      ctx,
      { auth: ctx.auth },
      args,
    )) as TenantFunctionOutcome<Found>,
});

/* The reading. */

const sure = v.boolean();
const outcome = v.union(
  v.object({
    ok: v.literal(true),
    /** Only what was found. `sure` is false where a person has to look. */
    value: v.object({
      kind: v.optional(v.object({ value: problemKind, sure })),
      quantity: v.optional(v.object({ value: v.number(), sure })),
      words: v.optional(v.object({ value: v.string(), sure })),
      customer: v.optional(
        v.object({ customerId: v.id("customers"), name: v.string(), sure }),
      ),
      jobs: v.optional(v.object({ value: v.array(v.string()), sure })),
      products: v.optional(
        v.object({
          value: v.array(
            v.object({
              productId: v.id("finishedGoodsProducts"),
              name: v.string(),
            }),
          ),
          sure,
        }),
      ),
    }),
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({
      code: v.union(
        v.literal("UNSUPPORTED"),
        v.literal("PROMPT_INVALID"),
        v.literal("AI_UNAVAILABLE"),
        v.literal("AI_TIMEOUT"),
        v.literal("AI_UNREADABLE"),
      ),
      fallback: v.optional(v.literal("MANUAL_EDIT")),
    }),
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({ code: v.literal("RATE_LIMITED") }),
    retryAfterMs: v.number(),
  }),
);

export const propose = actionWithOrg({
  ...onProblems,
  args: {
    /** Whose problem it is, when that is known already. */
    customerId: v.optional(v.string()),
    text: v.optional(v.string()),
    /** Instead of `text`: a signed link from `signPhotos` and the file's type. */
    photo: v.optional(v.object({ url: v.string(), contentType: v.string() })),
  },
  returns: outcome,
  rateLimit: CUSTOMER_PROBLEM_AI_RATE_LIMIT,
  // By name: its type would otherwise depend on this file's own.
  reads: makeFunctionReference<"query">("customers/problemAi:match"),
  handler: async (ctx, args): Promise<Infer<typeof outcome>> => {
    const source: SetupSource | null =
      args.photo && args.text === undefined
        ? { kind: "FILE", ...args.photo }
        : args.text !== undefined && !args.photo
          ? { kind: "TEXT", text: args.text }
          : null;
    /** What is here of what was read, for the customer it is about. */
    const look = async (asked: {
      readonly jobs: string[];
      readonly name?: string;
    }) => {
      const answer = (await ctx.read?.({
        ...asked,
        ...(args.customerId === undefined
          ? {}
          : { customerId: args.customerId }),
      })) as TenantFunctionOutcome<Found> | undefined;
      // Their right may be taken away while the AI reads.
      return answer?.ok ? answer.value : NOTHING;
    };
    const valid =
      source !== null &&
      (source.kind === "TEXT"
        ? validSetupText(source.text)
        : source.contentType.startsWith("image/") &&
          DOCUMENT_TYPES.includes(source.contentType) &&
          isCustomerFileLink(ctx.tenant.organization._id, source.url)) &&
      (args.customerId === undefined ||
        (await look({ jobs: [] })).customer !== null);
    const read = await runStructuredAi(ctx, {
      eventPrefix: "customer.problemAi",
      fallback: "MANUAL_EDIT",
      rateLimitWindowMs: CUSTOMER_PROBLEM_AI_RATE_LIMIT.windowMs,
      feature: "CUSTOMER_PROBLEM",
      policy: POLICY,
      maxContentLength: MAX_SETUP_CONTENT,
      promptValid: valid,
      buildBody: (model) => problemRequestBody({ model, source: source! }),
      parse: (content) =>
        readProblemAnswer(
          content,
          source?.kind === "TEXT" ? source.text : undefined,
        ),
    });
    if (!read.ok) return read;
    const { kind, quantity, words, customerName, jobs, unsure } = read.value;
    const found = await look({
      jobs: [...jobs],
      ...(customerName ? { name: customerName } : {}),
    });
    const isSure = (part: ProblemPart) => !unsure.includes(part);
    // Numbers of several customers are told apart by whoever saves it.
    const jobsSure = isSure("jobs") && found.customer !== null;
    return {
      ok: true,
      value: {
        ...(kind ? { kind: { value: kind, sure: isSure("kind") } } : {}),
        ...(quantity === undefined
          ? {}
          : { quantity: { value: quantity, sure: isSure("quantity") } }),
        ...(words ? { words: { value: words, sure: isSure("words") } } : {}),
        ...(found.customer && args.customerId === undefined
          ? {
              customer: {
                ...found.customer,
                sure: found.customer.sure && isSure("customer"),
              },
            }
          : {}),
        ...(found.jobs.length
          ? { jobs: { value: [...found.jobs], sure: jobsSure } }
          : {}),
        ...(found.products.length
          ? { products: { value: [...found.products], sure: jobsSure } }
          : {}),
      },
    };
  },
});
