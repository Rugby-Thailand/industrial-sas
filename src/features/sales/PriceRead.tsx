"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { cn } from "@/lib/utils";
import { CostNote } from "./CostNote";
import { DeskBar, StepButton } from "./DeskBar";
import { satangText } from "./numbers";
import { BarFigure, LOW } from "./parts";
import { priceSums } from "./priceDraft";
import { useTermsText } from "./PriceTerms";
import { PriceSplit } from "./PriceTotal";
import { SendButton, useSendNote } from "./SendButton";
import { useLineFacts } from "./useLineFacts";
import type { Desk } from "./useQuotationDesk";
import type { Sending } from "./useSending";

/** The price to look at: before its time, handed over, or of a version. */
export function PriceRead({
  desk,
  sending,
}: {
  readonly desk: Desk;
  readonly sending?: Sending;
}) {
  const t = useTranslations("Sales.price");
  const { quotation, may, command, who, limitBps } = desk;
  const facts = useLineFacts(limitBps, desk.price.value.terms.earlyBps);
  const note = useSendNote(desk, sending);
  const termsText = useTermsText();
  const draft = desk.price.value;
  const priced = draft.lines.some(({ quantities }) =>
    quantities.some(({ eachSatang }) => eachSatang !== null),
  );
  const step = (name: "newVersion", label: string) => (
    <StepButton
      desk={desk}
      name={name}
      onClick={() =>
        void desk.run(
          name,
          null,
          quotation.revision,
          (ids) => desk.writes[name](ids),
          desk.follow,
        )
      }
    >
      {label}
    </StepButton>
  );
  const sums = priceSums(draft, limitBps);
  const allowed = quotation.profit?.allowed;
  return (
    <>
      {priced ? (
        <div className="grid gap-4">
          <CostNote quotation={quotation} />
          <ul className="divide-y divide-border rounded-lg border border-border">
            {draft.lines.map((line, index) => {
              const { math, net, profit } = facts(line);
              return (
                <li
                  key={index}
                  className="flex items-start gap-3 px-2.5 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold wrap-anywhere">
                      {line.text.split("\n")[0]}
                    </span>
                    <span className="block text-xs text-muted tabular-nums">
                      {math}
                    </span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums">
                    <span className="block font-semibold">{net}</span>
                    <span className={cn("block text-xs", profit.tone)}>
                      {profit.text}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
          <PriceSplit sums={sums} />
          {allowed ? (
            <p className="text-sm text-warning">
              {t(quotation.profit?.under ? "allowed" : "allowedThis", {
                name: allowed.by,
              })}
            </p>
          ) : null}
          <p className="text-sm text-muted">
            {termsText(draft.terms, desk.format.day)}
          </p>
        </div>
      ) : (
        <EmptyState
          title={t("none")}
          body={
            quotation.waitsFor === "CONTACT" ||
            quotation.waitsFor === "COST" ||
            quotation.waitsFor === "PRICE"
              ? t("with", { name: who(quotation.waitsFor).name })
              : t("noneBody")
          }
          action={
            may("priceWithoutCost") ? (
              <Button
                type="button"
                variant="outline"
                className={LOW}
                disabled={command.busy}
                pending={command.doing("priceWithoutCost")}
                onClick={() =>
                  void desk.run(
                    "priceWithoutCost",
                    null,
                    quotation.revision,
                    (ids) => desk.writes.priceWithoutCost(ids),
                    desk.follow,
                  )
                }
              >
                {t("priceIt")}
              </Button>
            ) : undefined
          }
        />
      )}
      <DeskBar
        desk={desk}
        note={note}
        figure={
          priced && sums ? (
            <BarFigure
              value={satangText(sums.money.totalSatang)}
              label={t("withTax")}
            />
          ) : undefined
        }
      >
        {may("newVersion") ? step("newVersion", t("newVersion")) : null}
        {/* With the paper beside it, this is where one sends it. */}
        {sending && may("send") && quotation.status === "READY" ? (
          <SendButton desk={desk} sending={sending} />
        ) : null}
      </DeskBar>
    </>
  );
}
