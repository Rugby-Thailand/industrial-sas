/**
 * What was read from the photo of a job sheet, as the values of a new job.
 * A value is taken only when it is certain; the rest stays empty and is asked.
 */
import type { PackJob } from "@/lib/convex/stockApi";
import { customerPartKey } from "../../../convex/model/customers/partNumbers";
import { normalizeCustomerName as plain } from "../../../convex/model/customers/customers";
import { parseTicketDate } from "../../../convex/model/finishedGoods/ticketDates";
import type { BoardProduct } from "../../../convex/model/stock/board";
import { keptMadeDay } from "../../../convex/model/stock/packJobs";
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
  /** Has the name on the sheet, but not its code: asked, not chosen. */
  readonly offer: BoardProduct | undefined;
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

/**
 * The product a sheet means. A code on the sheet alone chooses, by the
 * customer's own part number or the SKU; the name chooses only where there is
 * no code. Two are none. Where the code is none of the app's and one product
 * has the name, that one is offered: a person says whether it is it.
 */
export function productOf(
  values: Pick<SheetValues, "productBarcodeText" | "partName">,
  byPartNumber: readonly string[],
  products: ReadonlyMap<string, BoardProduct>,
): { readonly product?: BoardProduct; readonly offer?: BoardProduct } {
  const code = customerPartKey(values.productBarcodeText ?? "");
  const name = plain(values.partName ?? "");
  const active = [...products.values()].filter((product) => !product.inactive);
  const named = active.filter(
    (product) =>
      name !== "" &&
      (plain(product.name) === name || plain(product.sku) === name),
  );
  const coded = active.filter(
    (product) =>
      byPartNumber.includes(product.id) ||
      (code !== "" && customerPartKey(product.sku) === code),
  );
  const found = code ? coded : [...new Set([...coded, ...named])];
  if (found.length === 1) return { product: found[0]! };
  return code && !found.length && named.length === 1
    ? { offer: named[0]! }
    : {};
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
  const { product, offer } = productOf(values, match.productIds, products);
  const ordered = amount(values.quantity);
  const onSheet = amount(values.factoryQuantity);
  return {
    draft: {
      number: values.factoryOrder?.trim() ?? "",
      customerId: match.customer?.id ?? "",
      productId: product?.id ?? null,
      ordered,
      // Also when it is more than the whole job: the page marks it.
      perPallet: onSheet ?? product?.perPallet ?? null,
      deliveryOn: day(values.deliveryDate),
    },
    customer: match.customer,
    customerText: values.customer?.trim() ?? "",
    productText:
      values.partName?.trim() || values.productBarcodeText?.trim() || "",
    offer,
    barcode: values.productBarcodeText?.trim() ?? "",
    madeOn:
      keptMadeDay(
        day(values.manufacturingDate),
        new Date(now).toISOString().slice(0, 10),
      ) ?? "",
    usualPerPallet: onSheet === null && product?.perPallet !== undefined,
  };
}
