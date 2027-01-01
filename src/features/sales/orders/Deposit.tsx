"use client";

/**
 * The deposit of an order: what is due, what came, and the yes that starting
 * with less needs. No invoice and no bank, only the note that money came.
 */
import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ErrorNotice } from "@/components/ui/Notice";
import { Segmented } from "@/components/ui/Segmented";
import { useFinishSaved } from "@/hooks/useFinishSaved";
import { cn } from "@/lib/utils";
import { ORDER_LIMITS as LIMITS } from "../../../../convex/model/sales/orders";
import { DEPOSIT_WAYS } from "../../../../convex/model/sales/orderSums";
import { AskBox } from "../DeskBar";
import { readSatang, satangText } from "../numbers";
import { Lead, LOW, LOW_FIELD, Named } from "../parts";
import { orderWrites, type OrderDeposit } from "./orderApi";
import { useOrderCommand } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

type Way = (typeof DEPOSIT_WAYS)[number];
type Came = OrderDeposit["came"][number];

/** The order has a deposit that is more than a line on the paper. */
export const showsDeposit = ({ order }: Pick<OrderDesk, "order">) =>
  order.deposit !== undefined &&
  (order.status === "DEPOSIT" ||
    order.status === "RUNNING" ||
    (order.status === "CLOSED" && !order.closed?.empty) ||
    order.deposit.came.length > 0);

export function DepositPanel({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.deposit");
  const app = useTranslations("SalesOrders");
  const { order, may, run, command, format, who } = desk;
  const { deposit, revision } = order;
  const takeBack = useMutation(orderWrites.takeBackDeposit);
  const [takes, setTakes] = useState<Came>();
  if (!deposit || !showsDeposit(desk)) return null;
  const { dueSatang, cameSatang, complete, came } = deposit;
  const figures = { due: satangText(dueSatang), came: satangText(cameSatang) };

  return (
    <section
      aria-label={t("title")}
      data-testid="order-deposit"
      className="grid gap-1.5"
    >
      <Lead>{t("title")}</Lead>
      <div className="grid gap-2 rounded-lg border border-border bg-surface p-3 text-sm">
        <p className="font-semibold tabular-nums">
          {/* A change may leave a smaller deposit than what came. */}
          {t(
            // Nothing is due on an order that ended with nothing sent.
            order.closed?.empty
              ? "cameOnly"
              : cameSatang > dueSatang
                ? "moreCame"
                : complete
                  ? "allCame"
                  : "dueCame",
            figures,
          )}
        </p>
        {came.length > 0 ? (
          <ul className="divide-y divide-border border-t border-border">
            {came.map((one) => (
              <li
                key={one.depositId}
                className="flex items-center justify-between gap-2 py-1.5"
              >
                <div className="min-w-0">
                  <p
                    className={cn(
                      "tabular-nums",
                      one.takenBack && "text-muted line-through",
                    )}
                  >
                    {[
                      satangText(one.amountSatang),
                      format.day(one.on),
                      t(`ways.${one.way}`),
                    ].join(" · ")}
                  </p>
                  <p className="text-xs wrap-anywhere text-muted">
                    {one.takenBack
                      ? t("takenBack", {
                          name: one.takenBack.by,
                          when: format.when(one.takenBack.at),
                        })
                      : [
                          t("by", { name: one.by, when: format.when(one.at) }),
                          ...(one.note ? [one.note] : []),
                        ].join(" · ")}
                  </p>
                </div>
                {!one.takenBack && may("deposit") ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={LOW}
                    disabled={command.busy}
                    onClick={() => {
                      command.clear();
                      setTakes(one);
                    }}
                  >
                    {t("takeBack")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        <LessDeposit desk={desk} />
        {order.status === "DEPOSIT" &&
        !complete &&
        deposit.needsYes &&
        !deposit.ask ? (
          <p className="text-xs text-muted">
            {t("needsYes", { name: who("APPROVE").name })}
          </p>
        ) : null}
      </div>
      <ConfirmDialog
        open={takes !== undefined}
        onOpenChange={(open) => {
          if (!open) setTakes(undefined);
        }}
        title={t("takeBackTitle", {
          amount: satangText(takes?.amountSatang ?? 0),
        })}
        description={t("takeBackBody")}
        cancelLabel={app("cancel")}
        confirmLabel={t("takeBack")}
        pendingLabel={app("saving")}
        pending={command.doing("takeBack")}
        error={takes ? command.failure?.message : null}
        tone="destructive"
        onConfirm={() => {
          const depositId = takes?.depositId;
          if (!depositId) return;
          void run(
            "takeBack",
            [revision, depositId],
            (ids) =>
              takeBack({ ...ids, expectedRevision: revision, depositId }),
            // A dialog that closes while its write holds the page asks
            // whether to discard.
            () =>
              command.complete(() => {
                setTakes(undefined);
                desk.land();
              }),
          );
        }}
      />
    </section>
  );
}

/** Starting with less: Customer contact asks, the Price approver answers. */
function LessDeposit({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.deposit");
  const app = useTranslations("SalesOrders");
  const id = useId();
  const { order, may, run, command, format, who } = desk;
  const { deposit, revision } = order;
  const askLess = useMutation(orderWrites.askLess);
  const answerLess = useMutation(orderWrites.answerLess);
  /** Words are being typed: why to ask, or why not. */
  const [writes, setWrites] = useState<"ask" | "no">();
  const [words, setWords] = useState("");
  const close = () => {
    setWrites(undefined);
    setWords("");
  };
  useNavigationDraft({
    dirty: words.trim() !== "",
    pending: false,
    discard: close,
  });
  if (!deposit) return null;
  const { ask } = deposit;
  const figures = {
    due: satangText(deposit.dueSatang),
    came: satangText(deposit.cameSatang),
  };
  const answer = (yes: boolean, said = "") =>
    void run(
      yes ? "yes" : "no",
      [revision, yes, said],
      (ids) =>
        answerLess({
          ...ids,
          expectedRevision: revision,
          yes,
          ...(said.trim() ? { words: said } : {}),
        }),
      () => {
        close();
        desk.land();
      },
    );

  return (
    <>
      {ask ? (
        <div
          data-testid="order-less-deposit"
          className={cn(
            "grid gap-1.5 border-t border-border pt-2",
            may("answerLess") && "border-l-[3px] border-l-badge-warning pl-2",
          )}
        >
          <p className="font-semibold">
            {ask.answer
              ? t(ask.answer.yes ? "saidYes" : "saidNo", {
                  name: ask.answer.by,
                  when: format.when(ask.answer.at),
                })
              : t(may("answerLess") ? "mayStart" : "asked", {
                  ...figures,
                  name: ask.by,
                })}
          </p>
          {ask.answer?.words ? (
            <p className="wrap-anywhere">{ask.answer.words}</p>
          ) : null}
          {!ask.answer && ask.reason ? (
            <p className="wrap-anywhere text-muted">{ask.reason}</p>
          ) : null}
          {ask.answer ? null : may("answerLess") ? (
            writes === "no" ? (
              <AskBox
                id={`${id}-no`}
                label={t("whyNo")}
                value={words}
                onChange={setWords}
                optional
                send={t("no")}
                pending={command.doing("no")}
                disabled={command.busy}
                cancel={app("cancel")}
                onCancel={close}
                onSend={() => answer(false, words)}
              />
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className={LOW}
                  disabled={command.busy}
                  pending={command.doing("yes")}
                  pendingLabel={app("saving")}
                  onClick={() => answer(true)}
                >
                  {t("yes")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className={LOW}
                  disabled={command.busy}
                  onClick={() => setWrites("no")}
                >
                  {t("no")}
                </Button>
              </div>
            )
          ) : (
            <p className="text-xs text-muted">
              {t("waits", {
                name: who("APPROVE").name,
                when: format.when(ask.at),
              })}
            </p>
          )}
        </div>
      ) : null}
      {may("askLess") ? (
        writes === "ask" ? (
          <AskBox
            id={`${id}-why`}
            label={t("why")}
            value={words}
            onChange={setWords}
            optional
            send={t("send", { name: who("APPROVE").name })}
            pending={command.doing("askLess")}
            disabled={command.busy}
            cancel={app("cancel")}
            onCancel={close}
            onSend={() =>
              void run(
                "askLess",
                [revision, words],
                (ids) =>
                  askLess({
                    ...ids,
                    expectedRevision: revision,
                    ...(words.trim() ? { reason: words } : {}),
                  }),
                () => {
                  close();
                  desk.land();
                },
              )
            }
          />
        ) : (
          <div>
            <Button
              type="button"
              variant="outline"
              className={LOW}
              disabled={command.busy}
              onClick={() => setWrites("ask")}
            >
              {t("askLess")}
            </Button>
          </div>
        )
      ) : null}
    </>
  );
}

/** Some or all of it came. The amount that is left is filled in, and today. */
export function DepositDialog({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.deposit");
  return (
    <Dialog open={desk.recording} onOpenChange={desk.setRecording}>
      <DialogContent size="sm" closeLabel={t("cancel")}>
        <CameForm desk={desk} />
      </DialogContent>
    </Dialog>
  );
}

function CameForm({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.deposit");
  const app = useTranslations("SalesOrders");
  const id = useId();
  const { order, format } = desk;
  const { orderId, revision, deposit, status } = order;
  const came = useMutation(orderWrites.came);
  const command = useOrderCommand(`${orderId}:deposit`, order.lines);
  const [typed, setTyped] = useState<{
    readonly amount?: string;
    readonly on?: string;
    readonly way?: Way;
    readonly note?: string;
  }>({});
  const left = deposit ? deposit.dueSatang - deposit.cameSatang : 0;
  const amount = typed.amount ?? (left > 0 ? satangText(left) : "");
  const on = typed.on ?? format.today ?? "";
  const way = typed.way ?? "TRANSFER";
  const note = typed.note ?? "";
  const satang = readSatang(amount);
  const total = order.offer?.money.totalSatang;
  const most = total === undefined ? null : total - (deposit?.cameSatang ?? 0);
  const wrong =
    satang === null || satang === 0
      ? amount.trim() === ""
        ? null
        : t("notAnAmount")
      : most !== null && satang > most
        ? t("tooMuch", { amount: satangText(most) })
        : null;
  const good = satang !== null && satang > 0 && wrong === null && on !== "";
  const draft = useNavigationDraft({
    dirty: Object.keys(typed).length > 0,
    pending: command.busy,
    discard: () => setTyped({}),
  });
  const finish = useFinishSaved(draft, command.busy, () =>
    desk.setRecording(false),
  );
  const set = (change: Partial<typeof typed>) => {
    command.clear();
    setTyped((now) => ({ ...now, ...change }));
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!good || command.busy) return;
        const args = {
          amountSatang: satang,
          on,
          way,
          ...(note.trim() ? { note } : {}),
        };
        void command.run(
          "came",
          [revision, args],
          (requestId) =>
            came({
              requestId,
              orderId,
              expectedRevision: revision,
              ...args,
            }),
          (saved) => {
            finish();
            // With all of it the work that waited started in the same step.
            if (
              status === "DEPOSIT" &&
              saved.status === "RUNNING" &&
              saved.changing === undefined
            )
              desk.open("follow", desk.changing ? "CHANGED" : "DEPOSIT");
          },
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>{t("cameTitle")}</DialogTitle>
      </DialogHeader>
      <div className="my-4 grid gap-3">
        <div className="grid grid-cols-2 gap-2">
          <Named id={`${id}-amount`} label={t("amount")}>
            <Input
              id={`${id}-amount`}
              inputMode="decimal"
              autoComplete="off"
              aria-invalid={wrong ? true : undefined}
              className={cn(LOW_FIELD, "tabular-nums")}
              value={amount}
              onChange={(event) => set({ amount: event.target.value })}
            />
          </Named>
          <Named id={`${id}-on`} label={t("on")}>
            <Input
              id={`${id}-on`}
              type="date"
              max={format.today}
              className={cn(LOW_FIELD, "max-sm:px-2")}
              value={on}
              onChange={(event) => set({ on: event.target.value })}
            />
          </Named>
        </div>
        {wrong ? (
          <p role="alert" className="text-xs text-danger">
            {wrong}
          </p>
        ) : null}
        <Segmented
          fill
          label={t("way")}
          value={way}
          onValueChange={(value) => set({ way: value })}
          options={DEPOSIT_WAYS.map((value) => ({
            value,
            label: t(`ways.${value}`),
          }))}
        />
        <Named id={`${id}-note`} label={t("note")}>
          <Input
            id={`${id}-note`}
            autoComplete="off"
            maxLength={LIMITS.text}
            className={LOW_FIELD}
            value={note}
            onChange={(event) => set({ note: event.target.value })}
          />
        </Named>
      </div>
      <ErrorNotice message={command.failure?.message ?? null} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={command.busy}>
            {t("cancel")}
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={!good || command.busy}
          pending={command.doing("came")}
          pendingLabel={app("saving")}
        >
          {t("write")}
        </Button>
      </DialogFooter>
    </form>
  );
}
