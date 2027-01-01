"use client";

import { Check, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { Textarea } from "@/components/ui/textarea";
import { useQuery_experimental } from "@/lib/convex/react";
import { cn } from "@/lib/utils";
import { quantityText, satangText } from "./numbers";
import { Chip, Lead, LOW, LOW_FIELD } from "./parts";
import { DeskBar, StepButton } from "./DeskBar";
import { queryValue } from "./queryAnswer";
import { QuotationFiles } from "./QuotationFiles";
import { QuotationHistory } from "./QuotationHistory";
import { requestArgs } from "./requestDraft";
import { RequestForm } from "./RequestForm";
import { salesRefs, type QuotationDetail } from "./salesApi";
import { useSalesFormat } from "./useSalesFormat";
import type { Desk } from "./useQuotationDesk";

/** What the customer wants, to read. Also above the cost while it is made. */
export function RequestSummary({
  quotation,
}: {
  readonly quotation: QuotationDetail;
}) {
  const t = useTranslations("Sales.request");
  const { day } = useSalesFormat();
  const { what, conditions, quantities, hopedSatang, neededOn } =
    quotation.request;
  return (
    <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 rounded-lg bg-raised px-3 py-2.5 text-sm">
      <div className="min-w-0 flex-[1_1_14rem] wrap-anywhere whitespace-pre-line">
        <p className="font-semibold">{what}</p>
        {conditions ? <p>{conditions}</p> : null}
      </div>
      <div className="min-w-0 wrap-anywhere">
        {quantities ? (
          <p className="font-semibold">{t("howMany", { quantities })}</p>
        ) : null}
        {hopedSatang === undefined ? null : (
          <p>{t("hopeFor", { price: satangText(hopedSatang) })}</p>
        )}
        {neededOn ? (
          <p className="text-muted">{t("by", { day: day(neededOn) })}</p>
        ) : null}
      </div>
    </div>
  );
}

export function RequestTab({ desk }: { readonly desk: Desk }) {
  const t = useTranslations("Sales.request");
  const id = useId();
  const { quotation, rights, may, command, request, writes, run, who } = desk;
  const { requestAnswer: answer, setRequestAnswer: setAnswer } = desk;
  const asked =
    quotation.status === "QUESTION" ? quotation.question : undefined;
  const mine = may("askForCost");
  const missing = request.value.what.trim() === "";

  /** What is typed goes with the step, so nothing has to be saved first. */
  const typed = () =>
    request.dirty ? { request: requestArgs(request.value) } : {};
  const needed = () => {
    if (missing) command.fail("WHAT_MISSING", "request.what");
    return !missing;
  };
  function askForCost() {
    if (!needed()) return;
    const sent = request.value;
    const args = {
      ...typed(),
      ...(answer.trim() ? { answer: answer.trim() } : {}),
    };
    void run(
      "askForCost",
      args,
      request.revision,
      (ids) => writes.askForCost({ ...ids, ...args }),
      (saved) => {
        request.saved(sent, saved.revision);
        setAnswer("");
        desk.follow(saved);
      },
    );
  }
  async function priceNow() {
    if (!needed()) return;
    if (request.dirty) {
      // The step takes no request, so what is typed is saved before it.
      const sent = request.value;
      const args = { request: requestArgs(sent) };
      await run(
        "priceNow",
        args,
        request.revision,
        async (ids) => {
          const first = await writes.saveRequest({ ...ids, ...args });
          if (!first.ok || !first.value.ok) return first;
          request.saved(sent, first.value.revision);
          return writes.priceWithoutCost({
            ...ids,
            requestId: `${ids.requestId}-price`,
            expectedRevision: first.value.revision,
          });
        },
        desk.follow,
      );
      return;
    }
    await run(
      "priceNow",
      null,
      quotation.revision,
      (ids) => writes.priceWithoutCost(ids),
      desk.follow,
    );
  }
  function takeEarlier(earlierId: string) {
    if (!needed()) return;
    const sent = request.value;
    const args = { ...typed(), earlierId } as Parameters<
      typeof writes.useEarlierCost
    >[0];
    void run(
      `earlier:${earlierId}`,
      args,
      request.revision,
      (ids) => writes.useEarlierCost({ ...args, ...ids }),
      (saved) => {
        request.saved(sent, saved.revision);
        desk.follow(saved);
      },
    );
  }

  const cost = who("COST");
  const makesCost = rights.has("COST");
  return (
    <>
      {may("saveRequest") ? (
        <div className="max-w-2xl">
          {asked ? (
            <FormField
              id={`${id}-answer`}
              label={t("answer")}
              className="mb-3"
              hint={t("answerHint")}
            >
              {(field) => (
                <Textarea
                  {...field}
                  rows={1}
                  maxLength={2_000}
                  className={LOW_FIELD}
                  value={answer}
                  onChange={(event) => setAnswer(event.target.value)}
                />
              )}
            </FormField>
          ) : null}
          <RequestForm
            draft={request.value}
            set={(change) => request.set((now) => ({ ...now, ...change }))}
            typing={desk.typing}
            failedField={command.failure?.field}
          >
            <QuotationFiles
              quotation={quotation}
              mayAdd
              label={t("theirDrawing")}
            />
            <EarlierCosts desk={desk} onTake={takeEarlier} />
            {may("drop") ? (
              <div>
                <Button
                  type="button"
                  variant="link"
                  className={cn(LOW, "px-0")}
                  disabled={command.busy}
                  pending={command.doing("drop")}
                  onClick={() =>
                    void run(
                      "drop",
                      null,
                      quotation.revision,
                      (ids) => writes.drop(ids),
                      () => request.discard(),
                    )
                  }
                >
                  {t("drop")}
                </Button>
              </div>
            ) : null}
          </RequestForm>
        </div>
      ) : (
        <div className="grid gap-3">
          <RequestSummary quotation={quotation} />
          <QuotationFiles
            quotation={quotation}
            mayAdd={rights.has("CONTACT") && quotation.actions.length > 0}
            label={t("theirDrawing")}
          />
          {quotation.costFrom ? (
            <p className="text-sm text-muted">
              {t("costFrom", { number: quotation.costFrom })}
            </p>
          ) : null}
        </div>
      )}
      {rights.has("CONTACT") ||
      rights.has("PRICE") ||
      rights.has("APPROVE") ? null : (
        <div className="mt-5">
          <QuotationHistory quotationId={quotation.quotationId} />
        </div>
      )}
      <DeskBar desk={desk}>
        {may("priceWithoutCost") && !makesCost ? (
          <StepButton
            desk={desk}
            name="priceNow"
            onClick={() => void priceNow()}
          >
            {t("priceNow")}
          </StepButton>
        ) : null}
        {mine ? (
          <StepButton desk={desk} name="askForCost" main onClick={askForCost}>
            {makesCost ? (
              t("workOut")
            ) : (
              <>
                <Send aria-hidden="true" />
                {cost.one ? t("sendTo", { name: cost.name }) : t("sendForCost")}
              </>
            )}
          </StepButton>
        ) : null}
      </DeskBar>
    </>
  );
}

/** What this customer bought before: its cost can be used again. */
function EarlierCosts({
  desk,
  onTake,
}: {
  readonly desk: Desk;
  readonly onTake: (earlierId: string) => void;
}) {
  const t = useTranslations("Sales.request");
  const { quotation, command, format } = desk;
  const answer = useQuery_experimental({
    query: salesRefs.earlier,
    args: desk.may("useEarlierCost")
      ? { quotationId: quotation.quotationId }
      : "skip",
  });
  const rows = queryValue(answer) ?? [];
  if (rows.length === 0) return null;
  return (
    <section className="grid gap-1.5">
      <Lead>{t("earlier")}</Lead>
      <ul className="divide-y divide-border border-y border-border text-sm">
        {rows.map((row) => (
          <li
            key={row.quotationId}
            className="flex items-center justify-between gap-3 py-1.5"
          >
            <span className="min-w-0">
              <span className="block truncate font-medium">
                {row.lines[0]?.text.split("\n")[0] ?? row.what}
              </span>
              <span className="block text-xs text-muted">
                {t("earlierFacts", {
                  number: row.number,
                  day: format.day(format.dayOf(row.updatedAt)),
                  quantities:
                    row.lines[0]?.quantities.map(quantityText).join(" / ") ??
                    "",
                })}
              </span>
            </span>
            <Chip
              disabled={command.busy || desk.typing.problem !== null}
              pending={command.doing(`earlier:${row.quotationId}`)}
              onClick={() => onTake(row.quotationId)}
            >
              <Check aria-hidden="true" />
              {t("useEarlier")}
            </Chip>
          </li>
        ))}
      </ul>
    </section>
  );
}
