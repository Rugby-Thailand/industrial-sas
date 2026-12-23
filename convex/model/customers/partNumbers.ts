/**
 * The customer's own number for a product. Compared without case, spaces or
 * width, so "abc-001 " on a ticket is "ABC-001" on the product. Punctuation
 * counts: customers use it to tell parts apart. Pure.
 */
import { fail, ok, type Result } from "../result";

export const PART_LIMITS = {
  number: 80,
  name: 200,
  packQuantity: 1_000_000,
} as const;

export const customerPartKey = (value: string) =>
  value.normalize("NFKC").replace(/\s+/gu, "").toUpperCase();

export interface CustomerPart {
  readonly customerPartNo?: string | undefined;
  readonly customerPartKey?: string | undefined;
  readonly customerPartName?: string | undefined;
  readonly standardPackQty?: number | undefined;
}

type FieldError = { code: "FIELD_INVALID"; field: string };
const invalid = (field: string) =>
  fail<FieldError>({ code: "FIELD_INVALID", field });

/** Trimmed and bounded. Empty text means the field is cleared. */
export function validateCustomerPart(input: {
  readonly customerPartNo?: string | undefined;
  readonly customerPartName?: string | undefined;
  readonly standardPackQty?: number | null | undefined;
}): Result<CustomerPart, FieldError> {
  const number = input.customerPartNo?.trim() || undefined;
  if (number && number.length > PART_LIMITS.number)
    return invalid("customerPartNo");
  const name = input.customerPartName?.trim() || undefined;
  if (name && name.length > PART_LIMITS.name)
    return invalid("customerPartName");
  const quantity = input.standardPackQty ?? undefined;
  if (
    quantity !== undefined &&
    (!Number.isFinite(quantity) ||
      quantity <= 0 ||
      quantity > PART_LIMITS.packQuantity)
  )
    return invalid("standardPackQty");
  return ok({
    customerPartNo: number,
    customerPartKey: number && customerPartKey(number),
    customerPartName: name,
    standardPackQty: quantity,
  });
}

/** Whether a packed quantity differs from what the customer asks for per box. */
export const packQuantityDiffers = (
  standardPackQty: number | undefined,
  packed: number | undefined,
) =>
  standardPackQty !== undefined &&
  packed !== undefined &&
  packed > 0 &&
  packed !== standardPackQty;
