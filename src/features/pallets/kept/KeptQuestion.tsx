"use client";

import { useTranslations } from "next-intl";
import type { KeptScan } from "@/lib/browser/scanOutbox";
import { PackQuestion } from "../PackQuestion";
import { NUMBER_LOST } from "./memory";
import { useKeptTexts } from "./useKeptTexts";

/** A scan that went out later was refused: again, or not at all. */
export function KeptQuestion({
  scan,
  busy,
  onAgain,
  onDrop,
  onBack,
}: {
  readonly scan: KeptScan;
  readonly busy: boolean;
  readonly onAgain: () => void;
  readonly onDrop: () => void;
  readonly onBack: () => void;
}) {
  const t = useTranslations("PalletsFloor.kept");
  const { palletOf, whyNot } = useKeptTexts();
  return (
    <PackQuestion
      busy={busy}
      onBack={onBack}
      title={t("notOn", { pallet: palletOf(scan) })}
      text={whyNot(scan) ?? ""}
      answers={[
        ...(scan.stopped === NUMBER_LOST
          ? []
          : [{ label: t("again"), onChoose: onAgain }]),
        { label: t("throwAway"), onChoose: onDrop },
      ]}
    />
  );
}
