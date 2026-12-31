"use client";

import { useTranslations } from "next-intl";
import { useStockTexts } from "@/features/storageKit";
import type { KeptScan } from "@/lib/browser/scanOutbox";
import {
  nameOf,
  NO_ANSWER,
  NO_SPOT,
  NOT_FOUND,
  NUMBER_LOST,
  refusals,
  SOME_STAYED,
} from "./memory";
import { palletCode, readCode } from "./readCode";

const OWN = [NO_ANSWER, NO_SPOT, NOT_FOUND, NUMBER_LOST, SOME_STAYED] as const;
const isOwn = (code: string): code is (typeof OWN)[number] =>
  (OWN as readonly string[]).includes(code);
/** A refusal of rights has other codes than one of the stock. */
const WAREHOUSE = /WAREHOUSE_|OUT_OF_WAREHOUSE/;
const RIGHTS =
  /^(NO_PERMISSION|ENTITLEMENT_DISABLED|AUTHORIZATION_DENIED|(MEMBERSHIP|USER|ORGANIZATION|ACTIVE_ORGANIZATION|IDENTITY)_.*)$/;

const parts = (codes: string) => codes.split(", ");

/** A label holds an ID. This tab may have seen the number that belongs to it. */
export function nameOfLabel(text: string) {
  const read = readCode(text);
  return "id" in read ? nameOf(read.id) : undefined;
}

/** What a kept scan is about, and why it did not go. */
export function useKeptTexts() {
  const t = useTranslations("PalletsFloor.kept");
  const { errorText } = useStockTexts();
  /** What was read, by its number if it is a label. */
  const plain = (text: string | undefined) => {
    if (!text) return undefined;
    return "id" in readCode(text) ? nameOfLabel(text) : text;
  };
  /** The numbers of some pallets, short enough for one line. */
  const listOf = (codes: readonly string[]) => {
    const [pallet, ...more] = codes;
    return pallet === undefined
      ? t("aPallet")
      : more.length > 1
        ? t("andMore", { pallet, count: more.length })
        : codes.join(", ");
  };
  const palletOf = ({ pallet }: KeptScan) => {
    const text = plain(pallet);
    return listOf(
      text === undefined ? [] : [palletCode(text) ?? text].flatMap(parts),
    );
  };
  return {
    listOf,
    palletOf,
    spotOf: ({ spot }: KeptScan) => plain(spot) ?? t("aSpot"),
    /** Undefined while it has not been asked again after a reload. */
    whyNot(scan: KeptScan) {
      const refusal = scan.stopped ? refusals.get(scan.requestId) : undefined;
      if (!refusal) return undefined;
      const { code, values = {} } = refusal;
      if (isOwn(code))
        return t(`errors.${code}`, {
          count: Number(values.count ?? 0),
          code: palletOf(scan),
        });
      if (WAREHOUSE.test(code)) return t("errors.WAREHOUSE");
      if (RIGHTS.test(code)) return t("errors.RIGHTS");
      return errorText(code, values);
    },
  };
}
