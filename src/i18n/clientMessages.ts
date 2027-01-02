// Nested next-intl providers replace messages instead of merging them.
import type { MessageCatalogue } from "./messages";

export type MessageNamespace = keyof MessageCatalogue;

export const SHELL_NAMESPACES = [
  "App",
  "AuthorizationRefusal",
  "Error",
  "Locale",
  "Navigation",
  "Panel",
  "Search",
  "Workspace",
] as const satisfies readonly MessageNamespace[];

export const ROUTE_NAMESPACES = {
  "(auth)/sign-in": ["App", "Setup"],
  "(desktop)/master-data": [
    "App",
    "AuthorizationRefusal",
    "Workspace",
    "StorageLayouts",
    "JobScan",
    "Pagination",
    "Panel",
    "Table",
    "WriteError",
  ],
  // Customer list, new and review: detail and LINE child layouts add their own.
  "(desktop)/master-data/customers": [
    "App",
    "AuthorizationRefusal",
    "Workspace",
    "Customers",
    "Pagination",
    "Panel",
    "Table",
  ],
  "(desktop)/master-data/customers/[customerId]": [
    "App",
    "AuthorizationRefusal",
    "Workspace",
    "Customers",
    "CustomerProfile",
    "CustomerProblems",
    "CustomerWork",
    // The Price approver's card of it.
    "CreditLimit",
    "Pagination",
    "Panel",
    "Table",
  ],
  "(desktop)/master-data/customers/signs": [
    "App",
    "AuthorizationRefusal",
    "Workspace",
    "Customers",
    // Its sheets and their refusals are the customer record ones.
    "CustomerProfile",
    "Signs",
    "Panel",
  ],
  "(desktop)/master-data/customers/problems": [
    "App",
    "AuthorizationRefusal",
    "Workspace",
    "Customers",
    // Its sheets and their refusals are the customer record ones.
    "CustomerProfile",
    "CustomerProblems",
    "Panel",
  ],
  "(desktop)/master-data/customers/line": [
    "App",
    "AuthorizationRefusal",
    "Workspace",
    "Customers",
    // A problem is saved from a message.
    "CustomerProfile",
    "CustomerProblems",
    "CustomerLine",
    "Pagination",
    "Panel",
    "Table",
  ],
  "(desktop)/dashboard": [
    "App",
    "Home",
    "Navigation",
    "Panel",
    "Setup",
    "WriteError",
  ],
  "(desktop)/ai-usage": ["App", "AiUsage", "FilterCalendar", "Panel", "Table"],
  "(desktop)/access": [
    "App",
    "Access",
    "AuthorizationRefusal",
    "Pagination",
    "Panel",
    "Table",
  ],
  "(desktop)/purchasing": [
    "App",
    "AuthorizationRefusal",
    "Workspace",
    "Purchasing",
    "Navigation",
    "Pagination",
    "Panel",
    "Table",
  ],
  "(desktop)/sales": [
    "App",
    "AuthorizationRefusal",
    "Workspace",
    "Sales",
    "SalesOrders",
    "CreditLimit",
    "Pagination",
    "Panel",
  ],
  "(desktop)/setup": ["App", "Setup"],
  "(desktop)/storage-map": [
    "App",
    "AuthorizationRefusal",
    // A page that fails says so beside the map.
    "Error",
    "Workspace",
    "StockMap",
    "StockWork",
    "StockPlacing",
    "StockTrade",
    "StockGoods",
    "StockCounting",
    "StockOffice",
    "StockPallets",
    "StockFlows",
    "StockCounts",
    "PalletsFloor",
    "PalletsOffice",
    "Signs",
    "Pagination",
    "Panel",
    "Table",
  ],
  "(desktop)/staff-line": [
    "App",
    "AuthorizationRefusal",
    "StaffLine",
    "Pagination",
    "Panel",
    "Table",
  ],
  "(desktop)/my-line": ["App", "AuthorizationRefusal", "StaffLine", "Panel"],
  "(line)": ["App", "AuthorizationRefusal", "StaffLine", "Panel"],
} as const satisfies Record<string, readonly MessageNamespace[]>;

export type RouteMessageScope = keyof typeof ROUTE_NAMESPACES;

export function pickMessages<K extends MessageNamespace>(
  messages: Readonly<Record<string, unknown>>,
  namespaces: readonly K[],
): Pick<MessageCatalogue, K> {
  const picked: Record<string, unknown> = {};
  for (const namespace of namespaces) {
    const value = messages[namespace];
    if (value === undefined) {
      throw new Error(
        `Message namespace "${namespace}" is not in the catalogue. ` +
          "Update src/i18n/clientMessages.ts or messages/*/*.json.",
      );
    }
    picked[namespace] = value;
  }
  return picked as Pick<MessageCatalogue, K>;
}

/**
 * All words of the customer's page of a quotation, which strangers open: its
 * own, and what a copy button answers. The rest of `App` stays on the server.
 */
export function quotationMessages(messages: Readonly<Record<string, unknown>>) {
  const {
    QuotationPage,
    App: { copied, copySelected, copyFailed },
  } = pickMessages(messages, ["QuotationPage", "App"]);
  return { QuotationPage, App: { copied, copySelected, copyFailed } };
}

/**
 * All words of the driver's page, which strangers open: its own, and the names
 * of the round stickers. The rest of these namespaces stays on the server.
 */
export function driverMessages(messages: Readonly<Record<string, unknown>>) {
  const {
    PalletsFloor: { driver },
    Signs: { colours, spoken },
  } = pickMessages(messages, ["PalletsFloor", "Signs"]);
  return { PalletsFloor: { driver }, Signs: { colours, spoken } };
}
