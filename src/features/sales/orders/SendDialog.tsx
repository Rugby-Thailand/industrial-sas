"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/Segmented";
import { SelectControl } from "@/components/ui/SelectControl";
import { useQuery_experimental } from "@/lib/convex/react";
import { cn } from "@/lib/utils";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  amountOf,
  piecesOf,
  quantityOf,
} from "../../../../convex/model/sales/orders";
import { quantityText, readQuantity } from "../numbers";
import { LOW_FIELD, Named } from "../parts";
import { firstDayToSend } from "./deliveryDraft";
import { FollowDialog } from "./FollowDialog";
import {
  orderRefs,
  orderWrites,
  type FollowLine,
  type OrderFollow,
} from "./orderApi";
import { PlaceField, usePlaces, type Where } from "./PlaceField";
import { itemName, useOrderCommand } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** What is chosen instead of what the dialog opened with. */
interface Typed {
  readonly pieces?: string;
  readonly on?: string;
  readonly where?: Where;
  readonly source?: "KEPT" | "STOCK";
}

const inPieces = (pieces: number) =>
  quantityText(quantityOf(amountOf({ units: 1, scale: 0 }) * pieces));

/** Where it went last time: this item first, then any other. */
function lastPlace({ order }: OrderDesk, line: number): Where {
  const deliveries = [
    ...order.lines.filter(({ no }) => no !== line),
    ...order.lines.filter(({ no }) => no === line),
  ].flatMap((one) => one.deliveries);
  const found = deliveries
    .filter(({ place, siteId }) => place || siteId)
    .at(-1);
  return { place: found?.place ?? "", siteId: found?.siteId };
}

/**
 * Some of what waits, on a day. It opens filled in: all that waits, and the
 * first day that is likely. The rest stays as it is.
 */
export function SendDialog({
  desk,
  follow,
  first,
  onClose,
}: {
  readonly desk: OrderDesk;
  readonly follow: OrderFollow;
  /** The item it opens with. */
  readonly first: number;
  readonly onClose: () => void;
}) {
  const t = useTranslations("SalesOrders.send");
  const [line, setLine] = useState(first);
  const waiting = follow.lines.filter(({ waits }) => waits);
  // It may be sent from another page meanwhile.
  const chosen = waiting.find(({ no }) => no === line) ?? waiting[0];
  if (!chosen) return null;
  return (
    <Fields
      key={chosen.no}
      desk={desk}
      line={chosen}
      onClose={onClose}
      items={
        waiting.length > 1 ? (
          <SelectControl
            label={t("item")}
            placeholder={t("item")}
            emptyLabel={t("item")}
            size="compact"
            className="min-h-9"
            value={String(chosen.no)}
            options={waiting.map(({ no, text, unit, waits }) => ({
              value: String(no),
              label: itemName(text),
              detail: `${inPieces(waits!.pieces)} ${unit}`,
            }))}
            onValueChange={(next) => setLine(Number(next))}
          />
        ) : null
      }
    />
  );
}

function Fields({
  desk,
  line: { no, text, unit, productId, make, waits },
  items,
  onClose,
}: {
  readonly desk: OrderDesk;
  readonly line: FollowLine;
  readonly items: ReactNode;
  readonly onClose: () => void;
}) {
  const t = useTranslations("SalesOrders.send");
  const problems = useTranslations("Sales.problems");
  const id = useId();
  const { order, format, rights, who } = desk;
  const name = itemName(text);
  const command = useOrderCommand(`${order.orderId}:send:${no}`, [], name);
  const send = useMutation(orderWrites.send);
  const places = usePlaces(order.customer.customerId);
  const [typed, setTyped] = useState<Typed>({});
  const { pieces: waiting, here } = waits!;

  const product = (make?.productId ?? productId) as
    Id<"finishedGoodsProducts"> | undefined;
  const stock = useQuery_experimental({
    query: orderRefs.stock,
    args:
      product && format.today
        ? { productIds: [product], today: format.today }
        : "skip",
  });
  const seen =
    stock.status === "success" && stock.data.ok ? stock.data.value[0] : null;
  const free = seen?.pieces ?? 0;
  // What is here and kept goes first; only the rest may come from stock.
  const mayUseStock = free > 0 && waiting > here;
  const source = mayUseStock ? (typed.source ?? "KEPT") : "KEPT";

  const said = typed.pieces ?? inPieces(waiting);
  const quantity = readQuantity(said);
  const amount = quantity ? piecesOf(amountOf(quantity)) : 0;
  const on =
    typed.on ??
    (format.today ? firstDayToSend(format.today, here >= waiting) : "");
  const where = typed.where ?? lastPlace(desk, no);
  const goesNow = source === "STOCK" || amount <= here;
  const set = (part: Typed) => {
    command.clear();
    setTyped((now) => ({ ...now, ...part }));
  };

  return (
    <FollowDialog
      title={t("title", { item: name })}
      dirty={Object.keys(typed).length > 0}
      discard={() => setTyped({})}
      command={command}
      send={
        quantity ? t("send", { amount: quantityText(quantity) }) : t("none")
      }
      ready={quantity !== null && on !== ""}
      onClose={onClose}
      onSend={(done) => {
        if (!quantity) return;
        const args = {
          line: no,
          quantity,
          on,
          ...(where.siteId ? { siteId: where.siteId } : {}),
          ...(where.place.trim() ? { place: where.place } : {}),
          ...(source === "STOCK" ? { fromStock: true } : {}),
        };
        void command.run(
          "send",
          [order.revision, args],
          (requestId) =>
            send({
              requestId,
              orderId: order.orderId,
              expectedRevision: order.revision,
              ...args,
            }),
          done,
        );
      }}
    >
      {items}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-2">
        <Named id={`${id}-pieces`} label={t("pieces")}>
          <Input
            id={`${id}-pieces`}
            inputMode="decimal"
            autoComplete="off"
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            aria-invalid={quantity === null || undefined}
            className={cn(LOW_FIELD, "text-right font-semibold tabular-nums")}
            value={said}
            onChange={(event) => set({ pieces: event.target.value })}
          />
        </Named>
        <Named id={`${id}-day`} label={t("day")}>
          <Input
            id={`${id}-day`}
            type="date"
            min={format.today}
            className={cn(LOW_FIELD, "max-sm:px-2")}
            value={on}
            onChange={(event) => set({ on: event.target.value })}
          />
        </Named>
      </div>
      <p className="text-xs text-muted">
        {quantity === null
          ? problems("NOT_A_NUMBER")
          : t("ofWaits", { amount: inPieces(waiting), unit })}
      </p>
      <PlaceField
        places={places}
        value={where}
        label={t("place")}
        onChange={(next) => set({ where: next })}
      />
      {mayUseStock ? (
        <Segmented
          fill
          label={t("source")}
          value={source}
          options={[
            { value: "KEPT", label: t("kept") },
            {
              value: "STOCK",
              label: t(seen?.more ? "stockMore" : "stock", {
                amount: free.toLocaleString("en-US"),
              }),
            },
          ]}
          onValueChange={(next) => set({ source: next })}
        />
      ) : null}
      <p className="text-sm text-muted">
        {source === "STOCK"
          ? t("goesFromStock")
          : goesNow
            ? t("goesNow")
            : rights.has("PLAN")
              ? t("notAllMade")
              : t("planSays", { name: who("PLAN").name })}
      </p>
    </FollowDialog>
  );
}
