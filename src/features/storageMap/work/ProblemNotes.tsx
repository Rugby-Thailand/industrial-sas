"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import type { Problem } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import type { Rights } from "../parts/useRights";

/** Open problems about the spot or the pallet of this page. */
export function ProblemNotes({
  problems,
  rights,
}: {
  readonly problems: readonly Pick<Problem, "id" | "reason" | "text" | "by">[];
  readonly rights: Rights;
}) {
  const t = useTranslations("StockWork.problem");
  const { open } = useDesk();
  const { reasonText } = useStockTexts();
  return problems.map(({ id, reason, text, by }) => (
    <Notice
      key={id}
      tone="danger"
      title={reasonText(reason)}
      body={
        text
          ? t("saidBy", { text, person: by.name })
          : t("by", { person: by.name })
      }
      action={
        rights.approve ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => open({ at: "settle", id })}
          >
            {t("settle")}
          </Button>
        ) : null
      }
    />
  ));
}
