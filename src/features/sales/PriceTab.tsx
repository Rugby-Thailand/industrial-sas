"use client";

import { Check, Plus, UserRoundCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import { useFocusBack } from "@/hooks/useFocusBack";
import { cn } from "@/lib/utils";
import { QUOTATION_LIMITS as LIMITS } from "../../../convex/model/sales/quotations";
import { CostNote, noteToRead } from "./CostNote";
import { Decide } from "./Decide";
import { AskBox, DeskBar, StepButton } from "./DeskBar";
import { bahtText, bpsText, satangText } from "./numbers";
import { BarFigure, Chip, Lead, LOW, LOW_FIELD, Named } from "./parts";
import {
  costLineTaken,
  newPriceLine,
  priceNeeds,
  priceSums,
  underByEarly,
  underByOther,
  type PriceDraft,
} from "./priceDraft";
import type { PriceLine } from "./priceLine";
import { PriceLineEditor } from "./PriceLineEditor";
import { PriceRead } from "./PriceRead";
import { PriceTerms } from "./PriceTerms";
import { PriceSplit, WholeDiscount } from "./PriceTotal";
import { firstName } from "./salesAccess";
import type { Desk } from "./useQuotationDesk";
import type { Sending } from "./useSending";

/** What the paper calls the usual extras; the customer reads both languages. */
const PRESETS = [
  { key: "delivery", text: "ค่าขนส่ง / Delivery", unit: "เที่ยว" },
  { key: "sample", text: "ค่าตัวอย่าง / Sample", unit: "ชิ้น" },
  { key: "artwork", text: "ค่าออกแบบ / Artwork", unit: "งาน" },
  { key: "anything", text: "", unit: "งาน" },
] as const;

export function PriceTab({
  desk,
  sending,
}: {
  readonly desk: Desk;
  /** Missing for an older version, which nobody sends. */
  readonly sending?: Sending;
}) {
  const t = useTranslations("Sales.price");
  const id = useId();
  const { quotation, rights, may, price, command, typing, who, limitBps } =
    desk;
  const draft = price.value;
  const [open, setOpen] = useState<number | null>(0);
  const { priceQuestion: asks, setPriceQuestion: setAsks } = desk;
  const asker = useFocusBack();
  // The price the server did not let pass, by a yes that no longer counts or
  // a limit that changed: from then on it says more than this page knows.
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const [refused, setRefused] = useState<{
    readonly draft: PriceDraft;
    readonly failure: typeof command.failure;
  }>();
  if (
    command.failure?.code === "LOW_PRICE_NEEDS_YES" &&
    refused?.failure !== command.failure
  )
    setRefused({ draft, failure: command.failure });
  if (may("answerLowPrice") && quotation.profit)
    return <Decide desk={desk} profit={quotation.profit} />;
  if (!may("savePrice"))
    return <PriceRead desk={desk} {...(sending ? { sending } : {})} />;

  const sums = priceSums(draft, limitBps);
  const cost = who("COST");
  const contact = who("CONTACT");
  const mayAsk = may("askCostMaker") && !rights.has("COST") && asks === null;
  // One way to ask: beside the note when there is one, else on the line.
  const asksByNote = noteToRead(quotation) !== null;
  const put = (index: number, line: PriceLine) =>
    price.set((now) => ({
      ...now,
      lines: now.lines.map((other, place) => (place === index ? line : other)),
    }));
  const show = (index: number | null) => {
    typing.forget();
    setOpen(index);
  };
  const profit = sums?.profit;
  const { under, replaced, loses } = priceNeeds(
    draft,
    sums,
    costLineTaken(quotation, draft, rights),
  );
  const needsYes = under || replaced;
  const reasons = [
    ...(replaced ? [t("replaced")] : []),
    ...(under && underByEarly(draft, limitBps) ? [t("withEarly")] : []),
    ...(under && underByOther(draft, limitBps) ? [t("withOther")] : []),
  ];
  const approver = who("APPROVE");
  // The only one who may say yes says it by saving.
  const allows = rights.has("APPROVE") && approver.one;
  // An earlier yes counts while the numbers stay: the server knows if they did.
  const { lowPrice } = quotation;
  const allowedBy = lowPrice?.answer?.yes ? lowPrice.answer.by : undefined;
  const asksYes =
    refused?.draft === draft ||
    (needsYes && (refused !== undefined || (!allows && !allowedBy)));
  // Nobody says yes to their own price, so it goes to another one.
  const whom = rights.has("APPROVE") ? t("otherApprover") : approver.any;
  const known = profit !== undefined && profit.costSatang > 0;
  const figure = sums ? (
    <BarFigure
      value={satangText(sums.money.totalSatang)}
      label={
        under
          ? allows
            ? t("underYours", { percent: bpsText(limitBps) })
            : t("underNeedsYes", {
                percent: bpsText(limitBps),
                name: whom,
              })
          : replaced
            ? allows
              ? t("yours")
              : t("needsYes", { name: whom })
            : loses
              ? t("withTaxLoses", { baht: bahtText(-profit!.profitSatang) })
              : known
                ? t("withTaxProfit", { baht: bahtText(profit.profitSatang) })
                : t("withTax")
      }
      bad={needsYes || loses}
    />
  ) : undefined;

  return (
    <>
      <div className="grid gap-4">
        <CostNote
          quotation={quotation}
          action={
            mayAsk ? (
              <Button
                ref={asker.ref}
                type="button"
                variant="ghost"
                size="sm"
                className={cn(LOW, "-my-1 ml-auto text-link")}
                onClick={() => setAsks("")}
              >
                {cost.one ? t("ask", { name: cost.name }) : t("askCost")}
              </Button>
            ) : undefined
          }
        />
        {asks === null ? null : (
          <AskBox
            id={`${id}-ask`}
            label={t("askWhat")}
            value={asks}
            onChange={setAsks}
            send={
              cost.one ? t("sendTo", { name: cost.name }) : t("sendQuestion")
            }
            cancel={t("cancel")}
            pending={command.doing("askCostMaker")}
            disabled={
              command.busy || typing.problem !== null || desk.conflict !== null
            }
            onCancel={() => {
              setAsks(null);
              asker.back();
            }}
            onSend={() =>
              void (async () => {
                // The price so far is kept while the cost changes.
                const revision = await desk.keepTyped("price");
                if (revision === null) return;
                await desk.run(
                  "askCostMaker",
                  asks,
                  revision,
                  (ids) => desk.writes.askCostMaker({ ...ids, question: asks }),
                  () => setAsks(null),
                );
              })()
            }
          />
        )}
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          {draft.lines.map((line, index) => (
            <PriceLineEditor
              // A saved line keeps its field while others come and go.
              key={line.lineId ?? `new-${index}`}
              desk={desk}
              line={line}
              index={index}
              open={open === index}
              onToggle={() => show(open === index ? null : index)}
              change={(next) => put(index, next)}
              onAsk={
                mayAsk && line.addedBy === "COST" && !asksByNote
                  ? () => setAsks("")
                  : null
              }
              askRef={asker.ref}
              onRemove={
                draft.lines.length > 1
                  ? () => {
                      price.set((now) => ({
                        ...now,
                        lines: now.lines.filter((_, place) => place !== index),
                      }));
                      show(null);
                    }
                  : null
              }
            />
          ))}
        </div>
        {draft.lines.length < LIMITS.lines ? (
          <div className="grid gap-1.5">
            <Lead>{t("addLine")}</Lead>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map(({ key, text, unit }) => (
                <Chip
                  key={key}
                  onClick={() => {
                    price.set((now) => ({
                      ...now,
                      lines: [...now.lines, newPriceLine(text, unit)],
                    }));
                    show(draft.lines.length);
                  }}
                >
                  <Plus aria-hidden="true" />
                  {t(`presets.${key}`)}
                </Chip>
              ))}
            </div>
          </div>
        ) : null}
        <WholeDiscount desk={desk} id={`${id}-whole`} />
        {needsYes && !asksYes ? (
          <Notice
            tone="warning"
            title={
              under
                ? t("lowTitle", { percent: bpsText(limitBps) })
                : t("replacedTitle")
            }
            body={[
              ...(under ? reasons : []),
              allowedBy
                ? t("lowAgain", { name: firstName(allowedBy) })
                : t("lowYours"),
            ].join(" ")}
            testId="sales-low-price"
          />
        ) : null}
        <PriceSplit sums={sums} />
        <PriceTerms desk={desk} idBase={id} />
      </div>
      <DeskBar
        desk={desk}
        figure={figure}
        above={
          asksYes ? (
            <Named
              id={`${id}-reason`}
              label={t(replaced && !under ? "whyReplaced" : "why", {
                name: whom,
              })}
            >
              {reasons.length > 0 ? (
                <p className="mb-1 text-xs text-warning">{reasons.join(" ")}</p>
              ) : null}
              <Textarea
                ref={reasonField}
                id={`${id}-reason`}
                rows={1}
                maxLength={LIMITS.text}
                className={LOW_FIELD}
                aria-invalid={command.failure?.field === "reason" || undefined}
                value={desk.reason}
                onChange={(event) => desk.setReason(event.target.value)}
              />
            </Named>
          ) : null
        }
      >
        {asksYes ? (
          <StepButton
            desk={desk}
            name="ready"
            main
            onClick={() => {
              if (desk.reason.trim() === "") reasonField.current?.focus();
              void desk.savePrice(true, true);
            }}
          >
            <UserRoundCheck aria-hidden="true" />
            {t("askYes")}
          </StepButton>
        ) : (
          <StepButton
            desk={desk}
            name="ready"
            main
            onClick={() => void desk.savePrice(true)}
          >
            <Check aria-hidden="true" />
            {rights.has("CONTACT") || !contact.one
              ? t("ready")
              : t("giveTo", { name: contact.name })}
          </StepButton>
        )}
      </DeskBar>
    </>
  );
}
