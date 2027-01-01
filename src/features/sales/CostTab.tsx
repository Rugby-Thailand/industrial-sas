"use client";

import { ArrowRight, Plus, Send, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useFocusBack } from "@/hooks/useFocusBack";
import { cn } from "@/lib/utils";
import { QUOTATION_LIMITS as LIMITS } from "../../../convex/model/sales/quotations";
import {
  addQuantity,
  costEachE4,
  newCostLine,
  removeQuantity,
  setCostEach,
  type CostLine,
  type ExtraDraft,
} from "./costDraft";
import { AskBox, DeskBar, StepButton } from "./DeskBar";
import {
  e4Text,
  mostQuantity,
  quantityText,
  readE4,
  readQuantity,
  tooMany,
} from "./numbers";
import { BarFigure, Chip, Lead, LOW, LOW_FIELD, Named } from "./parts";
import { QuotationFiles } from "./QuotationFiles";
import { RequestSummary } from "./RequestTab";
import type { Desk } from "./useQuotationDesk";

const firstLine = (text: string) => text.trim().split("\n")[0] ?? "";
const mostCost = e4Text(LIMITS.costE4);

export function CostTab({ desk }: { readonly desk: Desk }) {
  const t = useTranslations("Sales.cost");
  const id = useId();
  const { quotation, rights, may, cost, command, typing, who } = desk;
  const [at, setAt] = useState({ line: 0, quantity: 0 });
  const { costQuestion: asks, setCostQuestion: setAsks } = desk;
  const asker = useFocusBack();
  const contact = who("CONTACT");
  const { lines } = cost.value;

  if (!may("saveCost")) return <CostRead desk={desk} />;

  const place = Math.min(at.line, lines.length - 1);
  const line = lines[place]!;
  const quantity = Math.min(at.quantity, line.quantities.length - 1);
  const change = (next: CostLine) =>
    cost.set((now) => ({
      ...now,
      lines: now.lines.map((other, index) => (index === place ? next : other)),
    }));
  const each = costEachE4(line, quantity);
  const pricing = quotation.status === "PRICING";
  // Somebody who also sets the price goes on by themselves.
  const next = rights.has("PRICE");
  const wrongLine =
    command.failure?.field === `lines.${place}` ? command.failure.code : null;
  function open(index: number) {
    typing.forget();
    setAt({ line: index, quantity: 0 });
  }

  return (
    <>
      <div className="grid gap-4">
        <RequestSummary quotation={quotation} />
        <div className="flex flex-wrap items-center gap-2">
          {lines.map((one, index) => (
            <Chip
              // The place is the line: nothing here changes the order.
              key={index}
              aria-pressed={index === place}
              className={cn(
                "max-w-56",
                index === place && "border-link bg-selected text-link",
              )}
              onClick={() => open(index)}
            >
              <span className="truncate">
                {firstLine(one.text) || t("item", { number: index + 1 })}
              </span>
            </Chip>
          ))}
          {lines.length < LIMITS.lines ? (
            <Chip
              onClick={() => {
                // The next thing is usually for the same quantities.
                cost.set((now) => ({
                  ...now,
                  lines: [...now.lines, newCostLine("", line.quantities)],
                }));
                open(lines.length);
              }}
            >
              <Plus aria-hidden="true" />
              {t("add")}
            </Chip>
          ) : null}
        </div>
        <div
          key={place}
          data-fields=""
          className="grid items-start gap-x-8 gap-y-4 lg:grid-cols-2"
        >
          <div className="grid gap-3">
            <Named id={`${id}-text`} label={t("text")}>
              <Textarea
                id={`${id}-text`}
                rows={1}
                maxLength={LIMITS.text}
                className={LOW_FIELD}
                aria-invalid={wrongLine === "TEXT_MISSING" || undefined}
                value={line.text}
                onChange={(event) =>
                  change({ ...line, text: event.target.value })
                }
              />
            </Named>
            <div className="grid grid-cols-2 gap-2.5">
              <Named id={`${id}-each`} label={t("each")}>
                <Input
                  className={cn(LOW_FIELD, "font-medium tabular-nums")}
                  {...typing.field(
                    `${id}-each`,
                    line.eachE4[quantity] == null
                      ? ""
                      : e4Text(line.eachE4[quantity]),
                    (text) => {
                      if (text.trim() === "") {
                        change(setCostEach(line, quantity, null));
                        return null;
                      }
                      const e4 = readE4(text);
                      if (e4 === null) return "NOT_A_NUMBER";
                      if (e4 > LIMITS.costE4)
                        return { code: "TOO_MUCH", most: mostCost };
                      change(setCostEach(line, quantity, e4));
                      return null;
                    },
                    cost.snapshot,
                  )}
                />
              </Named>
              <Named id={`${id}-unit`} label={t("unit")}>
                <Input
                  id={`${id}-unit`}
                  autoComplete="off"
                  maxLength={LIMITS.unit}
                  className={LOW_FIELD}
                  aria-invalid={wrongLine === "UNIT_MISSING" || undefined}
                  value={line.unit}
                  onChange={(event) =>
                    change({ ...line, unit: event.target.value })
                  }
                />
              </Named>
            </div>
            <FieldProblem desk={desk} idBase={`${id}-each`} />
            <QuotationFiles quotation={quotation} mayAdd label={t("drawing")} />
          </div>
          <div className="grid gap-3">
            <Quantities
              desk={desk}
              line={line}
              selected={quantity}
              onSelect={(index) => setAt({ line: place, quantity: index })}
              change={change}
              idBase={id}
            />
            <Extras
              desk={desk}
              line={line}
              quantity={quantity}
              change={change}
              idBase={id}
              nameMissing={wrongLine === "EXTRA_NAME_MISSING"}
            />
            {/* One for the whole cost, the same beside every item. */}
            <Named id={`${id}-note`} label={t("note")}>
              <Textarea
                id={`${id}-note`}
                rows={1}
                maxLength={LIMITS.text}
                className={LOW_FIELD}
                aria-invalid={command.failure?.field === "note" || undefined}
                value={cost.value.note}
                onChange={(event) => {
                  const note = event.target.value;
                  cost.set((now) => ({ ...now, note }));
                }}
              />
            </Named>
            {lines.length > 1 ? (
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={cn(LOW, "text-danger")}
                  onClick={() => {
                    cost.set((now) => ({
                      ...now,
                      lines: now.lines.filter((_, index) => index !== place),
                    }));
                    open(Math.max(0, place - 1));
                  }}
                >
                  <Trash2 aria-hidden="true" />
                  {t("removeItem")}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
        {asks === null ? null : (
          <AskBox
            id={`${id}-ask`}
            label={t("askWhat")}
            value={asks}
            onChange={setAsks}
            send={
              contact.one
                ? t("sendTo", { name: contact.name })
                : t("sendQuestion")
            }
            cancel={t("cancel")}
            pending={command.doing("askContact")}
            disabled={command.busy || desk.conflict !== null}
            onCancel={() => {
              setAsks(null);
              asker.back();
            }}
            onSend={() =>
              void (async () => {
                // What is worked out so far stays with the question.
                let revision = quotation.revision;
                if (cost.dirty) {
                  if (!(await desk.saveCost(false))) return;
                  revision = cost.revision + 1;
                }
                await desk.run(
                  "askContact",
                  asks,
                  revision,
                  (ids) => desk.writes.askContact({ ...ids, question: asks }),
                  (saved) => {
                    setAsks(null);
                    desk.follow(saved);
                  },
                );
              })()
            }
          />
        )}
      </div>
      <DeskBar
        desk={desk}
        figure={
          each === null ? undefined : (
            <BarFigure value={e4Text(each)} label={t("costEach")} />
          )
        }
      >
        {may("askContact") && !rights.has("CONTACT") && asks === null ? (
          <StepButton
            ref={asker.ref}
            desk={desk}
            name="ask"
            onClick={() => setAsks("")}
          >
            {contact.one ? t("ask", { name: contact.name }) : t("askContact")}
          </StepButton>
        ) : null}
        {pricing ? (
          <StepButton
            desk={desk}
            name="save"
            main
            onClick={() => void desk.go("price")}
          >
            {t("toPrice")}
            <ArrowRight aria-hidden="true" />
          </StepButton>
        ) : (
          <StepButton
            desk={desk}
            name="finish"
            main
            onClick={() => void desk.saveCost(true)}
          >
            {next ? (
              <>
                {t("setPrice")}
                <ArrowRight aria-hidden="true" />
              </>
            ) : (
              <>
                <Send aria-hidden="true" />
                {t("sendCost")}
              </>
            )}
          </StepButton>
        )}
      </DeskBar>
    </>
  );
}

/** Why the number being typed cannot be. */
export function FieldProblem({
  desk,
  idBase,
}: {
  readonly desk: Desk;
  readonly idBase: string;
}) {
  const t = useTranslations("Sales.problems");
  const { problem } = desk.typing;
  return problem?.id.startsWith(idBase) ? (
    <p role="alert" className="text-xs text-danger">
      {t(problem.code, { most: problem.most })}
    </p>
  ) : null;
}

function Quantities({
  desk,
  line,
  selected,
  onSelect,
  change,
  idBase,
}: {
  readonly desk: Desk;
  readonly line: CostLine;
  readonly selected: number;
  readonly onSelect: (index: number) => void;
  readonly change: (line: CostLine) => void;
  readonly idBase: string;
}) {
  const t = useTranslations("Sales.cost");
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2">
        <Lead>{t("quantities")}</Lead>
        {line.quantities.length < LIMITS.quantities ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={LOW}
            onClick={() => {
              change(addQuantity(line));
              onSelect(line.quantities.length);
            }}
          >
            <Plus aria-hidden="true" />
            {t("addQuantity")}
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-px rounded-lg bg-raised">
        {line.quantities.map((quantity, index) => {
          const each = costEachE4(line, index);
          const on = index === selected;
          return (
            <div
              key={index}
              className={cn(
                "relative min-w-0 rounded-lg px-2 py-1.5",
                on && "bg-surface outline-2 outline-link",
              )}
              onPointerDown={() => onSelect(index)}
            >
              <Input
                aria-label={t("quantity", { number: index + 1 })}
                placeholder={t("quantityShort")}
                className="min-h-8 border-transparent bg-transparent px-1 py-0.5 text-sm font-medium text-link tabular-nums hover:border-border-strong dense:min-h-7"
                {...desk.typing.field(
                  `${idBase}-quantity-${index}`,
                  quantity ? quantityText(quantity) : "",
                  (text) => {
                    const read = readQuantity(text);
                    if (read === null)
                      return tooMany(text)
                        ? { code: "TOO_MUCH", most: mostQuantity }
                        : "NOT_A_NUMBER";
                    if (
                      line.quantities.some(
                        (other, place) =>
                          place !== index &&
                          other !== null &&
                          other.units === read.units &&
                          other.scale === read.scale,
                      )
                    )
                      return "QUANTITY_TWICE";
                    change({
                      ...line,
                      quantities: line.quantities.map((other, place) =>
                        place === index ? read : other,
                      ),
                    });
                    return null;
                  },
                  desk.cost.snapshot,
                )}
                onFocusCapture={() => onSelect(index)}
              />
              <span className="flex min-h-6 items-center justify-between gap-1 pl-1 text-sm font-semibold tabular-nums">
                {each === null ? "–" : e4Text(each)}
                {on && line.quantities.length > 1 ? (
                  <button
                    type="button"
                    aria-label={t("removeQuantity", {
                      quantity: quantity ? quantityText(quantity) : "",
                    })}
                    className="relative rounded-sm p-1 text-muted focus-ring after:absolute after:-inset-2 hover:text-text"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => {
                      desk.typing.forget();
                      change(removeQuantity(line, index));
                      onSelect(Math.max(0, index - 1));
                    }}
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
      <FieldProblem desk={desk} idBase={`${idBase}-quantity-`} />
    </div>
  );
}

const newExtra: ExtraDraft = { name: "", amountE4: null, per: "ONCE" };

function Extras({
  desk,
  line,
  quantity,
  change,
  idBase,
  nameMissing,
}: {
  readonly desk: Desk;
  readonly line: CostLine;
  readonly quantity: number;
  readonly change: (line: CostLine) => void;
  readonly idBase: string;
  readonly nameMissing: boolean;
}) {
  const t = useTranslations("Sales.cost");
  const counted = line.quantities[quantity];
  const put = (index: number, next: Partial<ExtraDraft>) =>
    change({
      ...line,
      extras: line.extras.map((extra, place) =>
        place === index ? { ...extra, ...next } : extra,
      ),
    });
  return (
    <div className="grid gap-2">
      {line.extras.length > 0 ? (
        <Lead>
          {counted
            ? t("costsFor", { quantity: quantityText(counted) })
            : t("costs")}
        </Lead>
      ) : null}
      {line.extras.map((extra, index) => (
        // On a phone the name has a line of its own: an amount is never cut.
        <div
          key={index}
          className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1.5 sm:grid-cols-[minmax(0,1fr)_9rem_auto_auto]"
        >
          <Input
            aria-label={t("extraName")}
            placeholder={t("extraName")}
            autoFocus={extra === newExtra}
            maxLength={LIMITS.short}
            autoComplete="off"
            className={cn(LOW_FIELD, "max-sm:col-span-3")}
            aria-invalid={
              (nameMissing &&
                extra.amountE4 !== null &&
                extra.name.trim() === "") ||
              undefined
            }
            value={extra.name}
            onChange={(event) => put(index, { name: event.target.value })}
          />
          <Input
            aria-label={t("extraAmount")}
            placeholder={t("baht")}
            className={cn(LOW_FIELD, "text-right tabular-nums")}
            {...desk.typing.field(
              `${idBase}-extra-${index}`,
              extra.amountE4 === null ? "" : e4Text(extra.amountE4),
              (text) => {
                if (text.trim() === "") {
                  put(index, { amountE4: null });
                  return null;
                }
                const e4 = readE4(text);
                if (e4 === null) return "NOT_A_NUMBER";
                if (e4 > LIMITS.costE4)
                  return { code: "TOO_MUCH", most: mostCost };
                put(index, { amountE4: e4 });
                return null;
              },
              desk.cost.snapshot,
            )}
          />
          <Chip
            className="min-w-14 rounded-md px-2"
            aria-label={t(extra.per === "ONCE" ? "onceLabel" : "eachLabel")}
            onClick={() =>
              put(index, { per: extra.per === "ONCE" ? "EACH" : "ONCE" })
            }
          >
            {t(extra.per === "ONCE" ? "once" : "eachOne")}
          </Chip>
          <IconButton
            label={t("removeExtra", { name: extra.name })}
            onClick={() => {
              desk.typing.forget();
              change({
                ...line,
                extras: line.extras.filter((_, place) => place !== index),
              });
            }}
          >
            <X aria-hidden="true" />
          </IconButton>
          <div className="col-span-full empty:hidden">
            <FieldProblem desk={desk} idBase={`${idBase}-extra-${index}`} />
          </div>
        </div>
      ))}
      {line.extras.length < LIMITS.extras ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(LOW, "-ml-2 text-link")}
            onClick={() =>
              change({ ...line, extras: [...line.extras, newExtra] })
            }
          >
            <Plus aria-hidden="true" />
            {t("addExtra")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The cost for whoever may see it but has nothing to do with it now. */
function CostRead({ desk }: { readonly desk: Desk }) {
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
