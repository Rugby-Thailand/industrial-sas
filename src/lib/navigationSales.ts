import { SALES_PERMISSION_CODES } from "../../convex/model/authorization/navigationPermissions";
import type { StaticDestination } from "./navigation";

export const SALES_ROUTES = Object.freeze({
  sales: "/sales",
  quotations: "/sales/quotations",
  quotationNew: "/sales/quotations/new",
});

export const quotationPath = (quotationId: string): string =>
  `${SALES_ROUTES.quotations}/${encodeURIComponent(quotationId)}`;

/**
 * Pages for whoever has one of the quotation steps. No role holds a step by
 * itself, an administrator's neither, so nobody sees them until a role with
 * one is given.
 */
export const SALES_DESTINATIONS: readonly StaticDestination[] = [
  {
    key: "sales.quotations",
    kind: "PAGE",
    module: "sales",
    href: SALES_ROUTES.quotations,
    labelKey: "quotations",
    aliases: [
      "quotation",
      "quotations",
      "quote",
      "price request",
      "ใบเสนอราคา",
      "เสนอราคา",
      "ขอราคา",
    ],
    permissionCodes: SALES_PERMISSION_CODES,
    permissionMode: "ANY",
    menu: true,
  },
];
