import enAccess from "../../messages/en/access.json";
import enAiUsage from "../../messages/en/aiUsage.json";
import enCommon from "../../messages/en/common.json";
import enCustomerLine from "../../messages/en/customerLine.json";
import enCustomerQuotation from "../../messages/en/customerQuotation.json";
import enCustomers from "../../messages/en/customers.json";
import enDashboard from "../../messages/en/dashboard.json";
import enFinishedGoods from "../../messages/en/finishedGoods.json";
import enHr from "../../messages/en/hr.json";
import enInventoryDashboard from "../../messages/en/inventoryDashboard.json";
import enJobScan from "../../messages/en/jobScan.json";
import enPallets from "../../messages/en/pallets.json";
import enPurchasing from "../../messages/en/purchasing.json";
import enSales from "../../messages/en/sales.json";
import enSalesOrders from "../../messages/en/salesOrders.json";
import enStaffLine from "../../messages/en/staffLine.json";
import enStockCounts from "../../messages/en/stockCounts.json";
import enStockCountingUi from "../../messages/en/stockCountingUi.json";
import enStockFlows from "../../messages/en/stockFlows.json";
import enStockGoodsUi from "../../messages/en/stockGoodsUi.json";
import enStockMapUi from "../../messages/en/stockMapUi.json";
import enStockOfficeUi from "../../messages/en/stockOfficeUi.json";
import enStockPallets from "../../messages/en/stockPallets.json";
import enStockPlacingUi from "../../messages/en/stockPlacingUi.json";
import enStockTradeUi from "../../messages/en/stockTradeUi.json";
import enStockWorkUi from "../../messages/en/stockWorkUi.json";
import enStorageLayouts from "../../messages/en/storageLayouts.json";
import thAccess from "../../messages/th/access.json";
import thAiUsage from "../../messages/th/aiUsage.json";
import thCommon from "../../messages/th/common.json";
import thCustomerLine from "../../messages/th/customerLine.json";
import thCustomerQuotation from "../../messages/th/customerQuotation.json";
import thCustomers from "../../messages/th/customers.json";
import thDashboard from "../../messages/th/dashboard.json";
import thFinishedGoods from "../../messages/th/finishedGoods.json";
import thHr from "../../messages/th/hr.json";
import thInventoryDashboard from "../../messages/th/inventoryDashboard.json";
import thJobScan from "../../messages/th/jobScan.json";
import thPallets from "../../messages/th/pallets.json";
import thPurchasing from "../../messages/th/purchasing.json";
import thSales from "../../messages/th/sales.json";
import thSalesOrders from "../../messages/th/salesOrders.json";
import thStaffLine from "../../messages/th/staffLine.json";
import thStockCounts from "../../messages/th/stockCounts.json";
import thStockCountingUi from "../../messages/th/stockCountingUi.json";
import thStockFlows from "../../messages/th/stockFlows.json";
import thStockGoodsUi from "../../messages/th/stockGoodsUi.json";
import thStockMapUi from "../../messages/th/stockMapUi.json";
import thStockOfficeUi from "../../messages/th/stockOfficeUi.json";
import thStockPallets from "../../messages/th/stockPallets.json";
import thStockPlacingUi from "../../messages/th/stockPlacingUi.json";
import thStockTradeUi from "../../messages/th/stockTradeUi.json";
import thStockWorkUi from "../../messages/th/stockWorkUi.json";
import thStorageLayouts from "../../messages/th/storageLayouts.json";

import { DEFAULT_LOCALE, type AppLocale } from "./routing";

const th = {
  ...thCommon,
  ...thDashboard,
  ...thStorageLayouts,
  ...thCustomers,
  ...thCustomerLine,
  ...thCustomerQuotation,
  ...thFinishedGoods,
  ...thInventoryDashboard,
  ...thJobScan,
  ...thHr,
  ...thAiUsage,
  ...thAccess,
  ...thPallets,
  ...thPurchasing,
  ...thSales,
  ...thSalesOrders,
  ...thStaffLine,
  ...thStockPallets,
  ...thStockFlows,
  ...thStockCounts,
  ...thStockMapUi,
  ...thStockWorkUi,
  ...thStockPlacingUi,
  ...thStockTradeUi,
  ...thStockGoodsUi,
  ...thStockCountingUi,
  ...thStockOfficeUi,
};

const en = {
  ...enCommon,
  ...enDashboard,
  ...enStorageLayouts,
  ...enCustomers,
  ...enCustomerLine,
  ...enCustomerQuotation,
  ...enFinishedGoods,
  ...enInventoryDashboard,
  ...enJobScan,
  ...enHr,
  ...enAiUsage,
  ...enAccess,
  ...enPallets,
  ...enPurchasing,
  ...enSales,
  ...enSalesOrders,
  ...enStaffLine,
  ...enStockPallets,
  ...enStockFlows,
  ...enStockCounts,
  ...enStockMapUi,
  ...enStockWorkUi,
  ...enStockPlacingUi,
  ...enStockTradeUi,
  ...enStockGoodsUi,
  ...enStockCountingUi,
  ...enStockOfficeUi,
};

export type MessageCatalogue = typeof th;

const CATALOGUES: Readonly<Record<AppLocale, MessageCatalogue>> = Object.freeze(
  {
    th,

    en: en satisfies MessageCatalogue,
  },
);

export function messagesFor(locale: string): MessageCatalogue {
  return CATALOGUES[locale as AppLocale] ?? CATALOGUES[DEFAULT_LOCALE];
}

export const ALL_CATALOGUES = CATALOGUES;
