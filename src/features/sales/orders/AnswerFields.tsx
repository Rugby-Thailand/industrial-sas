"use client";

import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";
import { Button } from "@/components/ui/button";
import { FormSelect } from "@/components/ui/FormSelect";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/Segmented";
import { Link } from "@/i18n/navigation";
import { useQuery_experimental } from "@/lib/convex/react";
import { canOpenTarget, ROUTES } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  WHOLE_BPS,
  type WholeDiscount,
} from "../../../../convex/model/sales/money";
import { ORDER_LIMITS as LIMITS } from "../../../../convex/model/sales/orders";
import { quantityText, readBps, readQuantity, readSatang } from "../numbers";
import { LOW, LOW_FIELD, Named } from "../parts";
import { queryValue } from "../queryAnswer";
import { orderRefs, type OrderQuestion } from "./orderApi";
import { piecesText } from "./orderModel";
import type { OrderCommand } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** What an answer says besides its choice. */
export interface Given {
  readonly eachSatang?: number;
  readonly discount?: WholeDiscount;
  readonly on?: string;
  readonly days?: { readonly delivery: number; readonly on: string }[];
  readonly productId?: Id<"finishedGoodsProducts">;
  readonly perPallet?: number;
  readonly depositBps?: number;
  /** Why not, for the Price setter. */
  readonly words?: string;
}
interface FieldProps {
  readonly desk: OrderDesk;
  readonly question: OrderQuestion;
  readonly command: OrderCommand;
  readonly give: (given: Given) => void;
}

function Row({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-wrap items-end gap-2">{children}</div>;
}
function Send({
  command,
  disabled,
  onClick,
  children,
}: {
  readonly command: OrderCommand;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  const t = useTranslations("SalesOrders");
  return (
    <Button
      type="button"
      className={LOW}
      disabled={disabled || command.busy}
      pending={command.doing("OTHER")}
      pendingLabel={t("saving")}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}
const onEnter = (run: () => void) => ({
  onKeyDown: (event: React.KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    run();
  },
});

/** Another price each, with the profit it leaves while somebody types. */
export function AnswerPrice({
  desk,
  question,
  command,
  give,
  profitAt,
  autoFocus,
}: FieldProps & {
  readonly profitAt: (
    eachSatang: number,
  ) => { readonly text: string; readonly bad: boolean } | null;
  readonly autoFocus: boolean;
}) {
  const t = useTranslations("SalesOrders.question");
  const id = useId();
  const text = desk.questionDraft(question.key).price ?? "";
  const setText = (price: string) =>
    desk.setQuestionDraft(question.key, (now) => ({ ...now, price }));
  const satang = readSatang(text);
  // Nothing is a price too, for a free sample. Only the Price setter has this field.
  const good = satang !== null && satang >= 0 && satang <= LIMITS.eachSatang;
  const wrong = text.trim() !== "" && !good;
  const profit = good ? profitAt(satang) : null;
  const send = () => (good ? give({ eachSatang: satang }) : undefined);
  return (
    <div className="grid gap-1">
      <Row>
        <Named id={id} label={t("priceEach")} className="w-32">
          <Input
            id={id}
            autoFocus={autoFocus && text === ""}
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={wrong || undefined}
            className={cn(LOW_FIELD, "tabular-nums")}
            value={text}
            onChange={(event) => setText(event.target.value)}
            {...onEnter(send)}
          />
        </Named>
        <Send command={command} disabled={!good} onClick={send}>
          {t("setPrice")}
        </Send>
      </Row>
      {wrong ? (
        <p role="alert" className="text-xs text-danger">
          {t("notAPrice")}
        </p>
      ) : profit ? (
        <p className={cn("text-xs", profit.bad ? "text-danger" : "text-muted")}>
          {profit.text}
        </p>
      ) : null}
    </div>
  );
}

export function AnswerDiscount({ desk, question, command, give }: FieldProps) {
  const t = useTranslations("SalesOrders.question");
  const id = useId();
  const qDraft = desk.questionDraft(question.key);
  const kind = qDraft.discountKind ?? "PERCENT";
  const text = qDraft.discount ?? "";
  const setKind = (discountKind: WholeDiscount["kind"]) =>
    desk.setQuestionDraft(question.key, (now) => ({ ...now, discountKind }));
  const setText = (discount: string) =>
    desk.setQuestionDraft(question.key, (now) => ({ ...now, discount }));
  const value = kind === "PERCENT" ? readBps(text) : readSatang(text);
  const good =
    value !== null && value > 0 && (kind === "AMOUNT" || value < WHOLE_BPS);
  const send = () => (good ? give({ discount: { kind, value } }) : undefined);
  return (
    <Row>
      <Named id={id} label={t("discount")} className="w-28">
        <Input
          id={id}
          autoFocus={text === ""}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={(text.trim() !== "" && !good) || undefined}
          className={cn(LOW_FIELD, "tabular-nums")}
          value={text}
          onChange={(event) => setText(event.target.value)}
          {...onEnter(send)}
        />
      </Named>
      <Segmented
        label={t("discountKind")}
        value={kind}
        onValueChange={setKind}
        options={[
          { value: "PERCENT", label: "%" },
          { value: "AMOUNT", label: t("baht") },
        ]}
      />
      <Send command={command} disabled={!good} onClick={send}>
        {t("setDiscount")}
      </Send>
    </Row>
  );
}

export function AnswerDate({ desk, command, give, question }: FieldProps) {
  const t = useTranslations("SalesOrders.question");
  const id = useId();
  const savedOn = question.answer?.on ?? "";
  const on = desk.questionDraft(question.key).on ?? savedOn;
  const setOn = (next: string) =>
    desk.setQuestionDraft(question.key, (now) => ({ ...now, on: next }));
  return (
    <Row>
      <Named id={id} label={t("possibleOn")} className="w-40">
        <Input
          id={id}
          type="date"
          autoFocus={on === savedOn}
          className={LOW_FIELD}
          value={on}
          onChange={(event) => setOn(event.target.value)}
        />
      </Named>
      <Send command={command} disabled={on === ""} onClick={() => give({ on })}>
        {t("setDay")}
      </Send>
    </Row>
  );
}

/** Another day for some of the deliveries; the others stay. */
export function AnswerDays({ command, give, desk, question }: FieldProps) {
  const t = useTranslations("SalesOrders.question");
  const id = useId();
  const dated = desk.order.lines.flatMap((line) =>
    line.deliveries.flatMap(({ no, quantity, on }) =>
      on ? [{ no, quantity, on, line }] : [],
    ),
  );
  const typed = desk.questionDraft(question.key).days ?? {};
  const days = dated.flatMap(({ no, on }) =>
    typed[no] && typed[no] !== on ? [{ delivery: no, on: typed[no] }] : [],
  );
  return (
    <div className="grid gap-2">
      {dated.map(({ no, quantity, on, line }) => (
        <div key={no} className="flex items-center gap-2">
          <label
            htmlFor={`${id}-${no}`}
            className="min-w-0 flex-1 text-sm wrap-anywhere"
          >
            {t("pieces", {
              quantity: `${quantityText(quantity)} ${line.unit}`,
              item: desk.item(line.no),
            })}
          </label>
          <Input
            id={`${id}-${no}`}
            type="date"
            className={cn(LOW_FIELD, "w-40 shrink-0")}
            value={typed[no] ?? on}
            onChange={(event) => {
              const next = event.target.value;
              desk.setQuestionDraft(question.key, (now) => ({
                ...now,
                days: { ...now.days, [no]: next },
              }));
            }}
          />
        </div>
      ))}
      <Row>
        <Send
          command={command}
          disabled={days.length === 0}
          onClick={() => give({ days })}
        >
          {t("setDays")}
        </Send>
      </Row>
    </div>
  );
}

/** Which product of ours it is, and how many go on a pallet when it is new. */
export function AnswerMake({ command, give, question, desk }: FieldProps) {
  const t = useTranslations("SalesOrders.question");
  const id = useId();
  const mayAdd = canOpenTarget(
    { key: "planner.finishedGoods" },
    useGrantedPermissions(),
  );
  const asksProduct = question.reason === "NO_PRODUCT";
  const answer = useQuery_experimental({
    query: orderRefs.products,
    args: { customerId: desk.order.customer.customerId },
  });
  const found = queryValue(answer) ?? null;
  const products = found?.products ?? [];
  const qDraft = desk.questionDraft(question.key);
  const chosen = qDraft.productId ?? question.answer?.productId ?? "";
  const text = qDraft.perPallet ?? question.answer?.perPallet?.toString() ?? "";
  const setChosen = (productId: string) =>
    desk.setQuestionDraft(question.key, (now) => ({
      ...now,
      productId,
      perPallet: "",
    }));
  const setText = (perPallet: string) =>
    desk.setQuestionDraft(question.key, (now) => ({ ...now, perPallet }));
  // The only one they have is most likely it, and the button still asks.
  const picked =
    chosen || (products.length === 1 ? products[0]!.productId : "");
  const product = products.find(({ productId }) => productId === picked);
  const own = asksProduct ? (product?.perPallet ?? null) : null;
  const read = readQuantity(text);
  const typed =
    read?.scale === 0 && read.units <= LIMITS.perPallet ? read.units : null;
  const perPallet = typed ?? (text.trim() === "" ? own : null);
  const ready = perPallet !== null && (!asksProduct || product !== undefined);
  const send = () =>
    ready
      ? give({
          ...(asksProduct && product ? { productId: product.productId } : {}),
          perPallet,
        })
      : undefined;
  return (
    <div className="grid gap-2">
      {asksProduct ? (
        answer.status !== "pending" && products.length === 0 ? (
          <p className="text-sm text-muted">
            {found
              ? t.rich("noProducts", {
                  goods: (name) =>
                    mayAdd ? (
                      <Link
                        href={ROUTES.finishedGoods}
                        className="text-link underline-offset-2 hover:underline"
                      >
                        {name}
                      </Link>
                    ) : (
                      name
                    ),
                })
              : t("productsNotRead")}
          </p>
        ) : (
          <FormSelect
            label={t("product")}
            placeholder={t("choose")}
            emptyLabel={t("choose")}
            pending={answer.status === "pending"}
            className="min-h-9 py-1.5"
            value={picked}
            onValueChange={setChosen}
            options={products.map(({ productId, name, sku }) => ({
              value: productId,
              label: name,
              detail: sku,
            }))}
          />
        )
      ) : null}
      {asksProduct && products.length === 0 ? null : (
        <Row>
          <Named id={id} label={t("perPallet")} className="w-32">
            <Input
              id={id}
              inputMode="numeric"
              autoComplete="off"
              placeholder={own === null ? undefined : piecesText(own)}
              aria-invalid={(text.trim() !== "" && typed === null) || undefined}
              className={cn(LOW_FIELD, "tabular-nums")}
              value={text}
              onChange={(event) => setText(event.target.value)}
              {...onEnter(send)}
            />
          </Named>
          <Send command={command} disabled={!ready} onClick={send}>
            {t("setMake")}
          </Send>
        </Row>
      )}
      {found?.more ? (
        <p className="text-xs text-muted">{t("moreProducts")}</p>
      ) : null}
    </div>
  );
}
