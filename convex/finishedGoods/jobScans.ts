import { customerLinkArg } from "../customers/validators";
import type {
  ImageProviderOutcome as JobTicketProviderOutcome,
  ImageProviderPolicy,
} from "../lib/imageProvider";
import {
  imageProviderRequest,
  requestImageProvider as requestJobTicketProvider,
  strictOpenRouterChatAdapter,
} from "../lib/imageProvider";
import { OPENROUTER_CHAT_URL } from "../lib/searchProvider";
export {
  IMAGE_PROVIDER_POLICY as JOB_TICKET_PROVIDER_POLICY,
  requestImageProvider as requestJobTicketProvider,
} from "../lib/imageProvider";
export type {
  ImageProviderPolicy as JobTicketProviderPolicy,
  ImageProviderFailure as JobTicketProviderFailure,
  ImageProviderOutcome as JobTicketProviderOutcome,
} from "../lib/imageProvider";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import {
  actionWithOrg,
  mutationWithOrg,
  queryWithOrg,
  type TenantActionFunctionContext,
  type TenantFunctionContext,
} from "../lib/tenantFunctions";
import { inventoryWriter } from "../lib/inventoryWriter";
import { normalizeCode } from "../model/identifiers/normalization";
import { refusal, writeOutcomeValidator } from "../lib/writeEnvelope";
import { command, created, failure, stamp } from "./commands";
import { ATTACHMENT_GRACE_MS } from "./attachments";
import { consumeDraftGeneration, validGeneration } from "./jobScanDrafts";
import {
  MAX_JOB_SCAN_AI_CONTENT_LENGTH,
  MAX_JOB_SCAN_ITEMS,
  JOB_TICKET_JSON_SCHEMA,
  JOB_TICKET_PROMPT,
  LUNA_JOB_TICKET_DATE_PROMPT,
  JOB_TICKET_SEARCH_PHOTO_JSON_SCHEMA,
  JOB_TICKET_SEARCH_PHOTO_PROMPT,
  isSavedFactoryOrderCode,
  isSavedLocationAddress,
  jobScanEditRequestBody,
  jobScanSearchRequestBody,
  jobTicketError,
  jobTicketDetailError,
  parseJobScanEditContent,
  parseJobScanSearchContent,
  parseJobTicket,
  parseJobTicketSearchCandidatesContent,
  validJobScanAiPrompt,
  type JobScanInterpretResult,
} from "../model/finishedGoods/jobScans";
import { validLocationImage } from "../model/finishedGoods/locationImage";

import {
  jobLocationReader,
  normalizeJobLocationCode,
} from "./jobScanLocations";
import { boundedRecordPage } from "../lib/boundedRecordPage";
import {
  indexableNeedle,
  jobScanExactCodeMatches,
  normalizeJobScanLocationScan,
  jobScanNameMatches,
  jobScanSearchIndex,
  jobScanTextMatches,
  normalizeJobScanSearch,
  searchJobScans,
} from "../lib/jobScanSearch";
import { diffFields } from "../lib/masterDataStore";
import { normalizeCustomerName } from "../model/customers/customers";
import {
  customerReviewState,
  recordCustomerJobLink,
  refreshCustomerLatestJob,
} from "../customers/activitySummary";
import {
  autoLinkPaused,
  resolveExactCustomerMatch,
  resolveExplicitCustomerLink,
  type ResolvedExactCustomerMatch,
} from "../customers/matching";
import { canReadCustomers } from "../customers/warehouseScope";
import { grantedPermissionsAmong } from "../lib/navigationGrants";
const batchFormat = v.union(
  v.literal("PALLET"),
  v.literal("BOX"),
  v.literal("OTHER"),
);

const READ = "masterData.storageLayout.read";
const MANAGE = "masterData.storageLayout.manage";
const TABLE = "finishedGoodsJobScans";
const RECEIPTS = "finishedGoodsJobScanReceipts";
const MAX_ITEMS = MAX_JOB_SCAN_ITEMS;
const LIST_LIMIT = 300;

const optionalText = v.optional(v.string());
const optionalNumber = v.optional(v.number());
// Ticket fields do not carry location or provenance. A reviewed destination,
// if supplied, is resolved separately inside the same correction command.
const correctionFields = v.object({
  factoryOrder: v.string(),
  productBarcodeText: v.string(),
  deliveryDate: optionalText,
  partName: optionalText,
  customer: optionalText,
  manufacturingDate: optionalText,
  quantity: optionalNumber,
  factoryQuantity: optionalNumber,
  customerQuantity: optionalNumber,
  storageFormat: v.optional(batchFormat),
});
const ticketItem = v.object({
  factoryOrder: v.string(),
  productBarcodeText: v.string(),
  deliveryDate: optionalText,
  partName: optionalText,
  customer: optionalText,
  manufacturingDate: optionalText,
  quantity: optionalNumber,
  factoryQuantity: optionalNumber,
  customerQuantity: optionalNumber,
  storageFormat: v.optional(batchFormat),
  source: v.union(v.literal("AI"), v.literal("BARCODE"), v.literal("MANUAL")),
  imageUrl: optionalText,
  imageAssetId: v.optional(v.id("jobTicketAssets")),
  aiRaw: optionalText,
  aiUsageOperationId: optionalText,
});
const mappedLocation = v.union(
  v.object({ locationId: v.id("locations") }),
  v.object({
    zoneId: v.id("storageZones"),
    supportPositionId: v.optional(v.id("storagePositions")),
  }),
);

const extractedTicketFields = v.object({
  factoryOrder: optionalText,
  productBarcodeText: optionalText,
  deliveryDate: optionalText,
  partName: optionalText,
  customer: optionalText,
  manufacturingDate: optionalText,
  quantity: optionalNumber,
  factoryQuantity: optionalNumber,
  customerQuantity: optionalNumber,
});
const extractionOutcome = v.union(
  v.object({
    ok: v.literal(true),
    mock: v.literal(true),
    fields: extractedTicketFields,
    raw: v.string(),
  }),
  v.object({
    ok: v.literal(true),
    mock: v.literal(false),
    aiUsageOperationId: v.string(),
    fields: extractedTicketFields,
    raw: v.string(),
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({
      code: v.union(
        v.literal("IMAGE_URL_INVALID"),
        v.literal("AI_UNAVAILABLE"),
        v.literal("AI_UNREADABLE"),
      ),
    }),
  }),
  // Keep the legacy outcome in client types for backend rollbacks.
  v.object({
    ok: v.literal(false),
    error: v.object({ code: v.literal("RATE_LIMITED") }),
    retryAfterMs: v.number(),
  }),
);

export const JOB_SCAN_AI_PROVIDER_POLICY: ImageProviderPolicy = Object.freeze({
  attemptTimeoutMs: 12_000,
  totalDeadlineMs: 12_000,
  maxRetries: 0,
  minRetryBudgetMs: 0,
  maxResponseBytes: 64 * 1024,
});

export const JOB_SCAN_SEARCH_AI_RATE_LIMIT = Object.freeze({
  key: "finishedGoods.jobScanSearch.ai",
  limit: 30,
  windowMs: 10 * 60_000,
});

export const JOB_SCAN_PHOTO_SEARCH_AI_RATE_LIMIT = Object.freeze({
  key: "finishedGoods.jobScanPhotoSearch.ai",
  limit: 20,
  windowMs: 10 * 60_000,
});

export const JOB_SCAN_EDIT_AI_RATE_LIMIT = Object.freeze({
  key: "finishedGoods.jobScanEdit.ai",
  limit: 30,
  windowMs: 10 * 60_000,
});

const jobTicketSearchCandidates = v.object({
  factoryOrder: optionalText,
  productBarcodeText: optionalText,
});

const jobTicketPhotoSearchOutcome = v.union(
  v.object({
    ok: v.literal(true),
    candidates: jobTicketSearchCandidates,
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({
      code: v.union(
        v.literal("IMAGE_URL_INVALID"),
        v.literal("AI_UNAVAILABLE"),
        v.literal("AI_TIMEOUT"),
        v.literal("AI_UNREADABLE"),
      ),
    }),
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({ code: v.literal("RATE_LIMITED") }),
    retryAfterMs: v.number(),
  }),
);

const jobScanFilter = v.union(
  v.literal("ALL"),
  v.literal("UNMAPPED"),
  v.literal("MAPPED"),
);

const jobScanSearchField = v.union(
  v.literal("location"),
  v.literal("factoryOrder"),
  v.literal("productBarcodeText"),
  v.literal("partName"),
  v.literal("customer"),
);

const jobScanSearchFacets = v.object({
  building: optionalText,
  floor: optionalNumber,
  storageFormat: v.optional(batchFormat),
});

const jobScanSearchIntentValue = v.object({
  filter: jobScanFilter,
  search: v.string(),
  searchField: v.optional(jobScanSearchField),
  facets: v.optional(jobScanSearchFacets),
});

const jobScanSearchInterpretOutcome = v.union(
  v.object({
    ok: v.literal(true),
    value: jobScanSearchIntentValue,
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({
      code: v.literal("UNSUPPORTED"),
      fallback: v.literal("MANUAL_SEARCH"),
    }),
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({
      code: v.union(
        v.literal("PROMPT_INVALID"),
        v.literal("AI_UNAVAILABLE"),
        v.literal("AI_TIMEOUT"),
        v.literal("AI_UNREADABLE"),
      ),
    }),
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({ code: v.literal("RATE_LIMITED") }),
    retryAfterMs: v.number(),
  }),
);

const jobScanEditFields = v.object({
  factoryOrder: optionalText,
  productBarcodeText: optionalText,
  deliveryDate: optionalText,
  partName: optionalText,
  customer: optionalText,
  manufacturingDate: optionalText,
  quantity: optionalNumber,
  factoryQuantity: optionalNumber,
  customerQuantity: optionalNumber,
  storageFormat: v.optional(batchFormat),
});

const jobScanEditProposalValue = v.object({
  locationCode: optionalText,
  fields: v.optional(jobScanEditFields),
});

const jobScanEditProposalOutcome = v.union(
  v.object({
    ok: v.literal(true),
    value: jobScanEditProposalValue,
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({
      code: v.literal("UNSUPPORTED"),
      fallback: v.literal("MANUAL_EDIT"),
    }),
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({
      code: v.union(
        v.literal("PROMPT_INVALID"),
        v.literal("AI_UNAVAILABLE"),
        v.literal("AI_TIMEOUT"),
        v.literal("AI_UNREADABLE"),
      ),
    }),
  }),
  v.object({
    ok: v.literal(false),
    error: v.object({ code: v.literal("RATE_LIMITED") }),
    retryAfterMs: v.number(),
  }),
);

const STRICT_CHAT_ADAPTER = strictOpenRouterChatAdapter(
  MAX_JOB_SCAN_AI_CONTENT_LENGTH,
);

function openRouterTextConfig() {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  const model =
    process.env.OPENROUTER_SEARCH_MODEL?.trim() ||
    process.env.OPENROUTER_MODEL?.trim() ||
    "openai/gpt-6-luna";
  return apiKey ? { apiKey, model } : null;
}

async function runJobScanStructuredAi<T, Fallback extends string>(
  ctx: TenantActionFunctionContext,
  options: {
    readonly eventPrefix: string;
    readonly fallback: Fallback;
    readonly rateLimitWindowMs: number;
    readonly prompt: string;
    readonly buildBody: (model: string) => object;
    readonly parse: (content: string) => JobScanInterpretResult<T>;
  },
): Promise<
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly error: {
        readonly code: "UNSUPPORTED";
        readonly fallback: Fallback;
      };
    }
  | {
      readonly ok: false;
      readonly error: {
        readonly code:
          "PROMPT_INVALID" | "AI_UNAVAILABLE" | "AI_TIMEOUT" | "AI_UNREADABLE";
      };
    }
  | {
      readonly ok: false;
      readonly error: { readonly code: "RATE_LIMITED" };
      readonly retryAfterMs: number;
    }
> {
  if (!validJobScanAiPrompt(options.prompt))
    return { ok: false as const, error: { code: "PROMPT_INVALID" as const } };
  if (ctx.quota === undefined || !ctx.quota.allowed)
    return {
      ok: false as const,
      error: { code: "RATE_LIMITED" as const },
      retryAfterMs: ctx.quota?.retryAfterMs ?? options.rateLimitWindowMs,
    };
  const config = openRouterTextConfig();
  if (!config)
    return { ok: false as const, error: { code: "AI_UNAVAILABLE" as const } };

  const body = JSON.stringify(options.buildBody(config.model));
  const send = (signal: AbortSignal) =>
    fetch(OPENROUTER_CHAT_URL, {
      method: "POST",
      signal,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body,
    });
  let outcome: JobTicketProviderOutcome;
  try {
    outcome = await requestJobTicketProvider(send, {
      adapter: STRICT_CHAT_ADAPTER,
      policy: JOB_SCAN_AI_PROVIDER_POLICY,
      tracking: {
        port: ctx.aiUsage,
        feature: "AI_SEARCH",
        model: config.model,
      },
      validateContent: (content) =>
        options.parse(content).kind !== "UNREADABLE",
    });
  } catch {
    return { ok: false as const, error: { code: "AI_UNAVAILABLE" as const } };
  }
  if (!outcome.ok) {
    // Static fields only: never the prompt, provider body, model text or key.
    console.warn(
      JSON.stringify({
        event: `${options.eventPrefix}.provider.failed`,
        reason: outcome.reason,
        ...(outcome.status === undefined ? {} : { status: outcome.status }),
        attempts: outcome.attempts,
        elapsedMs: outcome.elapsedMs,
      }),
    );
    const code =
      outcome.reason === "timeout"
        ? ("AI_TIMEOUT" as const)
        : outcome.reason === "too_large" || outcome.reason === "malformed"
          ? ("AI_UNREADABLE" as const)
          : ("AI_UNAVAILABLE" as const);
    return { ok: false as const, error: { code } };
  }
  const parsed = options.parse(outcome.content);
  if (parsed.kind === "OK") return { ok: true as const, value: parsed.value };
  if (parsed.kind === "UNSUPPORTED")
    return {
      ok: false as const,
      error: { code: "UNSUPPORTED" as const, fallback: options.fallback },
    };
  console.warn(
    JSON.stringify({
      event: `${options.eventPrefix}.provider.unreadable`,
      attempts: outcome.attempts,
      elapsedMs: outcome.elapsedMs,
    }),
  );
  return { ok: false as const, error: { code: "AI_UNREADABLE" as const } };
}

/** Validate the entire selection before either bulk operation writes anything. */
async function validateJobScanSelection(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  ids: readonly Id<"finishedGoodsJobScans">[],
) {
  if (!ids.length || ids.length > LIST_LIMIT)
    return failure("SCAN_GROUP_SIZE_INVALID");
  for (const id of new Set(ids)) {
    const scan = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
      TABLE,
      id,
    );
    if (!scan || scan.warehouseId !== warehouseId) return failure("NOT_FOUND");
  }
  return null;
}

/** Resolve and derive all parents on the server; client snapshots are never trusted. */
async function mapLocation(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  input: { locationId?: string; zoneId?: string; supportPositionId?: string },
) {
  const location = await jobLocationReader(ctx, warehouseId).byId(input);
  if (!location) return null;
  return {
    locationId: location.locationId,
    buildingId: location.buildingId,
    ...(location.floorId ? { floorId: location.floorId } : {}),
    ...(location.zoneId ? { zoneId: location.zoneId } : {}),
    ...(location.supportPositionId
      ? { supportPositionId: location.supportPositionId }
      : {}),
    locationCode: location.code,
    locationName: location.name,
  };
}

/** Reads a job ticket photo with the configured image provider. Sample extraction requires explicit local opt-in. */
export const extractJobTicket = actionWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    imageUrl: v.string(),
    detailImageUrl: v.optional(v.string()),
    datesImageUrl: v.optional(v.string()),
    deliveryImageUrl: v.optional(v.string()),
  },
  returns: extractionOutcome,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args): Promise<Infer<typeof extractionOutcome>> => {
    const supplements = [
      {
        url: args.detailImageUrl,
        instruction:
          "This is a magnified part of the same ticket. Use it to verify tiny text and digits.",
      },
      {
        url: args.datesImageUrl,
        instruction:
          "Zoom for the printed header and both date boxes. When the upper JOB NO. text is visible, read it even if its barcode is unreadable. Read each date beside its own label. The upper date is delivery and the lower date is manufacturing. An empty or unreadable delivery box does not stop you reading the lower manufacturing date.",
      },
      {
        url: args.deliveryImageUrl,
        instruction:
          "Zoom of the delivery date only. If the delivery date is visible here, use these isolated glyphs as the source for delivery_date. Read the year literally without checking plausible years.",
      },
    ].flatMap(({ url, instruction }) =>
      url === undefined ? [] : [{ url, instruction }],
    );
    // The initial image can also be an uploaded HTTPS URL. Crops are local JPEGs.
    if (
      !/^(https:\/\/|data:image\/(jpeg|png|webp);base64,)/i.test(
        args.imageUrl,
      ) ||
      args.imageUrl.length +
        supplements.reduce((size, { url }) => size + url.length, 0) >
        4_000_000 ||
      supplements.some(({ url }) => !/^data:image\/jpeg;base64,/i.test(url))
    ) {
      return { ok: false as const, error: { code: "IMAGE_URL_INVALID" } };
    }
    const request = imageProviderRequest({
      prompt: JOB_TICKET_PROMPT,
      instruction: "Extract information from this image",
      imageUrl: args.imageUrl,
      supplements,
      openAiImageDetail: "original",
      openAiLunaPromptSuffix: LUNA_JOB_TICKET_DATE_PROMPT,
      name: "job_ticket",
      schema: JOB_TICKET_JSON_SCHEMA,
    });
    if (!request) {
      if (
        process.env.NODE_ENV === "production" ||
        process.env.JOB_SCAN_DEMO_AI !== "1"
      )
        return { ok: false as const, error: { code: "AI_UNAVAILABLE" } };
      const sample = {
        factory_order: "FO69070073",
        delivery_date: "6/7/2569",
        part_name: "VMI BOX TRAY BXVMI004 Rev.02",
        customer: "บริษัท ฟาบริเนท จำกัด (สำนักงานใหญ่)",
        manufacturing_date: "27/7/2569",
        quantity: 1000,
        factory_quantity: 1000,
        customer_quantity: 1000,
        product_barcode_text: "FBN-BXVMI004-BOX-00F",
      };
      return {
        ok: true as const,
        mock: true,
        fields: parseJobTicket(sample),
        raw: JSON.stringify(sample),
      };
    }
    let outcome: JobTicketProviderOutcome;
    try {
      outcome = await requestJobTicketProvider(request.send, {
        adapter: request.adapter,
        tracking: {
          port: ctx.aiUsage,
          feature: "JOB_TICKET_SCAN",
          model: request.model,
        },
        validateContent: (content) => {
          try {
            parseJobTicket(
              JSON.parse(content.replace(/^```(?:json)?|```$/gm, "")),
            );
            return true;
          } catch {
            return false;
          }
        },
      });
    } catch {
      return { ok: false as const, error: { code: "AI_UNAVAILABLE" } };
    }
    if (!outcome.ok) {
      // Static fields only: never the provider body, ticket image, extracted
      // customer/code text, model output or credentials.
      console.error(
        JSON.stringify({
          event: "jobScan.provider.unavailable",
          reason: outcome.reason,
          ...(outcome.status === undefined ? {} : { status: outcome.status }),
          attempts: outcome.attempts,
          elapsedMs: outcome.elapsedMs,
        }),
      );
      return { ok: false as const, error: { code: "AI_UNAVAILABLE" } };
    }
    try {
      const json = JSON.parse(
        outcome.content.replace(/^```(?:json)?|```$/gm, ""),
      );
      return {
        ok: true as const,
        mock: false,
        aiUsageOperationId: ctx.requestId,
        fields: parseJobTicket(json),
        raw: JSON.stringify(json),
      };
    } catch {
      console.warn(
        JSON.stringify({
          event: "jobScan.provider.unreadable",
          attempts: outcome.attempts,
          elapsedMs: outcome.elapsedMs,
        }),
      );
      return { ok: false as const, error: { code: "AI_UNREADABLE" } };
    }
  },
});

/**
 * Reads only the searchable job-ticket codes from an inline photo for saved-record lookup.
 * Performs no storage, asset, or job-scan writes and never returns an intake provenance token.
 */
export const readJobTicketForSearch = actionWithOrg({
  args: { warehouseId: v.id("warehouses"), imageDataUrl: v.string() },
  returns: jobTicketPhotoSearchOutcome,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  rateLimit: JOB_SCAN_PHOTO_SEARCH_AI_RATE_LIMIT,
  handler: async (
    ctx,
    args,
  ): Promise<Infer<typeof jobTicketPhotoSearchOutcome>> => {
    if (!validLocationImage(args.imageDataUrl))
      return { ok: false as const, error: { code: "IMAGE_URL_INVALID" } };
    if (ctx.quota === undefined || !ctx.quota.allowed)
      return {
        ok: false as const,
        error: { code: "RATE_LIMITED" },
        retryAfterMs:
          ctx.quota?.retryAfterMs ??
          JOB_SCAN_PHOTO_SEARCH_AI_RATE_LIMIT.windowMs,
      };
    const request = imageProviderRequest({
      prompt: JOB_TICKET_SEARCH_PHOTO_PROMPT,
      instruction:
        "Read the JOB NO. and product barcode text printed on this job ticket.",
      imageUrl: args.imageDataUrl,
      name: "job_ticket_search_candidates",
      schema: JOB_TICKET_SEARCH_PHOTO_JSON_SCHEMA,
    });
    if (!request)
      return { ok: false as const, error: { code: "AI_UNAVAILABLE" } };
    let outcome: JobTicketProviderOutcome;
    try {
      outcome = await requestJobTicketProvider(request.send, {
        adapter: request.adapter,
        tracking: {
          port: ctx.aiUsage,
          feature: "AI_SEARCH",
          model: request.model,
        },
        validateContent: (content) =>
          parseJobTicketSearchCandidatesContent(content) !== null,
      });
    } catch {
      return { ok: false as const, error: { code: "AI_UNAVAILABLE" } };
    }
    if (!outcome.ok) {
      // Static fields only: never the photo, provider body, model text or key.
      console.warn(
        JSON.stringify({
          event: "jobScan.photoSearch.provider.failed",
          reason: outcome.reason,
          ...(outcome.status === undefined ? {} : { status: outcome.status }),
          attempts: outcome.attempts,
          elapsedMs: outcome.elapsedMs,
        }),
      );
      const code =
        outcome.reason === "timeout"
          ? ("AI_TIMEOUT" as const)
          : outcome.reason === "too_large" || outcome.reason === "malformed"
            ? ("AI_UNREADABLE" as const)
            : ("AI_UNAVAILABLE" as const);
      return { ok: false as const, error: { code } };
    }
    const candidates = parseJobTicketSearchCandidatesContent(outcome.content);
    if (candidates === null) {
      console.warn(
        JSON.stringify({
          event: "jobScan.photoSearch.provider.unreadable",
          attempts: outcome.attempts,
          elapsedMs: outcome.elapsedMs,
        }),
      );
      return { ok: false as const, error: { code: "AI_UNREADABLE" } };
    }
    return { ok: true as const, candidates };
  },
});

/** Interprets a natural-language job-scan search prompt without reading or writing records. */
export const interpretJobScanSearch = actionWithOrg({
  args: { warehouseId: v.id("warehouses"), prompt: v.string() },
  returns: jobScanSearchInterpretOutcome,
  permissionCode: READ,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  rateLimit: JOB_SCAN_SEARCH_AI_RATE_LIMIT,
  handler: async (
    ctx,
    args,
  ): Promise<Infer<typeof jobScanSearchInterpretOutcome>> =>
    runJobScanStructuredAi(ctx, {
      eventPrefix: "jobScan.searchAi",
      fallback: "MANUAL_SEARCH",
      rateLimitWindowMs: JOB_SCAN_SEARCH_AI_RATE_LIMIT.windowMs,
      prompt: args.prompt,
      buildBody: (model) =>
        jobScanSearchRequestBody({ model, prompt: args.prompt }),
      parse: (content) => parseJobScanSearchContent(content, args.prompt),
    }),
});

/** Proposes explicitly requested job-scan edits for client-side review; performs no writes. */
export const proposeJobScanEdit = actionWithOrg({
  args: { warehouseId: v.id("warehouses"), prompt: v.string() },
  returns: jobScanEditProposalOutcome,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  rateLimit: JOB_SCAN_EDIT_AI_RATE_LIMIT,
  handler: async (
    ctx,
    args,
  ): Promise<Infer<typeof jobScanEditProposalOutcome>> =>
    runJobScanStructuredAi(ctx, {
      eventPrefix: "jobScan.editAi",
      fallback: "MANUAL_EDIT",
      rateLimitWindowMs: JOB_SCAN_EDIT_AI_RATE_LIMIT.windowMs,
      prompt: args.prompt,
      buildBody: (model) =>
        jobScanEditRequestBody({ model, prompt: args.prompt }),
      parse: (content) => parseJobScanEditContent(content, args.prompt),
    }),
});

export const saveJobScans = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    locationText: v.string(),
    location: v.optional(mappedLocation),
    items: v.array(ticketItem),
    /** Superseded (never released): unfenced clearing is ignored. */
    clearDraft: v.optional(v.literal(true)),
    /** The observed draft version; kept for argument compatibility. */
    clearDraftVersion: v.optional(v.number()),
    /** The saving tab's draft token; kept for argument compatibility. */
    clearDraftTab: v.optional(v.string()),
    /**
     * The resumable draft generation (UX-014) this group was built from. The
     * save consumes it in this transaction: the caller's draft of that
     * generation is retired at any version, and a later save of the same
     * generation is refused with DRAFT_ALREADY_SAVED and the original
     * receipt. Without it nothing is cleared (fails closed).
     */
    clearDraftGeneration: v.optional(v.string()),
  },
  returns: writeOutcomeValidator,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.save", TABLE, async () => {
      if (!args.items.length || args.items.length > MAX_ITEMS)
        return failure("SCAN_GROUP_SIZE_INVALID");
      // A receipt outlives the generic dedupe window: a request ID reused
      // after its idempotency record expired can never insert a second
      // receipt (or rows) under the same identity. For the actor's own
      // receipt this is a definite "already committed" answer.
      const reused = await ctx.tenantDb
        .byIndex<Doc<"finishedGoodsJobScanReceipts">>(
          RECEIPTS,
          "by_orgId_warehouseId_requestId",
          [
            { field: "warehouseId", value: args.warehouseId },
            { field: "requestId", value: args.requestId },
          ],
        )
        .first();
      if (reused)
        return reused.actorUserId === ctx.tenant.actor._id
          ? refusal({
              code: "REQUEST_IDENTITY_REUSED",
              field: "requestId",
              requestId: reused.requestId,
            })
          : failure("REQUEST_ARGUMENT_CONFLICT", "requestId");
      // A draft generation is consumed by exactly one committed save. Any
      // later save of the same generation (another tab's restored copy, a
      // fresh request ID after a lost response) is the same group again.
      const draftGeneration = validGeneration(args.clearDraftGeneration)
        ? args.clearDraftGeneration
        : undefined;
      if (draftGeneration !== undefined) {
        const consumed = await ctx.tenantDb
          .byIndex<Doc<"finishedGoodsJobScanReceipts">>(
            RECEIPTS,
            "by_orgId_warehouseId_draftGeneration",
            [
              { field: "warehouseId", value: args.warehouseId },
              { field: "draftGeneration", value: draftGeneration },
            ],
          )
          .first();
        if (consumed && consumed.actorUserId === ctx.tenant.actor._id)
          return refusal({
            code: "DRAFT_ALREADY_SAVED",
            field: "clearDraftGeneration",
            requestId: consumed.requestId,
          });
      }
      for (const item of args.items) {
        const error = jobTicketError(item);
        if (error) return failure(error);
        const detailError = jobTicketDetailError(item);
        if (detailError) return failure(detailError.code, detailError.field);
      }
      // Validate the whole group before any insert or attachment transition.
      const assets = new Map<string, Doc<"jobTicketAssets">>();
      for (const item of args.items) {
        if (item.imageUrl && !item.imageAssetId)
          return failure("ATTACHMENT_INVALID");
        if (!item.imageAssetId) continue;
        const asset = await ctx.tenantDb.get<Doc<"jobTicketAssets">>(
          "jobTicketAssets",
          item.imageAssetId,
        );
        if (
          !asset ||
          asset.warehouseId !== args.warehouseId ||
          asset.createdByUserId !== ctx.tenant.actor._id ||
          asset.state !== "READY" ||
          asset.expiresAt <= Date.now() ||
          !asset.url ||
          assets.has(asset._id) ||
          (item.imageUrl && item.imageUrl !== asset.url)
        )
          return failure("ATTACHMENT_INVALID");
        assets.set(asset._id, asset);
      }
      const linked = new Set<string>();
      for (const item of args.items) {
        if (!item.aiUsageOperationId) continue;
        const op = await ctx.tenantDb
          .byIndex<Doc<"aiUsageOperations">>(
            "aiUsageOperations",
            "by_orgId_operationId",
            [{ field: "operationId", value: item.aiUsageOperationId }],
          )
          .unique();
        if (
          item.source !== "AI" ||
          !op ||
          op.feature !== "JOB_TICKET_SCAN" ||
          op.actorUserId !== ctx.tenant.actor._id ||
          op.warehouseId !== args.warehouseId ||
          op.jobScanId ||
          linked.has(op.operationId)
        )
          return failure("AI_USAGE_LINK_INVALID");
        linked.add(op.operationId);
      }
      const mapped = args.location
        ? await mapLocation(ctx, args.warehouseId, args.location)
        : null;
      if (args.location && !mapped) return failure("LOCATION_UNAVAILABLE");
      const locationText = (
        args.locationText.trim() ||
        mapped?.locationCode ||
        ""
      ).slice(0, 200);
      if (!locationText && !mapped) return failure("LOCATION_REQUIRED");
      let firstId = "";
      const stamps = created(ctx);
      const savedIds: Id<"finishedGoodsJobScans">[] = [];
      const customerMatches = new Map<string, ResolvedExactCustomerMatch>();
      for (const item of args.items) {
        const matchText = item.customer?.trim();
        let customerLink: {
          customerId?: Id<"customers">;
          customerLinkSource?: "AUTO";
        } = {};
        if (matchText && !autoLinkPaused()) {
          const key = normalizeCustomerName(matchText);
          let match = customerMatches.get(key);
          if (!match) {
            match = await resolveExactCustomerMatch(ctx.tenantDb, matchText);
            customerMatches.set(key, match);
          }
          if (match.kind === "MATCHED") {
            customerLink = {
              customerId: match.customerId,
              customerLinkSource: "AUTO",
            };
          }
        }
        // Every live save is classified, so blank tickets never enter the
        // legacy review stream and named unmatched ones enter the indexed one.
        const reviewPending = customerReviewState({
          customer: item.customer,
          ...customerLink,
        });
        const factoryOrder = item.factoryOrder.trim();
        const id = (await ctx.tenantDb.insert(TABLE, {
          ...item,
          ...customerLink,
          ...(reviewPending === undefined
            ? {}
            : { customerReviewPending: reviewPending }),
          imageUrl: item.imageAssetId
            ? assets.get(item.imageAssetId)!.url
            : undefined,
          factoryOrder,
          productBarcodeText: item.productBarcodeText.trim(),
          warehouseId: args.warehouseId,
          locationText,
          mapped: Boolean(mapped),
          ...(mapped ?? {}),
          ...stamps,
        })) as Id<"finishedGoodsJobScans">;
        if (customerLink.customerId) {
          await recordCustomerJobLink(
            ctx.tenantDb,
            args.warehouseId,
            customerLink.customerId,
            {
              jobScanId: id,
              factoryOrder,
              createdAt: stamps.createdAt,
            },
          );
        }
        if (item.imageAssetId)
          await ctx.tenantDb.patch("jobTicketAssets", item.imageAssetId, {
            state: "ATTACHED",
            jobScanId: id,
          });
        if (item.aiUsageOperationId) {
          const op = await ctx.tenantDb
            .byIndex<Doc<"aiUsageOperations">>(
              "aiUsageOperations",
              "by_orgId_operationId",
              [{ field: "operationId", value: item.aiUsageOperationId }],
            )
            .unique();
          await ctx.tenantDb.patch("aiUsageOperations", op!._id, {
            jobScanId: id,
          });
        }
        firstId ||= id;
        savedIds.push(id);
      }
      if (draftGeneration !== undefined)
        await consumeDraftGeneration(ctx, args.warehouseId, draftGeneration);
      // The explicit receipt: exactly these rows, for this request and actor.
      await ctx.tenantDb.insert(RECEIPTS, {
        warehouseId: args.warehouseId,
        requestId: args.requestId,
        actorUserId: ctx.tenant.actor._id,
        scanIds: savedIds,
        ...(draftGeneration === undefined ? {} : { draftGeneration }),
        createdAt: stamps.createdAt,
      });
      return { documentId: firstId };
    }),
});

export const updateJobScan = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    jobScanId: v.id("finishedGoodsJobScans"),
    requestId: v.string(),
    expectedVersion: v.number(),
    fields: v.optional(correctionFields),
    ticketPatch: v.optional(jobScanEditFields),
    customerLink: v.optional(customerLinkArg),
    location: v.optional(mappedLocation),
  },
  returns: writeOutcomeValidator,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.correct", TABLE, async () => {
      const before = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
        TABLE,
        args.jobScanId,
      );
      if (!before || before.warehouseId !== args.warehouseId || before.voided)
        return failure("NOT_FOUND");
      const version = before.version ?? 1;
      if (
        !Number.isSafeInteger(args.expectedVersion) ||
        args.expectedVersion !== version
      )
        return failure("STALE_REVISION");
      if (
        (args.fields && args.ticketPatch) ||
        (!args.fields && args.customerLink) ||
        (!args.fields &&
          !args.location &&
          !Object.keys(args.ticketPatch ?? {}).length)
      )
        return failure("FIELD_INVALID");
      const submitted = args.fields ?? args.ticketPatch ?? {};
      const factoryOrder = submitted.factoryOrder ?? before.factoryOrder;
      const productBarcodeText =
        submitted.productBarcodeText ?? before.productBarcodeText;
      const error = jobTicketError({ factoryOrder, productBarcodeText });
      if (error) return failure(error);
      const detailError = jobTicketDetailError(submitted);
      if (detailError) return failure(detailError.code, detailError.field);
      if (
        args.ticketPatch?.customer !== undefined &&
        !(await canReadCustomers(ctx))
      )
        return failure("CUSTOMER_LINK_REVIEW_REQUIRED", "customer");
      // A reviewed ticket correction can include a location. Resolve it before
      // applying any ticket changes, using the same warehouse lookup as remapping.
      const destination = args.location
        ? await mapLocation(ctx, args.warehouseId, args.location)
        : null;
      if (args.location && !destination) return failure("LOCATION_UNAVAILABLE");
      const locationPatch = destination
        ? {
            mapped: true,
            zoneId: undefined,
            supportPositionId: undefined,
            floorId: undefined,
            ...destination,
          }
        : undefined;
      const reviewCustomer = Boolean(
        args.fields || args.ticketPatch?.customer !== undefined,
      );
      const submittedCustomerText = reviewCustomer
        ? submitted.customer
        : before.customer;
      const nextCustomerText =
        submittedCustomerText?.trim() === before.customer?.trim()
          ? before.customer
          : submittedCustomerText?.trim() || undefined;
      const explicit = await resolveExplicitCustomerLink(
        ctx,
        args.customerLink,
        before,
      );
      if (!explicit.ok) return failure(explicit.code, "customerId");
      let {
        customerId: nextCustomerId,
        customerLinkSource: nextCustomerLinkSource,
      } = explicit;
      if (
        (!args.customerLink || args.customerLink.action === "KEEP") &&
        nextCustomerText !== before.customer &&
        before.customerLinkSource !== "MANUAL" &&
        before.customerLinkSource !== "UNLINKED"
      ) {
        const match = autoLinkPaused()
          ? { kind: "UNMATCHED" as const }
          : await resolveExactCustomerMatch(ctx.tenantDb, nextCustomerText);
        if (match.kind === "MATCHED") {
          nextCustomerId = match.customerId;
          nextCustomerLinkSource = "AUTO";
        } else {
          nextCustomerId = undefined;
          nextCustomerLinkSource = undefined;
        }
      }
      if (
        args.ticketPatch?.customer !== undefined &&
        (nextCustomerId !== before.customerId ||
          nextCustomerLinkSource !== before.customerLinkSource)
      )
        return failure("CUSTOMER_LINK_REVIEW_REQUIRED", "customer");
      const nextReviewPending = reviewCustomer
        ? customerReviewState({
            voided: before.voided,
            customer: nextCustomerText,
            customerId: nextCustomerId,
            customerLinkSource: nextCustomerLinkSource,
          })
        : before.customerReviewPending;
      const normalized = {
        factoryOrder: factoryOrder.trim(),
        productBarcodeText: productBarcodeText.trim(),
        partName: submitted.partName?.trim() || undefined,
        customer: nextCustomerText,
        customerId: nextCustomerId,
        customerLinkSource: nextCustomerLinkSource,
        deliveryDate: submitted.deliveryDate?.trim() || undefined,
        manufacturingDate: submitted.manufacturingDate?.trim() || undefined,
        quantity: submitted.quantity,
        factoryQuantity: submitted.factoryQuantity,
        customerQuantity: submitted.customerQuantity,
        storageFormat: submitted.storageFormat,
      };
      // Full edits can explicitly clear old values. A reviewed patch only
      // writes its listed fields, leaving legacy values byte-for-byte intact.
      const fields: {
        [Field in keyof typeof normalized]?:
          (typeof normalized)[Field] | undefined;
      } = args.fields
        ? normalized
        : {
            ...Object.fromEntries(
              (Object.keys(submitted) as (keyof typeof submitted)[]).map(
                (field) => [field, normalized[field]],
              ),
            ),
          };
      const changes = [...diffFields(before, fields)];
      if (locationPatch && diffFields(before, locationPatch).length) {
        changes.push({
          field: "location",
          from: before.locationCode ?? before.locationText,
          to: locationPatch.locationCode,
        });
      }
      if (
        !changes.length &&
        before.customerReviewPending !== nextReviewPending
      ) {
        // Classification only: no correction, so open editors stay current.
        await ctx.tenantDb.patch(TABLE, before._id, {
          customerReviewPending: nextReviewPending,
        });
      } else if (changes.length) {
        const now = Math.max(Date.now(), before.updatedAt + 1);
        await ctx.tenantDb.patch(TABLE, before._id, {
          ...fields,
          ...locationPatch,
          ...(reviewCustomer
            ? { customerReviewPending: nextReviewPending }
            : {}),
          version: version + 1,
          correctedAt: now,
          correctedByUserId: ctx.tenant.actor._id,
          updatedAt: now,
          updatedByUserId: ctx.tenant.actor._id,
        });
        if (before.customerId && before.customerId !== nextCustomerId) {
          await refreshCustomerLatestJob(
            ctx.tenantDb,
            args.warehouseId,
            before.customerId,
          );
        }
        if (
          nextCustomerId &&
          (before.customerId !== nextCustomerId ||
            (fields.factoryOrder !== undefined &&
              before.factoryOrder !== fields.factoryOrder))
        ) {
          await refreshCustomerLatestJob(
            ctx.tenantDb,
            args.warehouseId,
            nextCustomerId,
          );
        }
      }
      return { documentId: before._id, changes };
    }),
});

/**
 * Recent corrections are read independently from the inventory and location,
 * with the record's current editable values.
 */
export const listJobScanCorrections = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    jobScanId: v.id("finishedGoodsJobScans"),
  },
  permissionCode: READ,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const record = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
      TABLE,
      args.jobScanId,
    );
    if (!record || record.warehouseId !== args.warehouseId) return null;
    // An archived record's history and current values are manager-only.
    if (record.voided && !(await canManageJobScans(ctx))) return null;
    const history = await ctx.tenantDb
      .byIndex<Doc<"auditEvents">>(
        "auditEvents",
        "by_orgId_entityTable_entityId_occurredAt",
        [
          { field: "entityTable", value: TABLE },
          { field: "entityId", value: record._id },
        ],
      )
      .page({ limit: 50, order: "desc" });
    const allowCustomerRead = await canReadCustomers(ctx);
    const linkedCustomer =
      allowCustomerRead && record.customerId
        ? await ctx.tenantDb.get<Doc<"customers">>(
            "customers",
            record.customerId,
          )
        : null;
    const customerLinkAuditFields = new Set([
      "customerId",
      "customerLinkSource",
    ]);
    return {
      complete: history.isDone,
      items: history.page
        .filter(
          (event) =>
            event.action === "finishedGoods.jobScan.correct" &&
            event.outcome === "ALLOWED" &&
            event.warehouseId === args.warehouseId,
        )
        .map((event) => {
          const visibleChanges = allowCustomerRead
            ? (event.changes ?? [])
            : (event.changes ?? []).filter(
                (change) => !customerLinkAuditFields.has(change.field),
              );
          return {
            id: event._id,
            at: event.occurredAt,
            actorUserId: event.actorUserId,
            changes: visibleChanges,
          };
        })
        .filter((item) => item.changes.length > 0),
      // The correction editor's live baseline: the list row stops updating
      // once another session moves the record off the visible page.
      current: {
        version: record.version ?? 1,
        factoryOrder: record.factoryOrder,
        productBarcodeText: record.productBarcodeText,
        partName: record.partName,
        customer: record.customer,
        ...(allowCustomerRead && record.customerId !== undefined
          ? { customerId: record.customerId }
          : {}),
        ...(allowCustomerRead && record.customerLinkSource !== undefined
          ? { customerLinkSource: record.customerLinkSource }
          : {}),
        ...(allowCustomerRead && linkedCustomer?.name !== undefined
          ? { customerName: linkedCustomer.name }
          : {}),
        ...(allowCustomerRead && linkedCustomer?.code !== undefined
          ? { customerCode: linkedCustomer.code }
          : {}),
        deliveryDate: record.deliveryDate,
        manufacturingDate: record.manufacturingDate,
        quantity: record.quantity,
        factoryQuantity: record.factoryQuantity,
        customerQuantity: record.customerQuantity,
        storageFormat: record.storageFormat,
      },
    };
  },
});

export const assignJobScanLocation = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    ids: v.array(v.id("finishedGoodsJobScans")),
    // Optional only for clients predating the review step. New clients send
    // the complete reviewed selection, checked atomically before any write.
    expectedVersions: v.optional(
      v.array(
        v.object({ id: v.id("finishedGoodsJobScans"), version: v.number() }),
      ),
    ),
    location: mappedLocation,
  },
  returns: v.any(),
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.assign", TABLE, async () => {
      const invalidSelection = await validateJobScanSelection(
        ctx,
        args.warehouseId,
        args.ids,
      );
      if (invalidSelection) return invalidSelection;
      if (args.expectedVersions) {
        const versions = new Map(
          args.expectedVersions.map((item) => [item.id, item.version]),
        );
        const selected = new Set(args.ids);
        if (
          versions.size !== selected.size ||
          versions.size !== args.expectedVersions.length
        )
          return failure("STALE_REVISION");
        for (const id of selected) {
          const expected = versions.get(id);
          const record = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
            TABLE,
            id,
          );
          if (
            !record ||
            !Number.isSafeInteger(expected) ||
            expected !== (record.version ?? 1)
          )
            return failure("STALE_REVISION");
        }
      }
      // Archived rows are restored first; checked before any write.
      for (const id of new Set(args.ids))
        if (
          (await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(TABLE, id))
            ?.voided
        )
          return failure("ALREADY_ARCHIVED");
      const mapped = await mapLocation(ctx, args.warehouseId, args.location);
      if (!mapped) return failure("LOCATION_UNAVAILABLE");
      for (const id of new Set(args.ids)) {
        const before = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
          TABLE,
          id,
        );
        if (!before) return failure("NOT_FOUND");
        await ctx.tenantDb.patch(TABLE, id, {
          mapped: true,
          zoneId: undefined,
          supportPositionId: undefined,
          floorId: undefined,
          ...mapped,
          ...stamp(ctx),
          version: (before.version ?? 1) + 1,
          updatedAt: Math.max(Date.now(), before.updatedAt + 1),
        });
      }
      return { documentId: args.ids[0]! };
    }),
});

/** Archived rows keep private evidence: only managers may read them. */
async function canManageJobScans(ctx: TenantFunctionContext) {
  return (await grantedPermissionsAmong(ctx, [MANAGE])).includes(MANAGE);
}

/** Every affected ID is audited, so a bulk change can be traced and recovered. */
const affectedIds = (ids: readonly string[]) => ({
  field: "ids",
  to: JSON.stringify([...new Set(ids)]),
});

/** Permanently remove rows, releasing their photo to the attachment grace. */
async function purgeRows(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  ids: readonly Id<"finishedGoodsJobScans">[],
) {
  const affectedCustomers = new Set<Id<"customers">>();
  for (const id of new Set(ids)) {
    const scan = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
      TABLE,
      id,
    );
    if (scan?.customerId) affectedCustomers.add(scan.customerId);
    if (scan?.imageAssetId) {
      const asset = await ctx.tenantDb.get<Doc<"jobTicketAssets">>(
        "jobTicketAssets",
        scan.imageAssetId,
      );
      if (asset?.jobScanId === id)
        await ctx.tenantDb.patch("jobTicketAssets", asset._id, {
          state: "READY",
          jobScanId: undefined,
          expiresAt: Date.now() + ATTACHMENT_GRACE_MS,
        });
    }
    await ctx.tenantDb.delete(TABLE, id);
  }
  for (const customerId of affectedCustomers)
    await refreshCustomerLatestJob(ctx.tenantDb, warehouseId, customerId);
}

export const deleteJobScans = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    ids: v.array(v.id("finishedGoodsJobScans")),
  },
  returns: v.any(),
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.delete", TABLE, async () => {
      const invalidSelection = await validateJobScanSelection(
        ctx,
        args.warehouseId,
        args.ids,
      );
      if (invalidSelection) return invalidSelection;
      // Legacy, unversioned purge kept for older clients. The ledger now uses
      // purgeArchivedJobScans, which only removes reviewed archived rows.
      const ids = [...new Set(args.ids)];
      await purgeRows(ctx, args.warehouseId, ids);
      return { documentId: ids[0]!, changes: [affectedIds(ids)] };
    }),
});

const MAX_ARCHIVE_REASON = 200;
const reviewedSelection = v.array(
  v.object({ id: v.id("finishedGoodsJobScans"), version: v.number() }),
);

/**
 * Archive and restore share one exact reviewed selection: every ID once, at
 * the version the operator saw, in this warehouse and in the expected state.
 */
async function reviewedScans(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  ids: readonly Id<"finishedGoodsJobScans">[],
  expected: readonly { id: string; version: number }[],
  archived: boolean,
) {
  const invalid = await validateJobScanSelection(ctx, warehouseId, ids);
  if (invalid) return invalid;
  const versions = new Map(expected.map((item) => [item.id, item.version]));
  const selected = new Set(ids);
  if (
    selected.size !== ids.length ||
    versions.size !== selected.size ||
    versions.size !== expected.length
  )
    return failure("STALE_REVISION");
  const scans: Doc<"finishedGoodsJobScans">[] = [];
  for (const id of selected) {
    const scan = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
      TABLE,
      id,
    );
    if (!scan || versions.get(id) !== (scan.version ?? 1))
      return failure("STALE_REVISION");
    if (Boolean(scan.voided) !== archived)
      return failure(archived ? "NOT_ARCHIVED" : "ALREADY_ARCHIVED");
    scans.push(scan);
  }
  return scans;
}

async function refreshCustomers(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  scans: readonly Doc<"finishedGoodsJobScans">[],
) {
  for (const customerId of new Set(
    scans.flatMap((scan) => (scan.customerId ? [scan.customerId] : [])),
  ))
    await refreshCustomerLatestJob(ctx.tenantDb, warehouseId, customerId);
}

/**
 * Reversible removal: the row keeps its identity, version history, photo and
 * AI link, and leaves every live view (ledger, search, customer activity and
 * review). `deleteJobScans` remains the separate, permanent purge.
 */
export const archiveJobScans = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    ids: v.array(v.id("finishedGoodsJobScans")),
    expectedVersions: reviewedSelection,
    reason: v.optional(v.string()),
  },
  returns: writeOutcomeValidator,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.archive", TABLE, async () => {
      const reason = args.reason?.trim() ?? "";
      if (reason.length > MAX_ARCHIVE_REASON)
        return failure("FIELD_TOO_LONG", "reason");
      const scans = await reviewedScans(
        ctx,
        args.warehouseId,
        args.ids,
        args.expectedVersions,
        false,
      );
      if (!Array.isArray(scans)) return scans;
      const now = Date.now();
      for (const scan of scans)
        await ctx.tenantDb.patch(TABLE, scan._id, {
          voided: true,
          voidReason: reason || undefined,
          voidedAt: now,
          voidedByUserId: ctx.tenant.actor._id,
          customerReviewPending: customerReviewState({ ...scan, voided: true }),
          ...stamp(ctx),
          version: (scan.version ?? 1) + 1,
          updatedAt: Math.max(now, scan.updatedAt + 1),
        });
      await refreshCustomers(ctx, args.warehouseId, scans);
      return {
        documentId: scans[0]!._id,
        changes: [
          { field: "archived", to: String(scans.length) },
          affectedIds(scans.map((scan) => scan._id)),
          ...(reason ? [{ field: "reason", to: reason }] : []),
        ],
      };
    }),
});

/**
 * Restores archived rows with the same identity. A mapped row is restored
 * only while its location still resolves in this warehouse; otherwise the
 * operator restores after the location is fixed (no silent unmapping).
 */
export const restoreJobScans = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    ids: v.array(v.id("finishedGoodsJobScans")),
    expectedVersions: reviewedSelection,
  },
  returns: writeOutcomeValidator,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.restore", TABLE, async () => {
      const scans = await reviewedScans(
        ctx,
        args.warehouseId,
        args.ids,
        args.expectedVersions,
        true,
      );
      if (!Array.isArray(scans)) return scans;
      // The same destination check as a save: a legacy zone-only mapping
      // resolves through its zone (and support position), like a fresh save.
      for (const scan of scans) {
        const destination = scan.locationId
          ? { locationId: scan.locationId }
          : scan.zoneId
            ? {
                zoneId: scan.zoneId,
                ...(scan.supportPositionId
                  ? { supportPositionId: scan.supportPositionId }
                  : {}),
              }
            : null;
        if (
          scan.mapped &&
          destination &&
          !(await mapLocation(ctx, args.warehouseId, destination))
        )
          return failure("LOCATION_UNAVAILABLE");
      }
      const now = Date.now();
      for (const scan of scans) {
        const restored = { ...scan, voided: undefined };
        await ctx.tenantDb.patch(TABLE, scan._id, {
          voided: undefined,
          voidReason: undefined,
          voidedAt: undefined,
          voidedByUserId: undefined,
          customerReviewPending: customerReviewState(restored),
          ...stamp(ctx),
          version: (scan.version ?? 1) + 1,
          updatedAt: Math.max(now, scan.updatedAt + 1),
        });
      }
      await refreshCustomers(ctx, args.warehouseId, scans);
      return {
        documentId: scans[0]!._id,
        changes: [
          { field: "restored", to: String(scans.length) },
          affectedIds(scans.map((scan) => scan._id)),
        ],
      };
    }),
});

/**
 * Permanent purge from the archived view: only reviewed rows that are still
 * archived at the exact version the operator saw. A row restored (or edited)
 * in another session refuses the whole purge before anything is removed.
 */
export const purgeArchivedJobScans = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    ids: v.array(v.id("finishedGoodsJobScans")),
    expectedVersions: reviewedSelection,
  },
  returns: writeOutcomeValidator,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.purge", TABLE, async () => {
      const scans = await reviewedScans(
        ctx,
        args.warehouseId,
        args.ids,
        args.expectedVersions,
        true,
      );
      if (!Array.isArray(scans)) return scans;
      const ids = scans.map((scan) => scan._id);
      await purgeRows(ctx, args.warehouseId, ids);
      return {
        documentId: ids[0]!,
        changes: [
          { field: "purged", to: String(ids.length) },
          affectedIds(ids),
        ],
      };
    }),
});

/**
 * Suggested link targets for one ticket: products in the same warehouse whose
 * SKU equals the ticket's product barcode, and their recent batches (a lot
 * equal to the Job No. is flagged). Suggestions only; linking is explicit.
 */
export const jobScanLinkCandidates = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    jobScanId: v.id("finishedGoodsJobScans"),
  },
  returns: v.any(),
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const scan = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
      TABLE,
      args.jobScanId,
    );
    if (!scan || scan.warehouseId !== args.warehouseId || scan.voided)
      return null;
    const sku = scan.productBarcodeText.trim().toUpperCase();
    const products = sku
      ? (
          await ctx.tenantDb
            .byIndex<Doc<"finishedGoodsProducts">>(
              "finishedGoodsProducts",
              "by_orgId_warehouseId_sku",
              [
                { field: "warehouseId", value: args.warehouseId },
                { field: "sku", value: sku },
              ],
            )
            .take(5)
        ).filter((product) => linkableProduct(product, args.warehouseId))
      : [];
    const lot = scan.factoryOrder.trim().toUpperCase();
    return {
      version: scan.version ?? 1,
      linked: await linkView(ctx, scan),
      products: await Promise.all(
        products.map(async (product) => {
          const batches = await ctx.tenantDb
            .byIndex<Doc<"finishedGoodsBatches">>(
              "finishedGoodsBatches",
              "by_orgId_warehouseId_productId_updatedAt",
              [
                { field: "warehouseId", value: args.warehouseId },
                { field: "productId", value: product._id },
              ],
            )
            .take(10, "desc");
          return {
            productId: product._id,
            updatedAt: product.updatedAt,
            sku: product.sku,
            name: product.name,
            batches: await Promise.all(
              batches.map(async (batch) => {
                const owner = await batchTicket(
                  ctx,
                  args.warehouseId,
                  batch._id,
                );
                return {
                  batchId: batch._id,
                  // The reviewed revision: linking refuses if it changed.
                  updatedAt: batch.updatedAt,
                  revision: batch.revision,
                  lot: batch.lot,
                  status: batch.status,
                  totalQuantity: batch.totalQuantity,
                  lotMatches:
                    Boolean(lot) && batch.lot?.trim().toUpperCase() === lot,
                  // Another ticket already owns this batch's link.
                  linkedElsewhere: owner !== null && owner._id !== scan._id,
                };
              }),
            ),
          };
        }),
      ),
    };
  },
});

function linkableProduct(
  product: Doc<"finishedGoodsProducts">,
  warehouseId: Id<"warehouses">,
) {
  return (
    product.warehouseId === warehouseId &&
    product.status === "ACTIVE" &&
    product.archivedAt === undefined
  );
}

async function batchTicket(
  ctx: TenantFunctionContext,
  warehouseId: Id<"warehouses">,
  batchId: Id<"finishedGoodsBatches">,
) {
  return ctx.tenantDb
    .byIndex<Doc<"finishedGoodsJobScans">>(
      TABLE,
      "by_orgId_warehouseId_linkedBatchId",
      [
        { field: "warehouseId", value: warehouseId },
        { field: "linkedBatchId", value: batchId },
      ],
    )
    .first();
}

/** The readable link of a ticket; a link whose target left reads as stale. */
async function linkView(
  ctx: TenantFunctionContext,
  scan: Doc<"finishedGoodsJobScans">,
) {
  if (!scan.linkedProductId) return null;
  const [product, batch] = await Promise.all([
    ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
      "finishedGoodsProducts",
      scan.linkedProductId,
    ),
    scan.linkedBatchId
      ? ctx.tenantDb.get<Doc<"finishedGoodsBatches">>(
          "finishedGoodsBatches",
          scan.linkedBatchId,
        )
      : Promise.resolve(null),
  ]);
  const sameWarehouse = product?.warehouseId === scan.warehouseId;
  const batchHere =
    batch !== null && batch.warehouseId === scan.warehouseId ? batch : null;
  return {
    productId: scan.linkedProductId,
    ...(scan.linkedBatchId ? { batchId: scan.linkedBatchId } : {}),
    ...(sameWarehouse ? { sku: product!.sku, name: product!.name } : {}),
    ...(batchHere ? { lot: batchHere.lot } : {}),
    // Inactive/archived products and a batch that moved to another product
    // read as unavailable; the stored link stays for reconciliation.
    available:
      sameWarehouse &&
      linkableProduct(product!, scan.warehouseId) &&
      (!scan.linkedBatchId ||
        (batchHere !== null && batchHere.productId === scan.linkedProductId)),
  };
}

/**
 * Explicitly link a reviewed ticket to a same-warehouse product and,
 * optionally, one of its batches. Idempotent per request; a ticket holds one
 * link and a batch belongs to at most one ticket. Unlink before relinking.
 */
export const linkJobScan = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    jobScanId: v.id("finishedGoodsJobScans"),
    expectedVersion: v.number(),
    productId: v.id("finishedGoodsProducts"),
    batchId: v.optional(v.id("finishedGoodsBatches")),
    /**
     * The reviewed candidate revisions (`updatedAt` from
     * jobScanLinkCandidates). Required in practice: a link without them, or
     * with a changed product/batch (name, lot, SKU…), is refused.
     */
    expectedProductUpdatedAt: v.optional(v.number()),
    expectedBatchUpdatedAt: v.optional(v.number()),
    /**
     * The reviewed material values, compared directly so a same-millisecond
     * write that keeps `updatedAt` equal still refuses: the product name,
     * and for a batch its revision, lot, status and total quantity.
     */
    expectedProductName: v.optional(v.string()),
    expectedBatchRevision: v.optional(v.number()),
    expectedBatchLot: v.optional(v.string()),
    expectedBatchStatus: v.optional(v.string()),
    expectedBatchTotalQuantity: v.optional(v.number()),
  },
  returns: writeOutcomeValidator,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.link", TABLE, async () => {
      const scan = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
        TABLE,
        args.jobScanId,
      );
      if (!scan || scan.warehouseId !== args.warehouseId)
        return failure("NOT_FOUND");
      if (scan.voided) return failure("ALREADY_ARCHIVED");
      if ((scan.version ?? 1) !== args.expectedVersion)
        return failure("STALE_REVISION");
      if (scan.linkedProductId) return failure("LINK_EXISTS");
      const product = await ctx.tenantDb.get<Doc<"finishedGoodsProducts">>(
        "finishedGoodsProducts",
        args.productId,
      );
      // The authoritative candidate set: an active same-warehouse product
      // whose SKU is this ticket's product barcode (as suggested).
      if (
        !product ||
        !linkableProduct(product, args.warehouseId) ||
        product.sku !== scan.productBarcodeText.trim().toUpperCase()
      )
        return failure("LINK_TARGET_UNAVAILABLE", "productId");
      if (
        product.updatedAt !== args.expectedProductUpdatedAt ||
        product.name !== args.expectedProductName
      )
        return failure("STALE_REVISION", "productId");
      if (args.batchId) {
        const batch = await ctx.tenantDb.get<Doc<"finishedGoodsBatches">>(
          "finishedGoodsBatches",
          args.batchId,
        );
        if (
          !batch ||
          batch.warehouseId !== args.warehouseId ||
          batch.productId !== product._id
        )
          return failure("LINK_TARGET_UNAVAILABLE", "batchId");
        if (
          batch.updatedAt !== args.expectedBatchUpdatedAt ||
          batch.revision !== args.expectedBatchRevision ||
          batch.lot !== args.expectedBatchLot ||
          batch.status !== args.expectedBatchStatus ||
          batch.totalQuantity !== args.expectedBatchTotalQuantity
        )
          return failure("STALE_REVISION", "batchId");
        if (await batchTicket(ctx, args.warehouseId, batch._id))
          return failure("LINK_EXISTS", "batchId");
      }
      const now = Date.now();
      await ctx.tenantDb.patch(TABLE, scan._id, {
        linkedProductId: product._id,
        linkedBatchId: args.batchId,
        linkedAt: now,
        linkedByUserId: ctx.tenant.actor._id,
        ...stamp(ctx),
        version: (scan.version ?? 1) + 1,
        updatedAt: Math.max(now, scan.updatedAt + 1),
      });
      return {
        documentId: scan._id,
        changes: [
          { field: "linkedProductId", to: product._id },
          ...(args.batchId
            ? [{ field: "linkedBatchId", to: args.batchId }]
            : []),
        ],
      };
    }),
});

/** Remove a ticket's link at the reviewed version; confirmed history stays audited. */
export const unlinkJobScan = mutationWithOrg({
  writer: inventoryWriter,
  args: {
    warehouseId: v.id("warehouses"),
    requestId: v.string(),
    jobScanId: v.id("finishedGoodsJobScans"),
    expectedVersion: v.number(),
  },
  returns: writeOutcomeValidator,
  permissionCode: MANAGE,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) =>
    command(ctx, args, "finishedGoods.jobScan.unlink", TABLE, async () => {
      const scan = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
        TABLE,
        args.jobScanId,
      );
      if (!scan || scan.warehouseId !== args.warehouseId)
        return failure("NOT_FOUND");
      if (scan.voided) return failure("ALREADY_ARCHIVED");
      if ((scan.version ?? 1) !== args.expectedVersion)
        return failure("STALE_REVISION");
      if (!scan.linkedProductId) return failure("NOT_LINKED");
      const now = Date.now();
      await ctx.tenantDb.patch(TABLE, scan._id, {
        linkedProductId: undefined,
        linkedBatchId: undefined,
        linkedAt: undefined,
        linkedByUserId: undefined,
        ...stamp(ctx),
        version: (scan.version ?? 1) + 1,
        updatedAt: Math.max(now, scan.updatedAt + 1),
      });
      return {
        documentId: scan._id,
        changes: [
          { field: "linkedProductId", from: scan.linkedProductId },
          ...(scan.linkedBatchId
            ? [{ field: "linkedBatchId", from: scan.linkedBatchId }]
            : []),
        ],
      };
    }),
});

export const listJobScans = queryWithOrg({
  args: {
    warehouseId: v.id("warehouses"),
    filter: jobScanFilter,
    search: v.optional(v.string()),
    /**
     * Match a whole job number, barcode, or current location (captured text only without a current code).
     * When paired with `searchField: "factoryOrder" | "productBarcodeText"`, matches exact code only in that field.
     */
    exactCode: v.optional(v.boolean()),
    searchField: v.optional(jobScanSearchField),
    /** Archived (reversibly removed) rows instead of live rows, in every status. */
    archived: v.optional(v.literal(true)),
    /** A resolved storage QR searches current assignments by identity. */
    locationId: optionalText,
    /**
     * Save receipt: the request ID of the caller's own `saveJobScans` command.
     * Lists exactly the live rows that command inserted, in every status,
     * ignoring the other criteria, with counts of archived/removed rows.
     */
    saveRequestId: optionalText,
    /**
     * Superseded row-anchored receipt (never released). Accepted for argument
     * compatibility; a row ID cannot prove which save inserted a row, so it
     * lists nothing.
     */
    receiptId: optionalText,
    /** Optional structured filters applied alongside status and text search. */
    facets: v.optional(jobScanSearchFacets),
    cursor: v.optional(v.union(v.string(), v.null())),
    /**
     * Current clients opt into `scanning` progress. Without it each response
     * is a complete, possibly short page, as clients before this field expect.
     */
    progressive: v.optional(v.boolean()),
    /** Continuation of a page whose bounded scan has not filled it yet. */
    scanCursor: v.optional(v.string()),
    /** Client retry identity: a new value opens a fresh subscription. Ignored. */
    attempt: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  returns: v.any(),
  permissionCode: READ,
  target: { table: TABLE },
  warehouseId: (args) => args.warehouseId,
  handler: async (ctx, args) => {
    const archivedView = args.archived === true;
    // Archived evidence (photo, AI text, reason, actor) is manager-only;
    // refuse before any row, receipt or photo is read.
    if (archivedView && !(await canManageJobScans(ctx)))
      return {
        status: "ready" as const,
        scanned: 0,
        items: [],
        isDone: true,
        continueCursor: "",
        archivedAccess: "DENIED" as const,
      };
    const filter = archivedView ? ("ALL" as const) : args.filter;
    const reader =
      filter === "ALL"
        ? ctx.tenantDb.byIndex<Doc<"finishedGoodsJobScans">>(
            TABLE,
            "by_orgId_warehouseId_createdAt",
            [{ field: "warehouseId", value: args.warehouseId }],
          )
        : ctx.tenantDb.byIndex<Doc<"finishedGoodsJobScans">>(
            TABLE,
            "by_orgId_warehouseId_mapped_createdAt",
            [
              { field: "warehouseId", value: args.warehouseId },
              { field: "mapped", value: filter === "MAPPED" },
            ],
          );
    const pageSize = Math.min(
      Math.max(1, Math.floor(args.pageSize ?? 20)),
      100,
    );
    const requestedNeedle =
      args.locationId === undefined
        ? normalizeJobScanSearch(args.search ?? "")
        : "";
    const location =
      args.locationId && args.locationId.length <= 100
        ? await jobLocationReader(ctx, args.warehouseId).byId({
            locationId: args.locationId,
          })
        : null;
    // Older scans can carry only their layout references. Resolve both aliases
    // of the ledger identity, including a retired default position of an active area.
    const [legacyZone, legacyPosition] = location?.zoneId
      ? await Promise.all([
          ctx.tenantDb.get<Doc<"storageZones">>(
            "storageZones",
            location.zoneId,
          ),
          ctx.tenantDb
            .byIndex<Doc<"storagePositions">>(
              "storagePositions",
              "by_orgId_locationId",
              [{ field: "locationId", value: location.locationId }],
            )
            .first(),
        ])
      : [null, null];
    const searchField = requestedNeedle ? args.searchField : undefined;
    const exactCodeField =
      args.exactCode === true &&
      (searchField === "factoryOrder" || searchField === "productBarcodeText")
        ? searchField
        : undefined;
    const exactFactoryOrder =
      searchField === "factoryOrder" &&
      isSavedFactoryOrderCode(requestedNeedle);
    const exact =
      Boolean(requestedNeedle) && !searchField && args.exactCode === true;
    const locationCode =
      searchField === "location" || exact
        ? normalizeJobLocationCode(args.search ?? "")
        : null;
    // Registration has its own case normalization and preserves width.
    // Resolve the scanned or requested code against that same warehouse index.
    const registeredLocation = locationCode
      ? await ctx.tenantDb
          .byIndex<Doc<"locations">>("locations", "by_orgId_warehouseId_code", [
            { field: "warehouseId", value: args.warehouseId },
            { field: "code", value: locationCode },
          ])
          .first()
      : null;
    const registeredSearchNeedle = registeredLocation
      ? normalizeJobScanSearch(registeredLocation.code)
      : null;
    const needle = exact
      ? requestedNeedle
      : (registeredSearchNeedle ?? requestedNeedle);
    const exactLocationAddress =
      searchField === "location" && isSavedLocationAddress(needle);
    const locationCodeNeedle =
      registeredLocation || exact
        ? normalizeJobScanLocationScan(
            registeredLocation?.code ?? args.search ?? "",
          )
        : "";
    const buildingNeedle =
      args.facets?.building !== undefined
        ? normalizeJobScanSearch(args.facets.building)
        : "";
    const removeBuildingLabel = (name: string) =>
      name.replace(/^(?:building\s+|อาคาร\s*)(?=\S)/u, "");
    const buildingOperand = removeBuildingLabel(buildingNeedle);
    // A known code identifies one building, even if another name contains it.
    // The AI can return either the code or the complete "Building <code>" label.
    const findBuildingByCode = async (operand: string) => {
      if (!operand) return null;
      const code = normalizeCode(operand, {
        maxLength: 64,
        caseFolding: "UPPERCASE",
      });
      if (!code.ok) return null;
      return ctx.tenantDb
        .byIndex<Doc<"storageBuildings">>(
          "storageBuildings",
          "by_orgId_warehouseId_code",
          [
            { field: "warehouseId", value: args.warehouseId },
            { field: "code", value: code.value },
          ],
        )
        .first();
    };
    const exactBuilding =
      (await findBuildingByCode(buildingNeedle)) ??
      (buildingOperand === buildingNeedle
        ? null
        : await findBuildingByCode(buildingOperand));
    const rawFloor = args.facets?.floor;
    const floorInvalid =
      rawFloor !== undefined &&
      (!Number.isSafeInteger(rawFloor) || rawFloor < 0);
    const floorFacet =
      rawFloor !== undefined && !floorInvalid ? rawFloor : undefined;
    const storageFormatFacet = args.facets?.storageFormat;
    const hasFacets =
      Boolean(buildingNeedle) ||
      floorFacet !== undefined ||
      floorInvalid ||
      storageFormatFacet !== undefined;
    // Bind the full predicate to the cursor while retaining existing cursor scopes.
    const criteriaScope =
      exact ||
      exactCodeField ||
      searchField ||
      hasFacets ||
      archivedView ||
      args.locationId !== undefined
        ? {
            ...(archivedView ? { archived: true } : {}),
            ...(exact ? { exactCode: true, locationCodeNeedle } : {}),
            ...(exactCodeField ? { exactCode: true } : {}),
            ...(searchField ? { searchField } : {}),
            ...(registeredLocation
              ? { registeredLocationId: registeredLocation._id }
              : exactLocationAddress
                ? { exactLocationAddress: true }
                : {}),
            ...(args.locationId !== undefined
              ? { locationId: location?.locationId ?? "invalid" }
              : {}),
            ...(buildingNeedle ? { building: buildingNeedle } : {}),
            ...(exactBuilding ? { buildingId: exactBuilding._id } : {}),
            ...(floorInvalid
              ? { floor: "invalid" }
              : floorFacet !== undefined
                ? { floor: floorFacet }
                : {}),
            ...(storageFormatFacet !== undefined
              ? { storageFormat: storageFormatFacet }
              : {}),
          }
        : undefined;
    const allowCustomerRead = await canReadCustomers(ctx);
    // Parents are shared by many records: read each once per request.
    const cached = new Map<string, Promise<unknown>>();
    const parent = <T>(
      table:
        "storageZones" | "storageBuildings" | "storageFloors" | "customers",
      id: string | undefined,
    ): Promise<T | null> => {
      if (!id) return Promise.resolve(null);
      const key = `${table}:${id}`;
      if (!cached.has(key)) cached.set(key, ctx.tenantDb.get<never>(table, id));
      return cached.get(key) as Promise<T | null>;
    };
    const parents = async (scan: Doc<"finishedGoodsJobScans">) => {
      const zone =
        scan.buildingId && scan.floorId
          ? null
          : await parent<Doc<"storageZones">>("storageZones", scan.zoneId);
      const [building, floor] = await Promise.all([
        parent<Doc<"storageBuildings">>(
          "storageBuildings",
          scan.buildingId ?? zone?.buildingId,
        ),
        parent<Doc<"storageFloors">>(
          "storageFloors",
          scan.floorId ?? zone?.floorId,
        ),
      ]);
      return {
        building: building?.warehouseId === args.warehouseId ? building : null,
        floor: floor?.warehouseId === args.warehouseId ? floor : null,
      };
    };
    const accept = async (scan: Doc<"finishedGoodsJobScans">) => {
      if (
        scan.warehouseId !== args.warehouseId ||
        // Live views never show archived rows; the archived view shows only them.
        (scan.voided === true) !== archivedView ||
        (filter !== "ALL" && scan.mapped !== (filter === "MAPPED"))
      )
        return false;
      if (args.locationId !== undefined) {
        if (!location || !scan.mapped) return false;
        if (scan.locationId) {
          if (scan.locationId !== location.locationId) return false;
        } else if (
          !location.zoneId ||
          scan.zoneId !== location.zoneId ||
          (scan.supportPositionId
            ? scan.supportPositionId !== legacyPosition?._id ||
              legacyPosition.zoneId !== location.zoneId ||
              legacyPosition.warehouseId !== args.warehouseId
            : legacyZone?.locationId !== location.locationId)
        ) {
          return false;
        }
      }
      if (floorInvalid) return false;
      if (
        storageFormatFacet !== undefined &&
        scan.storageFormat !== storageFormatFacet
      )
        return false;
      if (
        exact &&
        !jobScanExactCodeMatches(
          scan,
          needle,
          locationCodeNeedle,
          registeredLocation?._id,
        )
      )
        return false;
      let resolvedParents: Awaited<ReturnType<typeof parents>> | undefined;
      const getParents = async () => (resolvedParents ??= await parents(scan));
      if (buildingNeedle || floorFacet !== undefined) {
        const { building, floor } = await getParents();
        if (
          buildingNeedle &&
          !(
            building &&
            (exactBuilding
              ? building._id === exactBuilding._id
              : [buildingNeedle, buildingOperand].includes(
                  normalizeJobScanSearch(building.code),
                ) ||
                removeBuildingLabel(
                  normalizeJobScanSearch(building.name),
                ).includes(buildingOperand))
          )
        )
          return false;
        if (floorFacet !== undefined && floor?.floorNumber !== floorFacet)
          return false;
      }
      if (!needle || exact) return true;
      if (exactCodeField)
        return normalizeJobScanSearch(scan[exactCodeField]) === needle;
      if (exactFactoryOrder)
        return normalizeJobScanSearch(scan.factoryOrder) === needle;
      if (searchField === "location") {
        const code = scan.locationCode || scan.locationText;
        if (registeredLocation) {
          // The registry resolved the input alias. Match the stored code and
          // respect the assigned identity when the row has one.
          return (
            (!scan.locationId || scan.locationId === registeredLocation._id) &&
            normalizeJobScanLocationScan(code ?? "") === locationCodeNeedle
          );
        }
        if (exactLocationAddress)
          return [code, scan.locationName].some(
            (value) => value && normalizeJobScanSearch(value) === needle,
          );
        return (
          jobScanNameMatches(code, needle) ||
          jobScanNameMatches(scan.locationName, needle)
        );
      }
      if (searchField) return jobScanNameMatches(scan[searchField], needle);
      if (jobScanTextMatches(scan, needle)) return true;
      const { building } = await getParents();
      return Boolean(building && jobScanNameMatches(building.name, needle));
    };
    const hydrate = (records: Doc<"finishedGoodsJobScans">[]) =>
      Promise.all(records.map(view));
    if (args.saveRequestId !== undefined || args.receiptId !== undefined)
      return receiptPage(args.saveRequestId ?? "");
    // Needles of 3+ code points: trigram postings propose candidates in
    // newest-first order; each is re-read and matched by `accept`, exactly as
    // the scan below would. Unready warehouses and short needles keep it.
    // An alias like maß can map to MASS. Barcode/order matching still uses
    // the scan itself, so a single index needle cannot propose both sets.
    const singleSearchNeedle =
      !exact || !registeredSearchNeedle || registeredSearchNeedle === needle;
    const index =
      singleSearchNeedle && needle && indexableNeedle(needle)
        ? await jobScanSearchIndex(ctx.tenantDb, args.warehouseId)
        : null;
    if (index)
      return searchJobScans(ctx, {
        warehouseId: args.warehouseId,
        readiness: index,
        filter,
        needle,
        exactCode: exact || exactCodeField !== undefined,
        ...(exactCodeField ? { exactCodeField } : {}),
        ...(criteriaScope !== undefined ? { scopeExtra: criteriaScope } : {}),
        pageSize,
        cursor: args.cursor,
        scanCursor: args.scanCursor,
        progressive: args.progressive === true,
        accept,
        hydrate,
      });
    // Otherwise text search or facet filtering inspects history in bounded
    // chunks with a stable cursor instead of re-reading all of it.
    const boundedScope: unknown[] = [
      "finishedGoodsJobScans",
      args.warehouseId,
      args.filter,
      needle,
    ];
    if (criteriaScope !== undefined) boundedScope.push(criteriaScope);
    return boundedRecordPage(ctx, {
      scope: boundedScope,
      pageSize,
      cursor: args.cursor,
      scanCursor: args.scanCursor,
      filtering:
        Boolean(needle) ||
        hasFacets ||
        archivedView ||
        args.locationId !== undefined,
      acceptNativeCursor:
        args.locationId === undefined && searchField === undefined,
      progressive: args.progressive === true,
      read: (range, limit) =>
        reader.page({
          limit,
          order: "desc",
          ...(range.raw ? { cursor: range.raw } : {}),
          ...(range.end ? { endCursor: range.end } : {}),
        }),
      get: async (id) => {
        const scan = await ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(
          TABLE,
          id,
        );
        return scan ?? null;
      },
      accept,
      hydrate,
    });
    async function receiptPage(requestId: string) {
      const receipt =
        requestId.trim() && requestId.length <= 200
          ? await ctx.tenantDb
              .byIndex<Doc<"finishedGoodsJobScanReceipts">>(
                RECEIPTS,
                "by_orgId_warehouseId_requestId",
                [
                  { field: "warehouseId", value: args.warehouseId },
                  { field: "requestId", value: requestId },
                ],
              )
              .take(2)
              .then((rows) => (rows.length === 1 ? rows[0]! : null))
          : null;
      // A receipt is the saving operator's confirmation, never another's.
      const own =
        receipt && receipt.actorUserId === ctx.tenant.actor._id
          ? receipt
          : null;
      const rows = own
        ? await Promise.all(
            own.scanIds.map((id) =>
              ctx.tenantDb.get<Doc<"finishedGoodsJobScans">>(TABLE, id),
            ),
          )
        : [];
      const live = rows.filter(
        (scan): scan is Doc<"finishedGoodsJobScans"> =>
          scan !== null &&
          scan.warehouseId === args.warehouseId &&
          !scan.voided,
      );
      return {
        status: "ready" as const,
        scanned: rows.length,
        items: await hydrate(live),
        isDone: true,
        continueCursor: "",
        receipt: own
          ? {
              found: true as const,
              total: own.scanIds.length,
              archived: rows.filter((scan) => scan?.voided).length,
              removed: rows.filter((scan) => scan === null).length,
            }
          : { found: false as const },
      };
    }
    async function memberName(userId: string) {
      const key = `users:${userId}`;
      if (!cached.has(key)) cached.set(key, ctx.members.displayName(userId));
      return cached.get(key) as Promise<string | null>;
    }
    async function view(scan: Doc<"finishedGoodsJobScans">) {
      const [{ building, floor }, linkedCustomer] = await Promise.all([
        parents(scan),
        allowCustomerRead && scan.customerId
          ? parent<Doc<"customers">>("customers", scan.customerId)
          : Promise.resolve(null),
      ]);
      return {
        id: scan._id,
        factoryOrder: scan.factoryOrder,
        productBarcodeText: scan.productBarcodeText,
        partName: scan.partName,
        customer: scan.customer,
        ...(allowCustomerRead && scan.customerId !== undefined
          ? { customerId: scan.customerId }
          : {}),
        ...(allowCustomerRead && scan.customerLinkSource !== undefined
          ? { customerLinkSource: scan.customerLinkSource }
          : {}),
        ...(allowCustomerRead && linkedCustomer?.name !== undefined
          ? { customerName: linkedCustomer.name }
          : {}),
        ...(allowCustomerRead && linkedCustomer?.code !== undefined
          ? { customerCode: linkedCustomer.code }
          : {}),
        deliveryDate: scan.deliveryDate,
        manufacturingDate: scan.manufacturingDate,
        quantity: scan.quantity,
        factoryQuantity: scan.factoryQuantity,
        customerQuantity: scan.customerQuantity,
        source: scan.source,
        imageUrl: scan.imageUrl,
        locationText: scan.locationText,
        mapped: scan.mapped,
        storageFormat: scan.storageFormat,
        buildingName: building?.name,
        floorNumber: floor?.floorNumber,
        locationCode: scan.locationCode,
        locationName: scan.locationName,
        createdAt: scan.createdAt,
        updatedAt: scan.updatedAt,
        version: scan.version ?? 1,
        ...(scan.linkedProductId ? { link: await linkView(ctx, scan) } : {}),
        ...(scan.voided && archivedView
          ? {
              archivedAt: scan.voidedAt,
              archiveReason: scan.voidReason,
              // Display name of a member of this organization only.
              archivedByName: scan.voidedByUserId
                ? ((await memberName(scan.voidedByUserId)) ?? undefined)
                : undefined,
            }
          : {}),
      };
    }
  },
});

export { normalizeJobScanSearch, jobScanTextMatches, jobScanExactCodeMatches };
