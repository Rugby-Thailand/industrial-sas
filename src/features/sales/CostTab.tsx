"use client";

import { ArrowRight, Plus, Send, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useFocusBack } from "@/hooks/useFocusBack";
import { cn } from "@/lib/utils";
import { QUOTATION_LIMITS as LIMITS } from "../../../convex/model/sales/quotations";
import {
  costEachE4,
  missingInCost,
  newCostLine,
  setCostEach,
  type CostLine,
} from "./costDraft";
import { CostExtras, CostQuantities, mostCost } from "./CostLineFields";
import { CostRead } from "./CostRead";
import { AskBox, DeskBar, StepButton } from "./DeskBar";
import { FieldProblem } from "./FieldProblem";
import { e4Text, readE4 } from "./numbers";
import { BarFigure, Chip, LOW, LOW_FIELD, Named } from "./parts";
import { QuotationFiles } from "./QuotationFiles";
import { RequestSummary } from "./RequestTab";
import type { Desk } from "./useQuotationDesk";

const firstLine = (text: string) => text.trim().split("\n")[0] ?? "";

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
  const self = rights.has("CONTACT");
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
            <CostQuantities
              desk={desk}
              line={line}
              selected={quantity}
              onSelect={(index) => setAt({ line: place, quantity: index })}
              change={change}
              idBase={id}
            />
            <CostExtras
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
            label={t(self ? "backWhy" : "askWhat")}
            value={asks}
            onChange={setAsks}
            send={
              self
                ? t("goToRequest")
                : contact.one
                  ? t("sendTo", { name: contact.name })
                  : t("sendQuestion")
            }
            cancel={t("cancel")}
            pending={command.doing("askContact")}
            disabled={
              command.busy || typing.problem !== null || desk.conflict !== null
            }
            onCancel={() => {
              setAsks(null);
              asker.back();
            }}
            onSend={() =>
              void (async () => {
                // Save what can be saved; if the cost cannot be saved yet,
                // send the question and keep the draft on the page.
                const unsaved =
                  cost.dirty && missingInCost(cost.value, false) !== null;
                const revision = unsaved
                  ? cost.revision
                  : await desk.keepTyped("cost");
                if (revision === null) return;
                await desk.run(
                  "askContact",
                  asks,
                  revision,
                  (ids) => desk.writes.askContact({ ...ids, question: asks }),
                  (saved) => {
                    if (unsaved) desk.keepCostUnsaved(saved.revision);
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
        {may("askContact") && asks === null ? (
          <StepButton
            ref={asker.ref}
            desk={desk}
            name="ask"
            onClick={() => setAsks("")}
          >
            {self
              ? t("backToRequest")
              : contact.one
                ? t("ask", { name: contact.name })
                : t("askContact")}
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
