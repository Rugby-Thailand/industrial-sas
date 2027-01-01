"use client";

import { Plus, Warehouse, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import AnimatedToggle from "@/components/ui/animated-toggle";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/Segmented";
import { useQuery_experimental } from "@/lib/convex/react";
import { cn } from "@/lib/utils";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  amountOf,
  ORDER_LIMITS as LIMITS,
  piecesOf,
  quantityOf,
} from "../../../../convex/model/sales/orders";
import { quantityText, readQuantity } from "../numbers";
import { Chip, LOW_FIELD } from "../parts";
import { AskDays } from "./AskDays";
import { CheckBar } from "./CheckTab";
import {
  addDelivery,
  amountOnDay,
  deliveriesIn,
  everyMonth,
  hasDay,
  madeOf,
  monthlyStart,
  removeDelivery,
  stockElsewhere,
  toLater,
  waitsOf,
  withStock,
} from "./deliveryDraft";
import { queryValue } from "../queryAnswer";
import { orderRefs, type OrderLine, type OrderPlace } from "./orderApi";
import type { DayDraft, LineDraft } from "./orderDraft";
import { amountText, piecesText, undatedAmount } from "./orderModel";
import { PlaceField, usePlaces } from "./PlaceField";
import { itemName } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/**
 * When each item goes: on a day, or later when they need it. Only Customer
 * contact changes it, before the order is confirmed; the others read it.
 */
export function DeliveriesTab({ desk }: { readonly desk: OrderDesk }) {
  return (
    <>
      {desk.may("save") ? <Editor desk={desk} /> : <Days desk={desk} />}
      <CheckBar desk={desk} />
    </>
  );
}

const Card = ({
  name,
  pieces,
  children,
}: {
  readonly name: string;
  readonly pieces: string;
  readonly children: ReactNode;
}) => (
  <fieldset
    data-fields=""
    className="grid min-w-0 grid-cols-1 gap-2.5 rounded-lg border border-border p-3"
  >
    <legend className="sr-only">{name}</legend>
    <div className="flex items-baseline justify-between gap-3">
      <p
        aria-hidden="true"
        className="min-w-0 text-sm font-semibold wrap-anywhere"
      >
        {name}
      </p>
      <p className="shrink-0 text-sm font-semibold tabular-nums">{pieces}</p>
    </div>
    {children}
  </fieldset>
);

/* ---------- changing it ---------- */

function Editor({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.deliveries");
  const { order, draft, format } = desk;
  const places = usePlaces(order.customer.customerId);
  const productOf = (line: LineDraft) =>
    line.kind === "PRODUCT"
      ? (order.lines.find(({ no }) => no === line.no)?.make?.productId ??
        line.productId)
      : undefined;
  const products = [
    ...new Set(
      draft.value.lines.flatMap(
        (line) => (productOf(line) ?? []) as Id<"finishedGoodsProducts">[],
      ),
    ),
  ];
  const stock = useQuery_experimental({
    query: orderRefs.stock,
    args:
      products.length > 0 && format.today
        ? { productIds: products, today: format.today }
        : "skip",
  });
  const free = queryValue(stock) ?? [];

  if (draft.value.lines.length === 0)
    return <p className="text-sm text-muted">{t("noItems")}</p>;
  return (
    <div className="grid max-w-xl gap-3">
      {draft.value.lines.map((line, index) => {
        const product = productOf(line);
        const here = free.find((one) => one.productId === product);
        return (
          <ItemDays
            key={line.id}
            desk={desk}
            line={line}
            index={index}
            places={places}
            free={here && { pieces: here.pieces, more: here.more }}
            stockFor={(day) =>
              here && product
                ? Math.max(
                    0,
                    amountOf({ units: here.pieces, scale: 0 }) -
                      stockElsewhere(draft.value, productOf, product, day.id),
                  )
                : 0
            }
          />
        );
      })}
      <div>
        <AskDays desk={desk} />
      </div>
    </div>
  );
}

function ItemDays({
  desk,
  line,
  index,
  places,
  free,
  stockFor,
}: {
  readonly desk: OrderDesk;
  readonly line: LineDraft;
  readonly index: number;
  readonly places: readonly OrderPlace[];
  readonly free?:
    { readonly pieces: number; readonly more: boolean } | undefined;
  /** So much stock is left for one delivery, in thousandths. */
  readonly stockFor: (day: DayDraft) => number;
}) {
  const t = useTranslations("SalesOrders.deliveries");
  const lines = useTranslations("SalesOrders.line");
  const problems = useTranslations("Sales.problems");
  const id = useId();
  const { order, typing, command, format, draft } = desk;
  const [picked, setPicked] = useState<"day" | "later">();
  /** The days of before, so that a tap on the other side loses nothing. */
  const [before, setBefore] = useState<readonly DayDraft[]>();
  const mode = hasDay(line) ? "day" : (picked ?? "later");
  const name = itemName(line.text) || lines("item", { number: index + 1 });
  const change = (next: LineDraft) =>
    desk.edit((now) => ({
      ...now,
      lines: now.lines.map((one) => (one.id === line.id ? next : one)),
    }));
  const setDay = (dayId: string, part: Partial<DayDraft>) =>
    change({
      ...line,
      days: line.days.map((day) =>
        day.id === dayId ? { ...day, ...part } : day,
      ),
    });
  const waits = waitsOf(line);
  const room = LIMITS.deliveries - deliveriesIn(draft.value);
  const monthly = monthlyStart(line);
  const made = madeOf(line);
  // A row that still wants its day is where the day is given.
  const open = line.days.some(({ wantedOn }) => wantedOn === "");
  const saved = order.lines.find(({ no }) => no === line.no);
  const refused = command.failure?.field?.startsWith(`lines.${index}.`)
    ? command.failure.field
    : undefined;

  const stockRow = (day: DayDraft) => {
    const amount = amountOnDay(line, day);
    const most = Math.min(amount, stockFor(day));
    const chosen = day.fromStock ? amountOf(day.fromStock) : 0;
    const field = `${id}-stock-${day.id}`;
    // Empty while somebody types another number.
    const shows = chosen > 0 || typing.at === field;
    if (line.kind !== "PRODUCT" || (!shows && most === 0)) return null;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Chip
          aria-pressed={chosen > 0}
          onClick={() => {
            typing.forget();
            change(
              withStock(line, day.id, chosen > 0 ? null : quantityOf(most)),
            );
          }}
        >
          <Warehouse aria-hidden="true" />
          {chosen > 0
            ? t("fromStock")
            : t("takeStock", { amount: amountText(most) })}
        </Chip>
        {shows ? (
          <Input
            aria-label={t("stockPieces")}
            className={cn(LOW_FIELD, "w-28 text-right tabular-nums")}
            {...typing.field(
              field,
              day.fromStock ? quantityText(day.fromStock) : "",
              (typed) => {
                const read = readQuantity(typed);
                if (typed.trim() === "") change(withStock(line, day.id, null));
                else if (read === null) return "NOT_A_NUMBER" as const;
                else change(withStock(line, day.id, read));
                return null;
              },
              () => () => change(line),
            )}
          />
        ) : null}
        {/* Not all places were looked at: there may be more than is seen. */}
        {chosen > stockFor(day) && !free?.more ? (
          <p className="text-xs text-danger">
            {t("onlyFree", { amount: amountText(stockFor(day)) })}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <Card
      name={name}
      pieces={`${quantityText(line.quantity ?? { units: 0, scale: 0 })} ${line.unit}`}
    >
      {free && free.pieces > 0 ? (
        <p className="text-xs text-muted">
          {t(free.more ? "freeOrMore" : "free", {
            amount: piecesText(free.pieces),
            unit: line.unit,
          })}
        </p>
      ) : null}
      <Segmented
        fill
        label={t("when", { item: name })}
        value={mode}
        options={[
          { value: "day", label: t("onDay") },
          { value: "later", label: t("later") },
        ]}
        onValueChange={(next) => {
          typing.forget();
          setPicked(next);
          if (next === "later") {
            setBefore(line.days);
            change(toLater(line));
          } else if (before) {
            change({ ...line, days: before });
          }
        }}
      />
      {mode === "day" ? (
        <>
          <ol className="grid grid-cols-1 gap-3">
            {line.days.map((day, at) => {
              const number = at + 1;
              const quantity =
                day.quantity === null
                  ? ""
                  : day.quantity === "REST"
                    ? amountOnDay(line, day) > 0
                      ? amountText(amountOnDay(line, day))
                      : ""
                    : quantityText(day.quantity);
              const agreed = saved?.deliveries.find(({ no }) => no === day.no);
              const other =
                agreed?.on &&
                agreed.wantedOn === day.wantedOn &&
                agreed.on !== day.wantedOn
                  ? agreed.on
                  : null;
              return (
                <li key={day.id} className="grid grid-cols-1 gap-1.5">
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label={t("pieces", { number })}
                      className={cn(
                        LOW_FIELD,
                        // "1,000,000" whole, also on a phone.
                        "w-26 shrink-0 px-2 text-right font-semibold tabular-nums",
                      )}
                      {...typing.field(
                        `${id}-pieces-${day.id}`,
                        quantity,
                        (typed) => {
                          const read = readQuantity(typed);
                          if (typed.trim() === "")
                            setDay(day.id, { quantity: null });
                          else if (read === null)
                            return "NOT_A_NUMBER" as const;
                          else setDay(day.id, { quantity: read });
                          return null;
                        },
                        () => () => change(line),
                      )}
                    />
                    <Input
                      type="date"
                      aria-label={t("day", { number })}
                      aria-invalid={
                        refused?.endsWith(`.${at}.wantedOn`) || undefined
                      }
                      min={format.today}
                      className={cn(LOW_FIELD, "min-w-0 flex-1 max-sm:px-2")}
                      value={day.wantedOn}
                      onChange={(event) =>
                        setDay(day.id, { wantedOn: event.target.value })
                      }
                    />
                    <IconButton
                      label={t("remove", { number })}
                      onClick={() => {
                        typing.forget();
                        if (line.days.length === 1) setPicked("later");
                        change(removeDelivery(line, day.id));
                      }}
                    >
                      <X aria-hidden="true" />
                    </IconButton>
                  </div>
                  {other ? (
                    <p className="text-xs text-muted">
                      {t("weHave", { day: format.weekday(other) })}
                    </p>
                  ) : null}
                  <PlaceField
                    places={places}
                    value={day}
                    label={t("place", { number })}
                    onChange={({ place, siteId }) => {
                      const { siteId: _, ...own } = day;
                      change({
                        ...line,
                        days: line.days.map((one) =>
                          one.id === day.id
                            ? { ...own, place, ...(siteId ? { siteId } : {}) }
                            : one,
                        ),
                      });
                    }}
                  />
                  {stockRow(day)}
                </li>
              );
            })}
          </ol>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
            <p
              role="status"
              className={cn(
                "text-sm",
                waits < 0 ? "text-danger" : "text-muted",
              )}
            >
              {waits < 0
                ? lines("tooMany", { quantity: amountText(-waits) })
                : waits > 0
                  ? t("waits", { amount: amountText(waits) })
                  : t("allDated")}
            </p>
            <div className="flex flex-wrap gap-2">
              {room > 0 && !open ? (
                <Chip onClick={() => change(addDelivery(line))}>
                  <Plus aria-hidden="true" />
                  {t(waits > 0 ? "giveDay" : "split")}
                </Chip>
              ) : null}
              {monthly && room > 0 ? (
                <Chip
                  onClick={() => {
                    typing.forget();
                    change(everyMonth(line, room));
                  }}
                >
                  {t("monthly", { amount: amountText(monthly.amount) })}
                </Chip>
              ) : null}
            </div>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">{t("allWait")}</p>
          {line.days[0] ? stockRow(line.days[0]) : null}
        </>
      )}
      {typing.problem?.id.startsWith(id) ? (
        <p role="alert" className="text-xs text-danger">
          {problems(typing.problem.code, { most: typing.problem.most })}
        </p>
      ) : null}
      {line.kind === "PRODUCT" && waits > 0 ? (
        <div className="flex min-h-9 items-center justify-between gap-3 border-t border-border pt-2.5 text-sm">
          <span aria-hidden="true">{t("makeNow")}</span>
          <AnimatedToggle
            label={t("makeNow")}
            checked={!line.whenNeeded}
            onChange={(now) => {
              const { whenNeeded: _, ...rest } = line;
              change(now ? rest : { ...rest, whenNeeded: true });
            }}
          />
        </div>
      ) : null}
      {line.kind === "PRODUCT" && line.quantity ? (
        <p className="text-xs text-muted">
          {[
            made.make > 0
              ? t("willMake", { amount: amountText(made.make) })
              : t("nothingNow"),
            ...(made.stock > 0
              ? [t("willTake", { amount: amountText(made.stock) })]
              : []),
            ...(made.later > 0
              ? [t("willMakeLater", { amount: amountText(made.later) })]
              : []),
          ].join(" · ")}
        </p>
      ) : null}
    </Card>
  );
}

/* ---------- reading it ---------- */

/** The days as they are agreed, for who does not change them. */
function Days({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.deliveries");
  const { order, item } = desk;
  return (
    <div className="grid max-w-xl gap-3">
      {order.lines.map((line) => (
        <Card
          key={line.no}
          name={item(line.no)}
          pieces={`${quantityText(line.quantity)} ${line.unit}`}
        >
          <ReadDays desk={desk} line={line} />
        </Card>
      ))}
      {order.status === "RUNNING" ? (
        <p className="text-sm text-muted">{t("followShows")}</p>
      ) : null}
    </div>
  );
}

function ReadDays({
  desk: { format },
  line: { deliveries, later, unit, whenNeeded, kind },
}: {
  readonly desk: OrderDesk;
  readonly line: OrderLine;
}) {
  const t = useTranslations("SalesOrders.deliveries");
  const noDay = deliveries.filter(({ on }) => on === undefined);
  const waiting = undatedAmount(noDay, later);
  const fromStock = (one: OrderLine["deliveries"][number]) =>
    one.fromStock
      ? t("ofStock", {
          amount: piecesText(piecesOf(amountOf(one.fromStock))),
          unit,
        })
      : null;
  return (
    <ul className="grid gap-1.5 text-sm">
      {deliveries
        .filter(({ on }) => on !== undefined)
        .map((one) => (
          <li key={one.no} className="flex flex-wrap justify-between gap-x-3">
            <span className="tabular-nums">
              <b>{format.weekday(one.on!)}</b>
              {", "}
              {quantityText(one.quantity)} {unit}
            </span>
            <span className="wrap-anywhere text-muted">
              {[one.place, fromStock(one)].filter(Boolean).join(" · ")}
            </span>
          </li>
        ))}
      {waiting > 0 ? (
        <li className="text-muted">
          {[
            t("waits", { amount: amountText(waiting) }),
            kind === "PRODUCT" ? t(whenNeeded ? "madeLater" : "madeNow") : null,
            ...noDay.map(fromStock),
          ]
            .filter(Boolean)
            .join(" · ")}
        </li>
      ) : null}
    </ul>
  );
}
