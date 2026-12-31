"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SearchField } from "@/components/ui/SearchField";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuery_experimental } from "@/lib/convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { quantityText, satangText } from "../numbers";
import { Lead } from "../parts";
import { orderRefs } from "./orderApi";
import {
  lineOfKnown,
  lineOfProduct,
  newLine,
  type LineDraft,
} from "./orderDraft";
import { itemName } from "./useOrderCommand";

/** So many are shown before somebody types a part of the name. */
const SHOWN = 6;

/**
 * One more item: what this customer had before first, then the products we
 * keep for them, and anything else by its name.
 */
export function AddItem({
  customerId,
  today,
  autoFocus,
  onAdd,
}: {
  /** Missing for a customer who is not saved yet: nothing is known of them. */
  readonly customerId: Id<"customers"> | undefined;
  readonly today: string | undefined;
  readonly autoFocus: boolean;
  readonly onAdd: (line: LineDraft) => void;
}) {
  const t = useTranslations("SalesOrders.add");
  const [text, setText] = useState("");
  const typed = text.trim();
  const known = useQuery_experimental({
    query: orderRefs.known,
    args: customerId && today ? { customerId, today } : "skip",
  });
  const products = useQuery_experimental({
    query: orderRefs.products,
    args: customerId ? { customerId } : "skip",
  });
  const waiting =
    customerId !== undefined &&
    (known.status === "pending" || products.status === "pending");
  const had =
    known.status === "success" && known.data.ok ? known.data.value : [];
  const kept =
    products.status === "success" && products.data.ok
      ? products.data.value.products.filter(
          ({ productId }) => !had.some((one) => one.productId === productId),
        )
      : [];
  const has = (name: string) =>
    name.toLowerCase().includes(typed.toLowerCase());
  const before = had.filter((one) => has(one.text));
  const others = kept.filter(({ name, sku }) => has(name) || has(sku));
  const same = [
    ...before.map((one) => itemName(one.text)),
    ...others.map((one) => one.name),
  ].some((name) => name.toLowerCase() === typed.toLowerCase());
  return (
    <div className="grid gap-3" data-testid="order-add-item">
      <SearchField
        type="text"
        autoFocus={autoFocus}
        label={t(had.length + kept.length > 0 ? "find" : "type")}
        clearLabel={t("clear")}
        value={text}
        onValueChange={setText}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || typed === "" || same) return;
          event.preventDefault();
          onAdd(newLine({ text: typed }));
        }}
      />
      {typed !== "" && !same ? (
        <Button
          type="button"
          variant="outline"
          className="justify-start whitespace-normal"
          onClick={() => onAdd(newLine({ text: typed }))}
        >
          <Plus aria-hidden="true" />
          {t("new", { name: typed })}
        </Button>
      ) : null}
      {waiting ? (
        <div role="status" className="grid gap-2">
          <Skeleton className="h-10 rounded-md" />
          <Skeleton className="h-10 rounded-md" />
        </div>
      ) : (
        <>
          {before.length > 0 ? (
            <section className="grid gap-1">
              <Lead>{t("before")}</Lead>
              <RowList flush>
                {before.slice(0, typed ? undefined : SHOWN).map((item) => (
                  <ListRow
                    key={`${item.productId ?? ""}${item.text}${item.unit}`}
                    onOpen={() => onAdd(lineOfKnown(item))}
                    title={itemName(item.text)}
                    facts={t("last", {
                      quantity: `${quantityText(item.quantity)} ${item.unit}`,
                      number: item.from.number,
                    })}
                    value={satangText(item.paysSatang)}
                    arrow={false}
                  />
                ))}
              </RowList>
            </section>
          ) : null}
          {others.length > 0 ? (
            <section className="grid gap-1">
              <Lead>{t("products")}</Lead>
              <RowList flush>
                {others.slice(0, typed ? undefined : SHOWN).map((product) => (
                  <ListRow
                    key={product.productId}
                    onOpen={() => onAdd(lineOfProduct(product))}
                    title={product.name}
                    facts={product.sku}
                    arrow={false}
                  />
                ))}
              </RowList>
            </section>
          ) : null}
          {typed === "" && (before.length > SHOWN || others.length > SHOWN) ? (
            <p className="text-xs text-muted">{t("more")}</p>
          ) : null}
        </>
      )}
    </div>
  );
}
