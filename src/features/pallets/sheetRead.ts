/**
 * What was read from the photo of a job sheet, as the values of a new job.
 * A value is taken only when it is certain; the rest stays empty and is asked.
 */
import type { PackJob } from "@/lib/convex/stockApi";
import { normalizeCustomerName as plain } from "../../../convex/model/customers/customers";
import { parseTicketDate } from "../../../convex/model/finishedGoods/ticketDates";
import type { BoardProduct } from "../../../convex/model/stock/board";
import type { JobDraft } from "./jobDraft";

/** The fields of a job ticket that a job needs, as the reading gives them. */
export interface SheetValues {
  readonly factoryOrder?: string;
  readonly productBarcodeText?: string;
  readonly deliveryDate?: string;
  readonly partName?: string;
  readonly customer?: string;
  readonly manufacturingDate?: string;
  readonly quantity?: string;
  /** Pieces on each pallet as it leaves the factory. */
  readonly factoryQuantity?: string;
}

/** What the server knows of it, see `stock/jobs:sheetMatch`. */
export interface SheetMatch {
  readonly customer: PackJob["customer"] | null;
  /** By the customer's own part number. */
  readonly productIds: readonly string[];
}

export interface SheetRead {
  readonly draft: JobDraft;
  readonly customer: PackJob["customer"] | null;
  /** As the sheet names them, for what could not be matched. */
  readonly customerText: string;
  readonly productText: string;
  readonly barcode: string;
  /** An ISO day, or "". */
  readonly madeOn: string;
  /** Pieces per pallet come from the product, the sheet does not say. */
  readonly usualPerPallet: boolean;
}

const amount = (text: string | undefined) => {
  const value = Number(text);
  return Number.isFinite(value) && value > 0 ? value : null;
};

/** The one product that the codes or the name are exactly. Two are none. */
export function productOf(
  values: Pick<SheetValues, "productBarcodeText" | "partName">,
  byPartNumber: readonly string[],
  products: ReadonlyMap<string, BoardProduct>,
) {
  const code = plain(values.productBarcodeText ?? "");
  const name = plain(values.partName ?? "");
  const found = [...products.values()].filter(
    (product) =>
      !product.inactive &&
      (byPartNumber.includes(product.id) ||
        (code !== "" && plain(product.sku) === code) ||
        (name !== "" &&
          (plain(product.name) === name || plain(product.sku) === name))),
  );
  return found.length === 1 ? found[0] : undefined;
}

export function sheetRead(
  values: SheetValues,
  match: SheetMatch,
  products: ReadonlyMap<string, BoardProduct>,
  now: number,
): SheetRead {
  const day = (text: string | undefined) => {
    const parsed = parseTicketDate(text, now);
    return "date" in parsed ? parsed.date : "";
  };
  const product = productOf(values, match.productIds, products);
  const ordered = amount(values.quantity);
  const onSheet = amount(values.factoryQuantity);
  // More on one pallet than the whole job is a misread box.
  const fromSheet =
    onSheet !== null && (ordered === null || onSheet <= ordered)
      ? onSheet
      : null;
  return {
    draft: {
      number: values.factoryOrder?.trim() ?? "",
      customerId: match.customer?.id ?? "",
      productId: product?.id ?? null,
      ordered,
      perPallet: fromSheet ?? product?.perPallet ?? null,
      deliveryOn: day(values.deliveryDate),
    },
    customer: match.customer,
    customerText: values.customer?.trim() ?? "",
    productText:
      values.partName?.trim() || values.productBarcodeText?.trim() || "",
    barcode: values.productBarcodeText?.trim() ?? "",
    madeOn: day(values.manufacturingDate),
    usualPerPallet: fromSheet === null && product?.perPallet !== undefined,
  };
}
