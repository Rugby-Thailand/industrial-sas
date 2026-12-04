import { useTranslations } from "next-intl";

import type {
  barcodeScannerKeys,
  storageLookupKeys,
  viewOnlyKeys,
} from "@/i18n/finishedGoodsClientMessages";
import type { MessageCatalogue } from "@/i18n/messages";

type ScannerKey =
  | Exclude<(typeof barcodeScannerKeys)[number], "barcodeCrop">
  | `barcodeCrop.${keyof MessageCatalogue["JobScan"]["barcodeCrop"]}`;

export function useBarcodeScannerText() {
  const t = useTranslations("JobScan");
  return (key: ScannerKey, values?: Parameters<typeof t>[1]) => t(key, values);
}

export function useStorageLookupText() {
  const t = useTranslations("StorageLayouts");
  return (
    key: (typeof storageLookupKeys)[number],
    values?: Parameters<typeof t>[1],
  ) => t(key, values);
}

export function useViewOnlyText() {
  const t = useTranslations("FinishedGoods.copy");
  return (key: (typeof viewOnlyKeys)[number]) => t(key);
}
