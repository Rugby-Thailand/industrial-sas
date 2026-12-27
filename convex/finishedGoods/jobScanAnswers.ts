/**
 * What reading and searching job tickets with AI may answer, and how often it
 * may be asked. Registers no functions.
 */
import { v } from "convex/values";

const optionalText = v.optional(v.string());
const optionalNumber = v.optional(v.number());
export const batchFormat = v.union(
  v.literal("PALLET"),
  v.literal("BOX"),
  v.literal("OTHER"),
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
export const extractionOutcome = v.union(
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

export const jobTicketPhotoSearchOutcome = v.union(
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

export const jobScanSearchField = v.union(
  v.literal("location"),
  v.literal("factoryOrder"),
  v.literal("productBarcodeText"),
  v.literal("partName"),
  v.literal("customer"),
);

export const jobScanSearchFacets = v.object({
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

export const jobScanSearchInterpretOutcome = v.union(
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

export const jobScanEditFields = v.object({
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

export const jobScanEditProposalOutcome = v.union(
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
