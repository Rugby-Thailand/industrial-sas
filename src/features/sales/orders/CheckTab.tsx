"use client";

import { useMutation } from "convex/react";
import { Check, Send } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Disclosure } from "@/components/ui/Disclosure";
import { cn } from "@/lib/utils";
import { DeskBar, StepButton } from "../DeskBar";
import { quantityText, satangText } from "../numbers";
import { BarFigure, Lead, LOW } from "../parts";
import { Agreed } from "./Agreed";
import { orderWrites, type OrderQuestion } from "./orderApi";
import { QuestionCard } from "./QuestionCard";
import { TheirOrder } from "./TheirOrder";
import { useAnswerWords } from "./useAnswerWords";
import { isOpen, type OrderDesk } from "./useOrderDesk";

/**
 * Their order beside what does not match. Everybody finds their own questions
 * first and answers them here; what matches stays in one quiet line.
 */
export function CheckTab({ desk }: { readonly desk: OrderDesk }) {
  const { order, rights, questions, isMine, edits } = desk;
  // Nobody answers for what is not an order.
  const openOnes = order.status === "DROPPED" ? [] : desk.openOnes;
  const mine = openOnes.filter(isMine);
  const others = openOnes.filter((one) => !isMine(one));
  const answered = questions.filter((one) => !isOpen(one));
  // Who wrote it down reads it first; for the others their question is first.
  const contact = rights.has("CONTACT");
  return (
    <>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,27rem)_minmax(0,36rem)]">
        <div
          className={cn("min-w-0", !contact && !edits && "max-lg:order-last")}
        >
          <TheirOrder desk={desk} />
        </div>
        <div className="grid min-w-0 gap-3">
          {[...mine, ...others].map((question) => (
            <QuestionCard key={question.key} desk={desk} question={question} />
          ))}
          {answered.length > 0 ? (
            <Answered desk={desk} questions={answered} />
          ) : null}
          <Matches desk={desk} />
          <Agreed desk={desk} />
          <Extras desk={desk} />
        </div>
      </div>
      <CheckBar desk={desk} />
    </>
  );
}

/** What was asked and is clear now, with who said it. */
function Answered({
  desk,
  questions,
}: {
  readonly desk: OrderDesk;
  readonly questions: readonly OrderQuestion[];
}) {
  const t = useTranslations("SalesOrders.check");
  const { order, format, item, run, command } = desk;
  const words = useAnswerWords(format, order.lines);
  const reopen = useMutation(orderWrites.reopen);
  const [changes, setChanges] = useState<string>();
  return (
    <section aria-label={t("answered")} className="grid gap-1">
      <Lead>{t("answered")}</Lead>
      <ul className="divide-y divide-border border-y border-border">
        {questions.map((question) => {
          const { key, answer, mayReopen, choices } = question;
          if (!answer) return null;
          if (changes === key && mayReopen)
            return (
              <li key={key} className="py-2">
                <QuestionCard
                  desk={desk}
                  question={question}
                  changes
                  onDone={() => setChanges(undefined)}
                />
              </li>
            );
          // Who can give another answer does that; else it is open again.
          const other = choices.some(
            (choice) => choice !== answer.choice || choice === "OTHER",
          );
          return (
            <li
              key={key}
              className="flex items-center justify-between gap-3 py-1.5 text-sm"
            >
              <div className="min-w-0">
                <p className="wrap-anywhere">
                  <span className="text-muted">
                    {words.title(question, item(question.line))}
                  </span>{" "}
                  <span className="font-semibold tabular-nums">
                    {words.answer(question, answer)}
                  </span>
                </p>
                <p className="text-xs text-muted">
                  {t("by", { name: answer.by, when: format.when(answer.at) })}
                </p>
              </div>
              {mayReopen ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={LOW}
                  disabled={command.busy}
                  pending={command.doing(`reopen:${key}`)}
                  onClick={() =>
                    other
                      ? setChanges(key)
                      : void run(`reopen:${key}`, question.revision, (ids) =>
                          reopen({
                            ...ids,
                            key,
                            expectedRevision: question.revision,
                          }),
                        )
                  }
                >
                  {t("changeAnswer")}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What is as we quoted it, only for who wants to read it. */
function Matches({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.check");
  const { order, item, format, questions } = desk;
  const about = (no: number, kinds: readonly string[]) =>
    questions.some(({ line, kind }) => line === no && kinds.includes(kind));
  const quotedOn = order.quotation?.deliveryOn;
  const same = order.lines.flatMap((line) => {
    const known = order.offer?.lines.find((one) => one.line === line.no)?.known;
    const name = item(line.no);
    return [
      ...(known &&
      !about(line.no, ["PRICE_DIFFERS", "PRICE_NEEDED", "NEW_ITEM"])
        ? [
            t("samePrice", {
              item: name,
              price: satangText(
                order.offer?.lines.find((one) => one.line === line.no)
                  ?.paysSatang ?? 0,
              ),
              number: known.from.number,
            }),
            ...(quantityText(known.quantity) === quantityText(line.quantity)
              ? [
                  t("sameQuantity", {
                    item: name,
                    quantity: `${quantityText(line.quantity)} ${line.unit}`,
                  }),
                ]
              : []),
          ]
        : []),
      ...(quotedOn &&
      line.deliveries.some(({ wantedOn }) => wantedOn === quotedOn)
        ? [t("sameDay", { item: name, day: format.weekday(quotedOn) })]
        : []),
      ...(line.make && !about(line.no, ["MAKE"])
        ? [t("canMake", { item: name })]
        : []),
    ];
  });
  if (same.length === 0) return null;
  return (
    <Disclosure
      plain
      icon={Check}
      label={t("match", { count: same.length })}
      className="-my-1"
    >
      <ul className="grid gap-1 pl-6 text-sm text-muted">
        {same.map((one) => (
          <li key={one}>{one}</li>
        ))}
      </ul>
    </Disclosure>
  );
}

/** Seldom needed, so without a frame. */
function Extras({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.check");
  const app = useTranslations("SalesOrders");
  const { order, may, run, command, who, questions, rights } = desk;
  const askDays = useMutation(orderWrites.askDays);
  const drop = useMutation(orderWrites.drop);
  const [drops, setDrops] = useState(false);
  const dated = order.lines.some(({ deliveries }) =>
    deliveries.some(({ on }) => on !== undefined),
  );
  if (!may("ask") && !may("drop")) return null;
  return (
    <div className="flex flex-wrap gap-x-2 gap-y-1">
      {may("ask") && dated && !questions.some(({ kind }) => kind === "DAYS") ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={LOW}
          disabled={command.busy || desk.draft.dirty}
          pending={command.doing("askDays")}
          onClick={() =>
            void run("askDays", order.answers, (ids) => askDays(ids))
          }
        >
          {rights.has("PLAN")
            ? t("checkDays")
            : t("askDays", { name: who("PLAN").name })}
        </Button>
      ) : null}
      {may("drop") ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn(LOW, "text-muted")}
          disabled={command.busy}
          onClick={() => setDrops(true)}
        >
          {t("drop")}
        </Button>
      ) : null}
      <ConfirmDialog
        open={drops}
        onOpenChange={setDrops}
        title={t("dropTitle", { number: order.number })}
        description={t(order.quotation ? "dropQuoted" : "dropBody")}
        cancelLabel={app("cancel")}
        confirmLabel={t("dropIt")}
        pendingLabel={app("saving")}
        pending={command.doing("drop")}
        error={drops ? command.failure?.message : null}
        tone="destructive"
        onConfirm={() =>
          void run(
            "drop",
            order.revision,
            (ids) => drop({ ...ids, expectedRevision: order.revision }),
            () => setDrops(false),
          )
        }
      />
    </div>
  );
}

/** The one next step of Customer contact. The others answer in the cards. */
function CheckBar({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.check");
  const app = useTranslations("SalesOrders");
  const format = useFormatter();
  const { order, may, edits, toAsk, openOnes, who, run, stepsOf } = desk;
  const ask = useMutation(orderWrites.ask);
  const names = (questions: readonly OrderQuestion[]) =>
    format.list(stepsOf(questions).map((step) => who(step).name));
  const figure = order.offer?.money.totalSatang ? (
    <BarFigure
      value={satangText(order.offer.money.totalSatang)}
      label={t("withTax")}
    />
  ) : undefined;
  if (edits)
    return (
      <DeskBar desk={desk} figure={figure}>
        <Button
          type="button"
          variant="outline"
          className={LOW}
          disabled={desk.command.busy}
          onClick={desk.discard}
        >
          {app("cancel")}
        </Button>
        <StepButton
          desk={desk}
          name="save"
          main
          onClick={() => void desk.save()}
        >
          {app("save")}
        </StepButton>
      </DeskBar>
    );
  // The cards say what is left, and whose it is.
  if (
    !may("ask") ||
    (toAsk.length === 0 && openOnes.length + desk.hidden.length > 0)
  )
    return <DeskBar desk={desk} />;
  return (
    <DeskBar desk={desk} figure={figure}>
      {toAsk.length > 0 ? (
        <StepButton
          desk={desk}
          name="ask"
          main
          onClick={() =>
            void run(
              "ask",
              toAsk.map(({ key, revision }) => [key, revision]),
              (ids) => ask(ids),
            )
          }
        >
          <Send aria-hidden="true" />
          {t("ask", { name: names(toAsk) })}
        </StepButton>
      ) : (
        <StepButton
          desk={desk}
          name="toConfirm"
          main
          onClick={() => desk.open("confirm")}
        >
          {t("toConfirm")}
        </StepButton>
      )}
    </DeskBar>
  );
}
