import { EffectiveGrantsProvider } from "@/components/providers/EffectiveGrantsContext";
import { QuotationScreen } from "@/features/sales/QuotationScreen";
import {
  STEP_PERMISSION,
  type Step,
} from "../../convex/model/sales/quotations";
import { renderWithIntl } from "./intl-render";
import { QUOTATION_ID } from "./quotation";

export const GET = "sales/reads:get";
export const LINE = "sales/lineSending:get";
export const LINK = "sales/links:get";

/** What the reads of one quotation answer, besides the quotation. */
export const screenAnswers = (): Record<string, unknown> => ({
  "sales/reads:people": [
    { step: "CONTACT", names: ["Nok Dee"], more: false },
    { step: "COST", names: ["Beam Dee"], more: false },
    { step: "PRICE", names: ["Ann Dee"], more: false },
    { step: "APPROVE", names: ["Boss Dee"], more: false },
  ],
  "sales/settings:get": { lowPriceBps: 1200, mineBps: 1200, version: 0 },
  "sales/reads:history": { events: [] },
  "sales/reads:logo": null,
  "sales/reads:earlier": [],
  [LINE]: { groups: [], problem: "LINE_NO_GROUP", hasLink: true, messages: [] },
  [LINK]: null,
});

export const oneQuotation = (...steps: Step[]) => (
  <EffectiveGrantsProvider
    value={{
      ready: true,
      grantedCodes: steps.map((step) => STEP_PERMISSION[step]),
    }}
  >
    <QuotationScreen quotationId={QUOTATION_ID} />
  </EffectiveGrantsProvider>
);
export const showQuotation = (...steps: Step[]) =>
  renderWithIntl(oneQuotation(...steps), {
    locale: "en",
    preserveProviders: true,
  });

export const savedAs = (status: string, revision = 4) => ({
  ok: true,
  requestId: "r",
  value: { ok: true, quotationId: QUOTATION_ID, revision, status },
});
export const refusedWith = (code: string, over: object = {}) => ({
  ok: true,
  requestId: "r",
  value: { ok: false, code, ...over },
});
