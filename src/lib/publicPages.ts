import { QUOTATION_PATH } from "../../convex/model/sales/links";
import { DRIVER_PATH } from "../../convex/model/stock/driver";

/**
 * The pages without a login: a driver's, and a customer's quotation. Whoever
 * opens one has a code, so nothing about them is reported anywhere.
 */
export const isPublicPage = (pathname: string) =>
  [DRIVER_PATH, QUOTATION_PATH].some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
