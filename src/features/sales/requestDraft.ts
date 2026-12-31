import type { QuotationRequest } from "./salesApi";

export type CameBy = NonNullable<QuotationRequest["cameBy"]>;
export const CAME_BY: readonly CameBy[] = [
  "LINE",
  "EMAIL",
  "PHONE",
  "PAPER",
  "OTHER",
];

/** What the customer wants, as Customer contact writes it down. */
export interface RequestDraft {
  readonly what: string;
  readonly quantities: string;
  readonly hopedSatang: number | null;
  readonly neededOn: string;
  readonly conditions: string;
  readonly cameBy: CameBy | "";
}
export const EMPTY_REQUEST: RequestDraft = {
  what: "",
  quantities: "",
  hopedSatang: null,
  neededOn: "",
  conditions: "",
  cameBy: "",
};
export const requestDraftOf = (request: QuotationRequest): RequestDraft => ({
  what: request.what,
  quantities: request.quantities ?? "",
  hopedSatang: request.hopedSatang ?? null,
  neededOn: request.neededOn ?? "",
  conditions: request.conditions ?? "",
  cameBy: request.cameBy ?? "",
});
/** A field left empty is not in the request at all. */
export const requestArgs = (draft: RequestDraft) => ({
  what: draft.what,
  ...(draft.quantities.trim() ? { quantities: draft.quantities } : {}),
  ...(draft.hopedSatang === null ? {} : { hopedSatang: draft.hopedSatang }),
  ...(draft.neededOn ? { neededOn: draft.neededOn } : {}),
  ...(draft.conditions.trim() ? { conditions: draft.conditions } : {}),
  ...(draft.cameBy ? { cameBy: draft.cameBy } : {}),
});
