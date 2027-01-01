"use client";

import { CalendarDays, Check, Plus, UserRoundCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/Disclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { Textarea } from "@/components/ui/textarea";
import { useFocusBack } from "@/hooks/useFocusBack";
import { cn } from "@/lib/utils";
import { WHOLE_BPS } from "../../../convex/model/sales/money";
import {
  QUOTATION_LIMITS as LIMITS,
  replacesCost,
} from "../../../convex/model/sales/quotations";
import { CostNote, noteToRead } from "./CostNote";
import { FieldProblem } from "./CostTab";
import { Decide } from "./Decide";
import { AskBox, DeskBar, StepButton } from "./DeskBar";
import { bahtText, bpsText, readBps, readSatang, satangText } from "./numbers";
import { BarFigure, Chip, Lead, LOW, LOW_FIELD, Named } from "./parts";
import {
  newPriceLine,
  priceSums,
  underByEarly,
  type PriceDraft,
} from "./priceDraft";
import type { PriceLine } from "./priceLine";
import { PriceLineEditor, UnitSwitch, useLineFacts } from "./PriceLineEditor";
import { firstName } from "./salesAccess";
import type { QuotationTerms } from "./salesApi";
import { SendButton, useSendNote } from "./SendButton";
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
  const [refused, setRefused] = useState<PriceDraft>();
  if (command.failure?.code === "LOW_PRICE_NEEDS_YES" && refused !== draft)
    setRefused(draft);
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
  // A line without a price yet is not a low price.
  const complete = draft.lines.every((line) =>
    line.quantities.every(({ eachSatang }) => eachSatang !== null),
  );
  const under = complete && (profit?.under ?? false);
  // The server keeps this from the first save without the line.
  const costLineTaken =
    quotation.profit?.costLineTaken === true ||
    (!rights.has("COST") &&
      quotation.lines.some(
        ({ lineId, addedBy }) =>
          addedBy === "COST" &&
          !draft.lines.some((line) => line.lineId === lineId),
      ));
  const replaced = complete && replacesCost(costLineTaken, draft.lines);
  const needsYes = under || replaced;
  const reasons = [
    ...(replaced ? [t("replaced")] : []),
    ...(under && underByEarly(draft, limitBps) ? [t("withEarly")] : []),
  ];
  const loses = complete && profit !== undefined && profit.profitSatang < 0;
  const approver = who("APPROVE");
  // The only one who may say yes says it by saving.
  const allows = rights.has("APPROVE") && approver.one;
  // An earlier yes counts while the numbers stay: the server knows if they did.
  const { lowPrice } = quotation;
  const allowedBy = lowPrice?.answer?.yes ? lowPrice.answer.by : undefined;
  const asksYes =
    refused === draft ||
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
                let revision = quotation.revision;
                if (price.dirty) {
                  if (!(await desk.savePrice(false))) return;
                  revision = price.revision + 1;
                }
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
        <Split sums={sums} />
        <Terms desk={desk} idBase={id} />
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
            {t("askYes", { name: whom })}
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

function WholeDiscount({
  desk,
  id,
}: {
  readonly desk: Desk;
  readonly id: string;
}) {
  const t = useTranslations("Sales.price");
  const { price, typing, limitBps } = desk;
  const { discount } = price.value;
  const unit = discount?.kind ?? "PERCENT";
  const sums = priceSums(price.value, limitBps);
  const whole = sums?.money.subtotalSatang ?? 0;
  const off = sums?.money.offSatang ?? 0;
  const put = (next: PriceDraft["discount"]) =>
    price.set((now) => ({ ...now, discount: next }));
  return (
    <div>
      <div className="flex min-h-10 items-center gap-2 rounded-lg border border-border px-2.5 py-1 dense:min-h-9">
        <label htmlFor={id} className="min-w-0 flex-1 text-xs">
          {t("wholeDiscount")}
        </label>
        <Input
          className="min-h-7 w-20 rounded-sm border-0 border-b border-dashed border-border-strong bg-transparent px-0.5 py-0 text-right font-semibold tabular-nums dense:min-h-6"
          {...typing.field(
            id,
            unit === "PERCENT"
              ? bpsText(discount?.value ?? 0)
              : satangText(discount?.value ?? 0),
            (text) => {
              if (text.trim() === "") {
                put(undefined);
                return null;
              }
              const value =
                unit === "PERCENT" ? readBps(text) : readSatang(text);
              if (value === null) return "NOT_A_NUMBER";
              if (
                value > 0 &&
                value >= (unit === "PERCENT" ? WHOLE_BPS : whole)
              )
                return "DISCOUNT_TOO_LARGE";
              put({ kind: unit, value });
              return null;
            },
            price.snapshot,
          )}
        />
        <UnitSwitch
          unit={unit}
          onSwap={() => {
            typing.forget();
            put(
              unit === "PERCENT"
                ? { kind: "AMOUNT", value: off }
                : {
                    kind: "PERCENT",
                    value:
                      whole > 0 ? Math.round((off * WHOLE_BPS) / whole) : 0,
                  },
            );
          }}
        />
      </div>
      <FieldProblem desk={desk} idBase={id} />
    </div>
  );
}

/** What of the price is cost, and what stays. */
function Split({ sums }: { readonly sums: ReturnType<typeof priceSums> }) {
  const t = useTranslations("Sales.price");
  if (sums === null) return null;
  const { netSatang } = sums.money;
  const { costSatang, profitSatang, linesWithoutCost } = sums.profit;
  if (netSatang <= 0 || costSatang <= 0) return null;
  const share = Math.min(100, (costSatang / netSatang) * 100);
  return (
    <div className="grid gap-1.5">
      <Lead>{t("split", { baht: bahtText(netSatang) })}</Lead>
      <div
        aria-hidden="true"
        className="flex h-2.5 gap-0.5 overflow-hidden rounded-sm bg-border"
      >
        <span className="bg-data-neutral" style={{ width: `${share}%` }} />
        <span className="flex-1 bg-data-2" />
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
        <span>
          <Dot className="bg-data-neutral" />
          <span className="text-muted">{t("cost")}</span>{" "}
          <span className="font-semibold tabular-nums">
            {bahtText(costSatang)}
          </span>
        </span>
        <span>
          <Dot className="bg-data-2" />
          <span className="text-muted">{t("stays")}</span>{" "}
          <span
            className={cn(
              "font-semibold tabular-nums",
              profitSatang < 0 ? "text-danger" : "text-success",
            )}
          >
            {profitSatang < 0 ? "−" : ""}
            {bahtText(Math.abs(profitSatang))}
          </span>
        </span>
        {linesWithoutCost > 0 ? (
          <span className="text-muted">
            {t("withoutCost", { count: linesWithoutCost })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

const Dot = ({ className }: { readonly className: string }) => (
  <span
    aria-hidden="true"
    className={cn("mr-1 inline-block size-2.5 rounded-xs", className)}
  />
);

/** "Pay in 30 days, 30% deposit, deliver 15 Jan" */
function useTermsText() {
  const t = useTranslations("Sales.terms");
  return (
    { paymentDays, depositBps, deliveryOn }: QuotationTerms,
    day: Desk["format"]["day"],
  ) =>
    [
      paymentDays === 0 ? t("payNow") : t("payIn", { days: paymentDays }),
      ...(depositBps ? [t("depositOf", { percent: bpsText(depositBps) })] : []),
      ...(deliveryOn ? [t("deliver", { day: day(deliveryOn) })] : []),
    ].join(", ");
}

function Terms({
  desk,
  idBase,
}: {
  readonly desk: Desk;
  readonly idBase: string;
}) {
  const t = useTranslations("Sales.terms");
  const text = useTermsText();
  const { price, typing, command, format } = desk;
  const { terms, note } = price.value;
  const missing = command.failure?.field === "terms.validUntil";
  const [open, setOpen] = useState(false);
  const put = (change: {
    [Key in keyof QuotationTerms]?: QuotationTerms[Key] | undefined;
  }) =>
    price.set((now) => ({
      ...now,
      terms: Object.fromEntries(
        Object.entries({ ...now.terms, ...change }).filter(
          ([, value]) => value !== undefined,
        ),
      ) as unknown as QuotationTerms,
    }));
  const id = (name: string) => `${idBase}-terms-${name}`;
  const share = (
    name: "depositBps" | "earlyBps" | "toleranceBps",
    most: number,
  ) =>
    typing.field(
      id(name),
      terms[name] ? bpsText(terms[name]) : "",
      (typed) => {
        if (typed.trim() === "") {
          put({ [name]: undefined });
          return null;
        }
        const value = readBps(typed);
        if (value === null) return "NOT_A_NUMBER";
        if (value > most)
          return { code: "TOO_MUCH", most: `${bpsText(most)}%` };
        put({ [name]: value || undefined });
        return null;
      },
      price.snapshot,
    );
  const days = (name: "paymentDays" | "earlyDays") =>
    typing.field(
      id(name),
      terms[name] === undefined ? "" : String(terms[name]),
      (typed) => {
        if (typed.trim() === "" && name === "earlyDays") {
          put({ earlyDays: undefined });
          return null;
        }
        if (!/^\d+$/u.test(typed.trim())) return "NOT_A_NUMBER";
        const value = Number(typed);
        if (value > LIMITS.paymentDays)
          return { code: "TOO_MUCH", most: String(LIMITS.paymentDays) };
        put({ [name]: value });
        return null;
      },
      price.snapshot,
    );
  const number = cn(LOW_FIELD, "tabular-nums");
  return (
    <Disclosure
      label={text(terms, format.day)}
      icon={CalendarDays}
      open={open || missing}
      onToggle={setOpen}
    >
      <div data-fields="" className="grid gap-3">
        <div className="grid grid-cols-2 gap-2.5">
          <Named id={id("paymentDays")} label={t("payWithin")}>
            <Input className={number} {...days("paymentDays")} />
            <FieldProblem desk={desk} idBase={id("paymentDays")} />
          </Named>
          <Named id={id("depositBps")} label={t("deposit")}>
            <Input className={number} {...share("depositBps", WHOLE_BPS)} />
            <FieldProblem desk={desk} idBase={id("depositBps")} />
          </Named>
          <Named id={id("deliveryOn")} label={t("delivery")}>
            <Input
              id={id("deliveryOn")}
              type="date"
              className={LOW_FIELD}
              value={terms.deliveryOn ?? ""}
              onChange={(event) =>
                put({ deliveryOn: event.target.value || undefined })
              }
            />
          </Named>
          <Named id={id("validUntil")} label={t("validUntil")}>
            <Input
              id={id("validUntil")}
              type="date"
              className={LOW_FIELD}
              aria-invalid={missing || undefined}
              min={format.today}
              value={terms.validUntil ?? ""}
              onChange={(event) =>
                put({ validUntil: event.target.value || undefined })
              }
            />
          </Named>
          <Named id={id("earlyBps")} label={t("early")}>
            <Input className={number} {...share("earlyBps", WHOLE_BPS)} />
            <FieldProblem desk={desk} idBase={id("earlyBps")} />
          </Named>
          <Named id={id("earlyDays")} label={t("earlyDays")}>
            <Input className={number} {...days("earlyDays")} />
            <FieldProblem desk={desk} idBase={id("earlyDays")} />
          </Named>
          <Named id={id("toleranceBps")} label={t("tolerance")}>
            <Input className={number} {...share("toleranceBps", WHOLE_BPS)} />
            <FieldProblem desk={desk} idBase={id("toleranceBps")} />
          </Named>
        </div>
        <Named id={id("note")} label={t("note")}>
          <Textarea
            id={id("note")}
            rows={1}
            maxLength={LIMITS.text}
            className={LOW_FIELD}
            aria-describedby={id("note-hint")}
            value={note}
            onChange={(event) =>
              price.set((now) => ({ ...now, note: event.target.value }))
            }
          />
          <p id={id("note-hint")} className="mt-1 text-xs text-muted">
            {t("noteHint")}
          </p>
        </Named>
      </div>
    </Disclosure>
  );
}

/** The price to look at: before its time, handed over, or of a version. */
function PriceRead({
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
          <Split sums={sums} />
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
