/** The shape of a warehouse ID a link may carry (as the server accepts). */
const WAREHOUSE_LINK_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** An explicit link scope that can never be authorized. */
export const MALFORMED_WAREHOUSE_SCOPE = "";

export const isWarehouseLinkId = (id: string): boolean =>
  WAREHOUSE_LINK_ID.test(id);

/**
 * Reads a route's `?warehouseId`. `undefined` only when the parameter is
 * absent. A present value is an explicit scope the page must authorize:
 * blank, repeated or malformed values become `MALFORMED_WAREHOUSE_SCOPE`,
 * so they are refused rather than read as "no scope".
 */
export function warehouseScopeParam(
  raw: string | readonly string[] | undefined,
): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || !isWarehouseLinkId(raw))
    return MALFORMED_WAREHOUSE_SCOPE;
  return raw;
}

/** Spread into a screen's props: `{}` without a link scope. */
export const warehouseScopeProps = (
  raw: string | readonly string[] | undefined,
): { readonly requestedWarehouseId?: string } => {
  const requestedWarehouseId = warehouseScopeParam(raw);
  return requestedWarehouseId === undefined ? {} : { requestedWarehouseId };
};
