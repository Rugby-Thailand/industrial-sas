"use client";

import { useTranslations } from "next-intl";

import { EmptyState } from "@/components/ui/EmptyState";
import { costEachE4, newCostLine, type CostLine } from "./costDraft";
import { DeskBar, StepButton } from "./DeskBar";
import { e4Text, quantityText } from "./numbers";
import { Lead } from "./parts";
import { QuotationFiles } from "./QuotationFiles";
import { RequestSummary } from "./RequestTab";
import type { Desk } from "./useQuotationDesk";

/** The cost for whoever may see it but has nothing to do with it now. */
export function CostRead({ desk }: { readonly desk: Desk }) {
  const t = useTranslations("Sales.cost");
  const { quotation, may, who } = desk;
  const { lines, costs, costNote } = quotation;
  const costed = new Map(costs?.map((one) => [one.lineId, one]));
  const known = lines.filter(({ lineId }) => costed.has(lineId));
  return (
    <>
      <div className="grid gap-4">
        <RequestSummary quotation={quotation} />
        {known.length === 0 ? (
          <EmptyState
            title={t("none")}
            body={
              quotation.waitsFor === "COST"
                ? t("with", { name: who("COST").name })
                : t("noneBody")
            }
          />
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {known.map((line) => {
              const { eachE4, extras } = costed.get(line.lineId)!;
              const draft: CostLine = {
                ...newCostLine(line.text, line.quantities),
                eachE4,
                extras,
              };
              return (
                <li key={line.lineId} className="grid gap-1.5 py-2.5 text-sm">
                  <p className="font-medium wrap-anywhere whitespace-pre-line">
                    {line.text}
                  </p>
                  <ul className="flex flex-wrap gap-x-6 gap-y-1 tabular-nums">
                    {line.quantities.map((quantity, index) => {
                      const each = costEachE4(draft, index);
                      return (
                        <li key={index}>
                          <span className="text-muted">
                            {quantityText(quantity)} {line.unit}
                          </span>{" "}
                          <span className="font-semibold">
                            {each === null ? "–" : e4Text(each)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {extras.length > 0 ? (
                    <p className="text-xs text-muted">
                      {extras
                        .map(({ name, amountE4, per }) =>
                          t(per === "ONCE" ? "extraOnce" : "extraEach", {
                            name,
                            baht: e4Text(amountE4),
                          }),
                        )
                        .join(", ")}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {costNote ? (
          <div className="grid gap-1 text-sm">
            <Lead>{t("note")}</Lead>
            <p className="wrap-anywhere whitespace-pre-line">{costNote.text}</p>
          </div>
        ) : null}
        <QuotationFiles
          quotation={quotation}
          mayAdd={false}
          label={t("drawing")}
        />
      </div>
      <DeskBar desk={desk}>
        {/* Whoever only makes costs has it beside "The cost is sent". */}
        {may("takeCostBack") && desk.rights.size > 1 ? (
          <StepButton
            desk={desk}
            name="takeCostBack"
            onClick={() =>
              void desk.run(
                "takeCostBack",
                null,
                quotation.revision,
                (ids) => desk.writes.takeCostBack(ids),
                desk.follow,
              )
            }
          >
            {t("change")}
          </StepButton>
        ) : null}
      </DeskBar>
    </>
  );
}
