"use client";

/**
 * What the sums of an order ask the Price approver: how much deposit when the
 * customer would owe too much, and what is low about a low price.
 */
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useQuery_experimental } from "@/lib/convex/react";
import { cn } from "@/lib/utils";
import {
  costOfQuantity,
  shareBps,
  WHOLE_BPS,
} from "../../../../convex/model/sales/money";
import {
  amountOf,
  paysEach,
  piecesOf,
} from "../../../../convex/model/sales/orders";
import { linesUnder } from "../../../../convex/model/sales/orderSums";
import { bpsText, readBps, satangText } from "../numbers";
import { LOW, LOW_FIELD } from "../parts";
import { firstName, useRoundedNow } from "../salesAccess";
import { salesRefs } from "../salesApi";
import type { OrderQuestion } from "./orderApi";
import { itemName, type OrderCommand } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** "A deposit first" at another percent than the one that is filled in. */
export function AnswerDeposit({
  command,
  give,
  first,
  least,
}: {
  readonly command: OrderCommand;
  readonly give: (depositBps: number) => void;
  /** Filled in. */
  readonly first: number;
  /** What was agreed with them, which it is never under. */
  readonly least: number;
}) {
  const t = useTranslations("SalesOrders.question");
  const app = useTranslations("SalesOrders");
  const id = useId();
  const [text, setText] = useState(() => bpsText(first));
  const bps = readBps(text);
  const good = bps !== null && bps >= Math.max(1, least) && bps <= WHOLE_BPS;
  return (
    <div className="grid w-full gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          aria-label={t("depositPercent")}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={good ? undefined : true}
          className={cn(LOW_FIELD, "w-16 tabular-nums")}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          className={LOW}
          disabled={!good || command.busy}
          pending={command.doing("DEPOSIT")}
          pendingLabel={app("saving")}
          onClick={() => (good ? give(bps) : undefined)}
        >
          {t("askDeposit", { percent: good ? bpsText(bps) : "…" })}
        </Button>
      </div>
      {good ? null : (
        <p role="alert" className="text-xs text-danger">
          {t("notAPercent", { least: bpsText(Math.max(100, least)) })}
        </p>
      )}
    </div>
  );
}

/**
 * The limit this order is held against is above the one of today: somebody who
 * made a price here lowered it, and it does not count for their own.
 */
function LoweredLimit({ shown }: { readonly shown: number }) {
  const t = useTranslations("SalesOrders.question");
  const at = useRoundedNow();
  const answer = useQuery_experimental({
    query: salesRefs.limit,
    args: { at },
  });
  if (answer.status !== "success" || !answer.data.ok) return null;
  const { lowPriceBps, lowered } = answer.data.value;
  if (!lowered || shown <= lowPriceBps) return null;
  const values = {
    now: bpsText(lowPriceBps),
    from: bpsText(lowered.fromBps),
  };
  return (
    <p className="text-warning">
      {lowered.mine
        ? t("lowLoweredMine", values)
        : t("lowLowered", { ...values, name: firstName(lowered.by) })}
    </p>
  );
}

/** The profit of the whole, and the items it comes from, in numbers. */
export function LowPriceFacts({
  desk,
  question: { own, replaced },
}: {
  readonly desk: OrderDesk;
  readonly question: OrderQuestion;
}) {
  const t = useTranslations("SalesOrders.question");
  const { order } = desk;
  const { lines, offer, profit, costs } = order;
  const ofLine = lines.map((line) => {
    const cost = costs?.find((one) => one.line === line.no);
    return cost ? costOfQuantity(line.quantity, cost) : null;
  });
  const priced = lines.map((line) =>
    offer?.lines.find((one) => one.line === line.no),
  );
  const money = offer?.money;
  // Only the question counts the discount for paying early, not the profit.
  const earlyBps = offer?.terms.earlyBps ?? 0;
  const under =
    money && profit
      ? linesUnder(
          {
            subtotalSatang: money.subtotalSatang,
            netSatang: money.netSatang,
            // Only what an item comes to is looked at.
            lines: priced.map((one) => ({
              goodsSatang: 0,
              offSatang: 0,
              netSatang: one?.netSatang ?? 0,
            })),
          },
          ofLine,
          profit.limitBps,
          earlyBps,
        )
      : [];
  // The discount on the whole is taken from every item alike.
  const part =
    money && money.subtotalSatang > 0
      ? money.netSatang / money.subtotalSatang
      : 1;
  const rows = under.map((index) => {
    const pays = (priced[index]?.netSatang ?? 0) * part;
    return {
      index,
      bps: shareBps(Math.round(pays - (ofLine[index] ?? 0)), Math.round(pays)),
    };
  });
  // A profit that reads as enough is low once the early discount is off.
  const looksEnough = (bps: number | null) =>
    bps !== null && profit !== undefined && bps >= profit.limitBps;
  const byEarly =
    earlyBps > 0 &&
    (looksEnough(profit?.marginBps ?? null) ||
      rows.some(({ bps }) => looksEnough(bps)));

  return (
    <div className="grid gap-1.5 text-sm">
      {replaced ? <p className="text-warning">{t("lowReplaced")}</p> : null}
      {profit ? <LoweredLimit shown={profit.limitBps} /> : null}
      {profit && profit.marginBps !== null ? (
        <p className="text-muted">
          {t("profitIs", {
            percent: bpsText(profit.marginBps, 1),
            limit: bpsText(profit.limitBps),
          })}
        </p>
      ) : null}
      <ul className="grid gap-1.5">
        {rows.map(({ index, bps }) => {
          const line = lines[index]!;
          const one = priced[index];
          const cost = ofLine[index];
          const pieces = piecesOf(amountOf(line.quantity));
          const known = one?.known;
          const before = known && paysEach(known, amountOf(line.quantity));
          return (
            <li
              key={line.no}
              data-testid="order-low-item"
              className="rounded-md bg-raised px-2.5 py-1.5"
            >
              <p className="font-semibold wrap-anywhere">
                {itemName(line.text)}
              </p>
              <p className="tabular-nums">
                {t("lowEach", {
                  price: satangText(one?.paysSatang ?? 0),
                  cost: satangText(Math.round((cost ?? 0) / pieces)),
                })}
                {bps === null ? null : (
                  <span
                    className={looksEnough(bps) ? "text-muted" : "text-danger"}
                  >
                    {" · "}
                    {t("profit", { percent: bpsText(bps, 1) })}
                  </span>
                )}
              </p>
              {known && before !== one?.paysSatang ? (
                <p className="text-xs text-muted">
                  {t("before", {
                    price: satangText(before ?? 0),
                    number: known.from.number,
                  })}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {byEarly ? <p className="text-warning">{t("withEarly")}</p> : null}
      {part < 1 ? (
        <p className="text-xs text-muted">{t("afterDiscount")}</p>
      ) : null}
      {profit && profit.linesWithoutCost > 0 ? (
        <p className="text-xs text-muted">
          {t("noCost", { count: profit.linesWithoutCost })}
        </p>
      ) : null}
      {own ? <p className="text-muted">{t("ownPrice")}</p> : null}
    </div>
  );
}
