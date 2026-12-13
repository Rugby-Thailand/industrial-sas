import enAccess from "../../messages/en/access.json";
import enAiUsage from "../../messages/en/aiUsage.json";
import enCommon from "../../messages/en/common.json";
import enCustomerLine from "../../messages/en/customerLine.json";
import enCustomers from "../../messages/en/customers.json";
import enDashboard from "../../messages/en/dashboard.json";
import enFinishedGoods from "../../messages/en/finishedGoods.json";
import enHr from "../../messages/en/hr.json";
import enInventoryDashboard from "../../messages/en/inventoryDashboard.json";
import enJobScan from "../../messages/en/jobScan.json";
import enPurchasing from "../../messages/en/purchasing.json";
import enStaffLine from "../../messages/en/staffLine.json";
import enStorageLayouts from "../../messages/en/storageLayouts.json";
import thAccess from "../../messages/th/access.json";
import thAiUsage from "../../messages/th/aiUsage.json";
import thCommon from "../../messages/th/common.json";
import thCustomerLine from "../../messages/th/customerLine.json";
import thCustomers from "../../messages/th/customers.json";
import thDashboard from "../../messages/th/dashboard.json";
import thFinishedGoods from "../../messages/th/finishedGoods.json";
import thHr from "../../messages/th/hr.json";
import thInventoryDashboard from "../../messages/th/inventoryDashboard.json";
import thJobScan from "../../messages/th/jobScan.json";
import thPurchasing from "../../messages/th/purchasing.json";
import thStaffLine from "../../messages/th/staffLine.json";
import thStorageLayouts from "../../messages/th/storageLayouts.json";

import { DEFAULT_LOCALE, type AppLocale } from "./routing";

const th = {
  ...thCommon,
  ...thDashboard,
  ...thStorageLayouts,
  ...thCustomers,
  ...thCustomerLine,
  ...thFinishedGoods,
  ...thInventoryDashboard,
  ...thJobScan,
  ...thHr,
  ...thAiUsage,
  ...thAccess,
  ...thPurchasing,
  ...thStaffLine,
};

const en = {
  ...enCommon,
  ...enDashboard,
  ...enStorageLayouts,
  ...enCustomers,
  ...enCustomerLine,
  ...enFinishedGoods,
  ...enInventoryDashboard,
  ...enJobScan,
  ...enHr,
  ...enAiUsage,
  ...enAccess,
  ...enPurchasing,
  ...enStaffLine,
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
