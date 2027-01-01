"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";

import { FormField } from "@/components/ui/FormField";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ORDER_LIMITS as LIMITS } from "../../../../convex/model/sales/orders";
import { Chip, LOW_FIELD } from "../parts";
import type { Problem } from "../priceLine";
import type { Typing } from "../useTyping";
import { AddItem } from "./AddItem";
import { LineEditor } from "./LineEditor";
import {
  isFull,
  ORDER_CAME_BY,
  type LineDraft,
  type OrderCameBy,
  type OrderDraft,
} from "./orderDraft";

/** What the customer ordered, all on one page. */
export function OrderForm({
  draft,
  set,
  typing,
  customerId,
  today,
  failedField,
  children,
}: {
  readonly draft: OrderDraft;
  readonly set: (change: (now: OrderDraft) => OrderDraft) => void;
  readonly typing: Typing<Problem>;
  readonly customerId: Id<"customers"> | undefined;
  readonly today: string | undefined;
  readonly failedField: string | undefined;
  /** The files, and what else belongs under the fields. */
  readonly children?: ReactNode;
}) {
  const t = useTranslations("SalesOrders.form");
  const ways = useTranslations("SalesOrders.cameBy");
  const id = useId();
  const [adds, setAdds] = useState(false);
  const [added, setAdded] = useState<string>();
  const { lines } = draft;
  const setLines = (change: (lines: readonly LineDraft[]) => LineDraft[]) =>
    set((now) => ({ ...now, lines: change(now.lines) }));
  const open = adds || lines.length === 0;
  return (
    <div className="grid gap-3">
      {lines.map((line, index) => (
        <LineEditor
          key={line.id}
          line={line}
          index={index}
          typing={typing}
          failedField={failedField}
          autoFocus={line.id === added}
          onChange={(next) =>
            setLines((now) =>
              now.map((one) => (one.id === line.id ? next : one)),
            )
          }
          onRemove={() => {
            typing.forget();
            setLines((now) => now.filter((one) => one.id !== line.id));
          }}
        />
      ))}
      {open ? (
        <AddItem
          customerId={customerId}
          today={today}
          autoFocus
          onAdd={(line) => {
            setAdded(line.id);
            setAdds(false);
            setLines((now) => [...now, line]);
          }}
        />
      ) : isFull(draft) ? null : (
        <div>
          <Chip onClick={() => setAdds(true)}>
            <Plus aria-hidden="true" />
            {t("addItem")}
          </Chip>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        <FormField
          id={`${id}-po`}
          label={t("poNumber")}
          error={failedField === "poNumber" ? t("checkThis") : undefined}
        >
          {(field) => (
            <Input
              {...field}
              autoComplete="off"
              maxLength={LIMITS.short}
              className={LOW_FIELD}
              value={draft.poNumber}
              onChange={(event) => {
                const poNumber = event.target.value;
                set((now) => ({ ...now, poNumber }));
              }}
            />
          )}
        </FormField>
        <FormSelect
          label={t("cameBy")}
          placeholder={t("notSaid")}
          emptyLabel={t("notSaid")}
          className="min-h-9 py-1.5"
          value={draft.cameBy}
          onValueChange={(cameBy) =>
            set((now) => ({ ...now, cameBy: cameBy as OrderCameBy }))
          }
          options={(draft.cameBy === "LINK"
            ? (["LINK", ...ORDER_CAME_BY] as const)
            : ORDER_CAME_BY
          ).map((value) => ({ value, label: ways(value) }))}
        />
      </div>
      <FormField id={`${id}-said`} label={t("said")}>
        {(field) => (
          <Textarea
            {...field}
            rows={1}
            maxLength={LIMITS.text}
            className={LOW_FIELD}
            value={draft.said}
            onChange={(event) => {
              const said = event.target.value;
              set((now) => ({ ...now, said }));
            }}
          />
        )}
      </FormField>
      {children}
    </div>
  );
}
