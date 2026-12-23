/**
 * Set up with AI: reads requirements, a delivery site or a contact out of
 * pasted text or an uploaded customer document. It only proposes; saving goes
 * through the same functions, rights and versions as typing it in.
 */
import { v, type Infer } from "convex/values";

import { runStructuredAi } from "../lib/structuredAi";
import { actionWithOrg } from "../lib/tenantFunctions";
import { isCustomerFileLink } from "../lib/ticketPhotoStorage";
import { DOCUMENT_TYPES } from "../model/customers/records";
import {
  MAX_SETUP_CONTENT,
  SETUP_TARGETS,
  readSetupAnswer,
  setupRequestBody,
  validSetupText,
  type SetupSource,
} from "../model/customers/setupAi";
import { customerReadArgs, editCustomerRecords } from "./childWrites";
import { contactFields, siteFields, workRequirements } from "./validators";

export const CUSTOMER_SETUP_AI_RATE_LIMIT = Object.freeze({
  key: "customers.setup.ai",
  limit: 30,
  windowMs: 10 * 60_000,
});
/** A manual is read page by page, so it gets longer than a sentence does. */
const POLICY = Object.freeze({
  attemptTimeoutMs: 60_000,
  totalDeadlineMs: 60_000,
  maxRetries: 0,
  minRetryBudgetMs: 0,
  maxResponseBytes: 256 * 1024,
});

const outcome = v.union(
  v.object({
    ok: v.literal(true),
    value: v.object({
      requirements: v.optional(workRequirements),
      site: v.optional(v.object(siteFields)),
      contact: v.optional(v.object(contactFields)),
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

export const proposeCustomerSetup = actionWithOrg({
  ...editCustomerRecords,
  args: {
    ...customerReadArgs,
    target: v.union(...SETUP_TARGETS.map((target) => v.literal(target))),
    text: v.optional(v.string()),
    /** Instead of `text`: a signed link from `signCustomerDocuments` and the file's type. */
    file: v.optional(v.object({ url: v.string(), contentType: v.string() })),
  },
  returns: outcome,
  rateLimit: CUSTOMER_SETUP_AI_RATE_LIMIT,
  handler: async (ctx, args): Promise<Infer<typeof outcome>> => {
    const source: SetupSource | null =
      args.file && args.text === undefined
        ? { kind: "FILE", ...args.file }
        : args.text !== undefined && !args.file
          ? { kind: "TEXT", text: args.text }
          : null;
    const valid =
      // Nothing can be saved for a customer who is archived or not there.
      ctx.targetStatus === "ACTIVE" &&
      source !== null &&
      (source.kind === "TEXT"
        ? validSetupText(source.text)
        : DOCUMENT_TYPES.includes(source.contentType) &&
          isCustomerFileLink(ctx.tenant.organization._id, source.url));
    return (await runStructuredAi(ctx, {
      eventPrefix: "customer.setupAi",
      fallback: "MANUAL_EDIT",
      rateLimitWindowMs: CUSTOMER_SETUP_AI_RATE_LIMIT.windowMs,
      feature: "CUSTOMER_SETUP",
      policy: POLICY,
      maxContentLength: MAX_SETUP_CONTENT,
      promptValid: valid,
      buildBody: (model) =>
        setupRequestBody({ model, target: args.target, source: source! }),
      parse: (content) =>
        readSetupAnswer(
          content,
          args.target,
          source?.kind === "TEXT" ? source.text : undefined,
        ),
    })) as Infer<typeof outcome>;
  },
});
