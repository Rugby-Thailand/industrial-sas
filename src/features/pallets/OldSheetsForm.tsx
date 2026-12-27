"use client";

import { Pencil } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { useNavigationDraft } from "@/components/navigation/navigationDraft";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { SelectControl } from "@/components/ui/SelectControl";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { TextLink } from "@/components/ui/TextLink";
import { CustomerPicker } from "@/features/customers";
import {
  DayField,
  NumberBox,
  ProductPicker,
  type StockCommand,
} from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import type { oldSheetRefs, OldSheet, OldSheets } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import {
  amountOk,
  countsWhole,
  MOST_ON_PALLET,
} from "../../../convex/model/stock/amounts";
import type { BoardProduct } from "../../../convex/model/stock/board";
import { piecesOnSheet } from "../../../convex/model/stock/oldSheets";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { ChooseOne } from "./ChooseOne";
import {
  agreed,
  answersOf,
  NOTHING_CHOSEN,
  readSheets,
  type Asked,
  type SheetsDraft,
  type SheetsQuestion,
} from "./oldSheetsRead";
import { IsItThis } from "./IsItThis";
import { paintOf } from "./paintOf";
import { PalletMini } from "./PalletMini";
import { SheetMark } from "./SheetMark";
import { SheetsFacts } from "./SheetsFacts";
import { useDayWords } from "./useDayWords";

/**
 * All sheets of a job that are here, what they say, and one tap that makes
 * them pallets. It asks only what the sheets do not say, or say in two ways.
 */
export function OldSheetsForm({
  warehouseId,
  page,
  products,
  convert,
  onDone,
}: {
  readonly warehouseId: string;
  readonly page: OldSheets;
  readonly products: ReadonlyMap<string, BoardProduct>;
  readonly convert: StockCommand<typeof oldSheetRefs.convert>;
  /** Gets the pallets in the order of the spots. */
  readonly onDone: (palletIds: readonly string[]) => void;
}) {
  const t = useTranslations("PalletsFloor.sheets");
  const format = useFormatter();
  const { full } = useDayWords();
  const mayReadCustomers = useCan("customers", "read");
  const [draft, setDraft] = useState(NOTHING_CHOSEN);
  const [missing, setMissing] = useState<SheetsQuestion>();
  // The pickers open by themselves only when the sheets name nothing known.
  const [correcting, setCorrecting] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const { busy, failure } = convert;
  useNavigationDraft({
    dirty: draft !== NOTHING_CHOSEN,
    pending: busy,
    discard: () => setDraft(NOTHING_CHOSEN),
  });

  const { sheets, gone, buildings } = page;
  const read = readSheets(sheets, products);
  const answers = answersOf(page, read, draft, products);
  const { product, day, here, ordered, orderedChoices } = answers;
  const unit = product?.unit ?? "";
  const amount = (pieces: number) =>
    `${format.number(pieces)} ${unit || t("unit")}`;
  const set = (part: Partial<SheetsDraft>) => {
    setDraft((before) => ({ ...before, ...part }));
    setMissing(undefined);
    convert.clear();
  };
  const errorOf = (question: SheetsQuestion) =>
    missing === question
      ? t(`needs.${question}`)
      : failure?.field === question
        ? failure.message
        : undefined;
  /** What only some of the sheets say is shown with how many those are. */
  const from = (count: number) =>
    count < sheets.length ? t("onSheets", { count }) : null;

  const saidCustomer = read.customers.said.find(
    ({ id }) => id === answers.customer,
  );
  const sameCustomer = agreed(read.customers);
  const sameProduct = agreed(read.products);
  const sameDay = agreed(read.days);
  // The sheets name some, and differ: these are what is offered first.
  const [customers, items] = [read.customers.said, read.products.said];
  const customersDiffer = !sameCustomer && customers.length > 0;
  const itemsDiffer = !sameProduct && items.length > 0;
  const findsCustomer = correcting || !customers.length;
  const findsItem = correcting || !items.length;
  // Without the right to see customers, only one of the sheets can be taken.
  const stuck = !mayReadCustomers && !customers.length;
  const oneTotal = sheets.length === 1 && !gone.sheets && sheets[0]!.quantity;

  function submit() {
    const [first] = answers.missing;
    if (first) {
      setMissing(first);
      form.current
        ?.querySelector(`[data-ask="${first}"]`)
        ?.querySelector<HTMLElement>("[data-empty] input, input, button")
        ?.focus();
      return;
    }
    if (!answers.customer || !product || !day || ordered === undefined) return;
    convert.run(
      {
        warehouseId,
        number: page.number,
        sheets: sheets.map((sheet) => {
          const typed =
            piecesOnSheet(sheet, unit) === null
              ? answers.pieces.get(sheet.id)
              : null;
          return {
            id: sheet.id,
            version: sheet.version,
            ...(typed ? { pieces: typed } : {}),
          };
        }),
        customerId: answers.customer,
        productId: product.id,
        deliveryOn: day,
        ordered,
        ...(answers.buildingId ? { buildingId: answers.buildingId } : {}),
      },
      ({ palletIds = [] }) => {
        // They are saved now, so nobody is asked whether to throw them away.
        setDraft(NOTHING_CHOSEN);
        onDone(palletIds);
      },
    );
  }

  const said = <Value,>(
    { said: options }: Asked<Value>,
    nameOf: (value: Value) => string,
  ) =>
    options.map(({ id, value, sheets: count }) => ({
      value: id,
      title: nameOf(value),
      facts: t("onSheets", { count }),
    }));
  const facts = [
    [
      sameDay &&
        [t("leaves", { day: full(sameDay.value) }), from(sameDay.sheets)]
          .filter(Boolean)
          .join(" "),
      ordered !== undefined && orderedChoices.length === 1 && amount(ordered),
    ]
      .filter(Boolean)
      .join(" · "),
  ].filter(Boolean);

  return (
    <form
      ref={form}
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {customers.length || items.length || facts.length ? (
        <SheetsFacts
          customer={correcting ? null : (sameCustomer?.value ?? null)}
          product={correcting ? null : (sameProduct?.value.name ?? null)}
          facts={facts}
        >
          {(customers.length || items.length) && !correcting ? (
            <IconButton
              label={t("correct")}
              disabled={busy}
              onClick={() => setCorrecting(true)}
            >
              <Pencil aria-hidden="true" />
            </IconButton>
          ) : null}
        </SheetsFacts>
      ) : null}
      {gone.sheets ? (
        <p className="text-sm text-muted">
          {gone.pieces === null
            ? t("gone", { sheets: gone.sheets })
            : t("goneWith", {
                sheets: gone.sheets,
                pieces: amount(gone.pieces),
              })}
        </p>
      ) : null}

      {customersDiffer || findsCustomer ? (
        <Ask question="customerId" texts={read.customers.unknown}>
          {customersDiffer ? (
            <ChooseOne
              label={t("ask.customerId")}
              value={answers.customer}
              options={said(read.customers, ({ name }) => name)}
              error={errorOf("customerId")}
              disabled={busy}
              onValueChange={(customerId) => set({ customerId })}
            />
          ) : null}
          {findsCustomer && mayReadCustomers ? (
            <div>
              <CustomerPicker
                label={t(customersDiffer ? "findCustomer" : "ask.customerId")}
                value={answers.customer ?? ""}
                unlinkedLabel={t("choose")}
                searchPlaceholder={t("findCustomer")}
                disabled={busy}
                onChange={(customerId) => set({ customerId })}
              />
              <ErrorNotice
                message={
                  customersDiffer ? null : (errorOf("customerId") ?? null)
                }
              />
            </div>
          ) : null}
          {stuck ? <Notice tone="warning" title={t("askOffice")} /> : null}
        </Ask>
      ) : null}
      {itemsDiffer || findsItem ? (
        <Ask question="productId" texts={read.products.unknown}>
          {itemsDiffer ? (
            <ChooseOne
              label={t("ask.productId")}
              value={product?.id}
              options={said(read.products, ({ name }) => name)}
              error={errorOf("productId")}
              disabled={busy}
              onValueChange={(productId) => set({ productId })}
            />
          ) : null}
          {read.products.offered
            .filter(({ id }) => id !== product?.id)
            .map((offer) => (
              <IsItThis
                key={offer.id}
                product={offer}
                disabled={busy}
                onYes={() => set({ productId: offer.id })}
              />
            ))}
          {findsItem ? (
            <ProductPicker
              label={t(itemsDiffer ? "findProduct" : "ask.productId")}
              products={products}
              loading={false}
              value={product?.id ?? null}
              only={({ inactive }) => !inactive}
              error={itemsDiffer ? undefined : errorOf("productId")}
              disabled={busy}
              onValueChange={(productId) => set({ productId })}
              missing={
                <TextLink href={`${ROUTES.finishedGoods}/new`}>
                  {t("addProduct")}
                </TextLink>
              }
            />
          ) : null}
        </Ask>
      ) : null}
      {sameDay ? null : (
        <Ask question="deliveryOn">
          {read.days.said.length ? (
            <ChooseOne
              label={t("ask.deliveryOn")}
              value={day}
              options={said(read.days, full)}
              error={errorOf("deliveryOn")}
              disabled={busy}
              onValueChange={(deliveryOn) => set({ deliveryOn })}
            />
          ) : (
            <DayField
              label={t("ask.deliveryOn")}
              hint={t("notSaid")}
              value={draft.deliveryOn ?? ""}
              error={errorOf("deliveryOn")}
              onValueChange={(deliveryOn) => set({ deliveryOn })}
            />
          )}
        </Ask>
      )}
      {answers.buildingId === null || buildings.length === 1 ? null : (
        <Ask question="buildingId">
          <p className="text-base font-semibold">{t("ask.buildingId")}</p>
          <SelectControl
            label={t("ask.buildingId")}
            value={answers.buildingId ?? ""}
            options={buildings.map(({ id, name }) => ({
              value: id,
              label: name,
            }))}
            placeholder={t("choose")}
            emptyLabel={t("choose")}
            disabled={busy}
            invalid={errorOf("buildingId") !== undefined}
            onValueChange={(buildingId) => {
              if (buildingId) set({ buildingId });
            }}
          />
          <ErrorNotice message={errorOf("buildingId") ?? null} />
        </Ask>
      )}

      <Ask question="pieces">
        <ul aria-label={t("list")} className="divide-y divide-border">
          {sheets.map((sheet) => (
            <SheetRow
              key={sheet.id}
              sheet={sheet}
              building={
                new Set(sheets.map(({ buildingId }) => buildingId)).size > 1
                  ? buildings.find(({ id }) => id === sheet.buildingId)?.name
                  : undefined
              }
              paint={paintOf(saidCustomer?.value ?? null)}
              unit={unit}
              amount={amount}
              typed={draft.pieces[sheet.id] ?? null}
              error={
                answers.pieces.get(sheet.id) === null
                  ? errorOf("pieces")
                  : undefined
              }
              disabled={busy}
              onPieces={(pieces) =>
                set({ pieces: { ...draft.pieces, [sheet.id]: pieces } })
              }
            />
          ))}
        </ul>
        <FillEmpty
          answers={answers.pieces}
          draft={draft.pieces}
          total={
            oneTotal && amountOk(oneTotal, unit, MOST_ON_PALLET)
              ? oneTotal
              : undefined
          }
          amount={amount}
          disabled={busy}
          onPieces={(pieces) => set({ pieces })}
        />
      </Ask>

      {here !== null && orderedChoices.length > 1 ? (
        <Ask question="ordered">
          <ChooseOne
            label={t("ask.ordered")}
            value={ordered === undefined ? undefined : String(ordered)}
            options={orderedChoices.map((choice) => ({
              value: String(choice),
              title: amount(choice),
              facts:
                choice > here
                  ? t("stillToMake", {
                      pieces: amount(roundPieces(choice - here)),
                    })
                  : t("complete"),
            }))}
            error={errorOf("ordered")}
            disabled={busy}
            onValueChange={(choice) => set({ ordered: Number(choice) })}
          />
        </Ask>
      ) : null}

      <StickyActionBar placement="responsive">
        <ErrorNotice
          message={
            failure && !(failure.field && failure.field in ASKED)
              ? failure.message
              : null
          }
        />
        <p className="mb-2 text-center text-base text-balance">
          {t("oneLine", { count: sheets.length })}
        </p>
        <Button
          type="submit"
          className="h-14 w-full text-lg"
          pending={busy}
          disabled={stuck}
        >
          {t("convert", { count: sheets.length })}
        </Button>
      </StickyActionBar>
    </form>
  );
}

/** The fields that show what the server says of them. */
const ASKED: Readonly<Record<SheetsQuestion, true>> = {
  customerId: true,
  productId: true,
  deliveryOn: true,
  buildingId: true,
  pieces: true,
  ordered: true,
};

/** One question, and what the sheets say that the app does not know. */
function Ask({
  question,
  texts = [],
  children,
}: {
  /** Found by it when it is the first one without an answer. */
  readonly question: SheetsQuestion;
  readonly texts?: readonly string[];
  readonly children: ReactNode;
}) {
  const t = useTranslations("PalletsFloor.sheets");
  return (
    <div data-ask={question} className="min-w-0 space-y-2">
      {children}
      {texts.map((text) => (
        <SheetMark key={text} text={t("sheetSays", { text })} />
      ))}
    </div>
  );
}

/** One sheet: where its pallet stands, and how many are on it. */
function SheetRow({
  sheet,
  building,
  paint,
  unit,
  amount,
  typed,
  error,
  disabled,
  onPieces,
}: {
  readonly sheet: OldSheet;
  /** Said where the sheets are in several. */
  readonly building: string | undefined;
  readonly paint: string | undefined;
  readonly unit: string;
  readonly amount: (pieces: number) => string;
  readonly typed: number | null;
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly onPieces: (pieces: number | null) => void;
}) {
  const t = useTranslations("PalletsFloor.sheets");
  const said = piecesOnSheet(sheet, unit);
  const place = sheet.spot || sheet.place;
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
      <PalletMini paint={paint} />
      <span className="min-w-0 flex-1">
        <span
          className={
            place
              ? "block text-xl leading-tight font-bold wrap-anywhere tabular-nums"
              : "block text-base text-muted"
          }
        >
          {place || t("noPlace")}
        </span>
        {building ? (
          <span className="block text-sm text-muted">{building}</span>
        ) : null}
      </span>
      {said === null ? (
        <span
          className="w-32 space-y-1"
          {...(typed === null ? { "data-empty": "" } : {})}
        >
          <NumberBox
            labelHidden
            label={t("piecesAt", { place: place || t("noPlace") })}
            value={typed}
            unit={unit || t("unit")}
            whole={countsWhole(unit)}
            min={countsWhole(unit) ? 1 : 0.001}
            max={MOST_ON_PALLET}
            error={error}
            disabled={disabled}
            onChange={onPieces}
          />
          <SheetMark
            text={
              sheet.factoryQuantity
                ? t("sheetSays", { text: amount(sheet.factoryQuantity) })
                : undefined
            }
          />
        </span>
      ) : (
        <span className="text-base font-medium tabular-nums">
          {amount(said)}
        </span>
      )}
    </li>
  );
}

/** One tap for every sheet that does not say its pieces. */
function FillEmpty({
  answers,
  draft,
  total,
  amount,
  disabled,
  onPieces,
}: {
  readonly answers: ReadonlyMap<string, number | null>;
  readonly draft: SheetsDraft["pieces"];
  /** Of a job with this one sheet. */
  readonly total: number | undefined;
  readonly amount: (pieces: number) => string;
  readonly disabled: boolean;
  readonly onPieces: (pieces: SheetsDraft["pieces"]) => void;
}) {
  const t = useTranslations("PalletsFloor.sheets");
  const empty = [...answers].flatMap(([id, pieces]) =>
    pieces === null ? [id] : [],
  );
  const typed = Object.keys(draft)
    .map((id) => answers.get(id))
    .find((pieces) => pieces);
  const pieces = typed ?? total;
  return empty.length && pieces ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled}
      onClick={() =>
        onPieces({
          ...draft,
          ...Object.fromEntries(empty.map((id) => [id, pieces])),
        })
      }
    >
      {t(typed ? "sameForAll" : "useTotal", { pieces: amount(pieces) })}
    </Button>
  ) : null;
}
