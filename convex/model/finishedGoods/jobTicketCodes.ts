/**
 * The job-ticket rules the scanning screens need on the client: barcode
 * classification and field limits. They live apart from `jobScans.ts`, whose
 * AI schema, prompt and parsers would otherwise ship in the Job scan and
 * catalogue start-up bundles. `jobScans.ts` re-exports them for the backend.
 */
export const MAX_JOB_SCAN_ITEMS = 50;

/** A job ticket barcode is either the JOB NO. (FO… or FOM…) or the product barcode. */
export function classifyTicketBarcode(
  code: string,
): "factoryOrder" | "productBarcodeText" {
  return /^FOM?\d{4,}$/i.test(code.trim())
    ? "factoryOrder"
    : "productBarcodeText";
}

export const JOB_TICKET_CODE_LIMITS = {
  factoryOrder: 100,
  productBarcodeText: 200,
} as const;

export const JOB_TICKET_DETAIL_TEXT_LIMITS = {
  partName: 500,
  customer: 500,
  deliveryDate: 100,
  manufacturingDate: 100,
} as const;

export const JOB_TICKET_TEXT_LIMITS = {
  ...JOB_TICKET_CODE_LIMITS,
  ...JOB_TICKET_DETAIL_TEXT_LIMITS,
};
export const MAX_JOB_TICKET_QUANTITY = 1_000_000_000;
