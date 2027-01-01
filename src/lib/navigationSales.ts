import {
  ORDER_PERMISSION_CODES,
  SALES_PERMISSION_CODES,
} from "../../convex/model/authorization/navigationPermissions";
import type { StaticDestination } from "./navigation";

export const SALES_ROUTES = Object.freeze({
  sales: "/sales",
  quotations: "/sales/quotations",
  quotationNew: "/sales/quotations/new",
  orders: "/sales/orders",
  orderNew: "/sales/orders/new",
});

export const quotationPath = (quotationId: string): string =>
  `${SALES_ROUTES.quotations}/${encodeURIComponent(quotationId)}`;

export const orderPath = (orderId: string): string =>
  `${SALES_ROUTES.orders}/${encodeURIComponent(orderId)}`;

/**
 * Pages for whoever has one of the steps of a quotation or an order: the
 * Planner has only orders, the Cost maker only quotations. No role holds a step by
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
  {
    key: "sales.orders",
    kind: "PAGE",
    module: "sales",
    href: SALES_ROUTES.orders,
    labelKey: "orders",
    aliases: [
      "order",
      "orders",
      "sales order",
      "purchase order",
      "PO",
      "คำสั่งซื้อ",
      "ใบสั่งซื้อ",
      "ออเดอร์",
    ],
    permissionCodes: ORDER_PERMISSION_CODES,
    permissionMode: "ANY",
    menu: true,
  },
];
