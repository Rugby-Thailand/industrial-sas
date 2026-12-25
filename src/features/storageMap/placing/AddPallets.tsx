"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { palletRefs } from "@/lib/convex/stockApi";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import type {
  BoardPallet,
  BoardProduct,
} from "../../../../convex/model/stock/board";
import { roomIn } from "../../../../convex/model/stock/fit";
import { startSize } from "../../../../convex/model/stock/suggest";
import { useStockTexts } from "../data/useStockTexts";
import type { Board } from "../data/useBoard";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { NumberBox } from "../parts/NumberBox";
import { ProductPicker } from "../parts/ProductPicker";
import { useWords } from "../parts/useWords";
import { refusalError } from "./plan";
import { MOST_AT_ONCE } from "../parts/inParts";
import {
  heightMm,
  metresOf,
  SizeFields,
  sizeMm,
  type SizeInput,
} from "../parts/SizeFields";
import { MainButton, TaskState } from "../parts/TaskParts";
import { useParts } from "../parts/useParts";
import { useSecondSave } from "../parts/useSecondSave";
import { usePalletsOf } from "./usePallet";
import { conditionReader } from "./usePlaceChoice";

interface Input {
  readonly productId: string | null;
  readonly lot: string;
  readonly expires: string;
  readonly pallets: number | null;
  /** Null: as many as the product's full pallet has. */
  readonly each: number | null | undefined;
  readonly last: number | null;
  /** Null: the size that is usual for the spot or the product. */
  readonly size: SizeInput | null;
}
const emptyInput = (productId: string | null): Input => ({
  productId,
  lot: "",
  expires: "",
  pallets: 1,
  each: undefined,
  last: null,
  size: null,
});

/** A lot with this code that is in the building already. */
function lotOnBoard(board: Board, productId: string, code: string) {
  const wanted = code.trim().toUpperCase();
  if (!wanted) return undefined;
  const isIt = (pallet: BoardPallet) =>
    pallet.productId === productId && pallet.lot.toUpperCase() === wanted;
  for (const { pallet } of board.stock.pallets.values())
    if (isIt(pallet)) return pallet;
  return board.unplaced.waiting.find(isIt);
}

/** Goods that are here but not in the system yet, as new pallets. */
export function AddPallets({
  start,
  placeId,
}: {
  readonly start?: string | undefined;
  /** The spot they go to. */
  readonly placeId?: string | undefined;
}) {
  const t = useTranslations("StockPlacing.add");
  const id = useId();
  const words = useWords();
  const { errorText, eventText } = useStockTexts();
  const { board, building, warehouseId, today, open, setPicked } = useDesk();
  const palletsOf = usePalletsOf();
  const [input, setInput] = useState(() => emptyInput(start ?? null));
  const [tried, setTried] = useState(false);
  const change = (part: Partial<Input>) => setInput({ ...input, ...part });
  const { lot, expires, pallets } = input;
  const product: BoardProduct | undefined =
    input.productId === null ? undefined : board.products.get(input.productId);
  const spot =
    placeId === undefined ? undefined : board.stock.byId.get(placeId);
  const each =
    input.each === undefined ? (product?.perPallet ?? null) : input.each;
  const size = input.size ?? metresOf(startSize(product ?? {}, spot));
  const task = useParts(palletRefs.addPallets, {
    dirty: JSON.stringify(input) !== JSON.stringify(emptyInput(start ?? null)),
    reset: () => setInput(emptyInput(start ?? null)),
  });

  const known = product ? lotOnBoard(board, product.id, lot) : undefined;
  const dated = product?.shelfLifeDays !== undefined;
  const count =
    pallets !== null && pallets >= 1 && pallets <= MOST_AT_ONCE
      ? pallets
      : null;
  // Its field is only there with more than one pallet.
  const last = count !== null && count > 1 ? input.last : null;
  const lastOk = last === null || (each !== null && last > 0 && last <= each);
  const measured = size.h === null ? undefined : (sizeMm(size) ?? null);
  const errors = {
    product: product ? undefined : t("chooseProduct"),
    lot: dated && !lot.trim() ? errorText("LOT_NEEDED") : undefined,
    expires:
      !dated || known?.expires
        ? undefined
        : !expires
          ? errorText("LOT_DATE_NEEDED")
          : expires < today
            ? errorText("LOT_EXPIRED", { date: expires })
            : undefined,
    each: each === null || each <= 0 ? errorText("PIECES_INVALID") : undefined,
  };
  const shown: Partial<typeof errors> = tried ? errors : {};
  const ready =
    Object.values(errors).every((error) => error === undefined) &&
    count !== null &&
    lastOk &&
    measured !== null;

  // Only what is wrong with the spot itself: they are not made yet.
  const refusal =
    spot && product && measured
      ? roomIn(
          spot,
          [
            {
              id: "",
              code: t("theseShort"),
              productId: product.id,
              w: measured.widthMm,
              d: measured.depthMm,
              h: measured.heightMm,
            },
          ],
          conditionReader(board.products),
        ).refusal
      : undefined;
  const refused =
    refusal && refusal.code !== "PALLET_TOO_HIGH"
      ? refusalError(refusal, spot!.place.code)
      : null;

  function save(then: "wait" | "put") {
    setTried(true);
    if (!ready || !product || count === null || each === null) return;
    const pieces = each * count - (last === null ? 0 : each - last);
    task.run(
      [
        {
          ids: [],
          content: {
            warehouseId,
            buildingId: building.id,
            productId: product.id,
            ...(lot.trim()
              ? {
                  lot: {
                    code: lot.trim(),
                    ...(dated && !known?.expires ? { expiresOn: expires } : {}),
                  },
                }
              : {}),
            pieces,
            piecesPerPallet: each,
            ...(measured ? { size: measured } : {}),
          },
        },
      ],
      eventText({
        key: "pallets.added",
        values: { pallets: count, products: 1, product: product.name },
      }),
      // Too many wait: the new ones are not on the list yet.
      then === "wait" || board.unplaced.truncated
        ? {}
        : {
            then: ({ documentId, historyId }) =>
              void palletsOf(historyId).then((ids) => {
                setPicked(new Set(ids.length ? ids : [documentId]));
                open(
                  { at: "put", ...(spot ? { id: spot.place.id } : {}) },
                  { replace: true },
                );
              }),
          },
    );
  }

  const only = useSecondSave();
  const canPut = heightMm(size.h) !== null && !refusal;
  const wait = t("wait", { count: count ?? 1 });
  return (
    <PanelPage
      title={t("title")}
      facts={spot ? t("for", { spot: spot.place.code }) : undefined}
      parent={spot ? { at: "fill", id: spot.place.id } : HOME}
      onSubmit={() => save(canPut && !only.isSecond() ? "put" : "wait")}
      foot={
        canPut ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={task.busy}
              onClick={only.press}
            >
              {wait}
            </Button>
            <MainButton busy={task.busy}>
              {spot ? t("putOn", { spot: spot.place.code }) : t("chooseSpot")}
            </MainButton>
          </>
        ) : (
          <MainButton busy={task.busy}>{wait}</MainButton>
        )
      }
    >
      <ProductPicker
        label={t("product")}
        value={input.productId}
        onValueChange={(productId) =>
          // Another product comes in other numbers and sizes.
          setInput({ ...input, productId, each: undefined, size: null })
        }
        error={shown.product ?? task.errorOf("productId")}
      />
      {product ? (
        <>
          <div className="grid grid-cols-[1fr_minmax(9.5rem,1fr)] gap-2">
            <FormField
              id={`${id}-lot`}
              label={dated ? t("lot") : t("lotOptional")}
              required={dated}
              error={shown.lot ?? task.errorOf("lot")}
            >
              {(control) => (
                <Input
                  {...control}
                  value={lot}
                  maxLength={24}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="min-h-9 py-1"
                  onChange={(event) => change({ lot: event.target.value })}
                />
              )}
            </FormField>
            {dated ? (
              <FormField
                id={`${id}-expires`}
                label={t("expires")}
                required
                hint={known?.expires ? t("knownLot") : t("asPrinted")}
                error={shown.expires ?? task.errorOf("expiresOn")}
              >
                {(control) => (
                  <Input
                    {...control}
                    type="date"
                    value={known?.expires ?? expires}
                    min={today}
                    disabled={known?.expires !== undefined}
                    className="min-h-9 py-1"
                    onChange={(event) =>
                      change({ expires: event.target.value })
                    }
                  />
                )}
              </FormField>
            ) : null}
          </div>
          <NumberBox
            label={t("pallets")}
            value={pallets}
            min={1}
            max={MOST_AT_ONCE}
            steps
            required
            onChange={(next) => change({ pallets: next })}
            error={
              tried && pallets === null
                ? t("howMany", { most: MOST_AT_ONCE })
                : undefined
            }
          />
          <div className="grid grid-cols-2 gap-2">
            <NumberBox
              label={t("each", { unit: product.unit })}
              value={each}
              whole={countsWhole(product.unit)}
              required
              onChange={(next) => change({ each: next })}
              error={
                shown.each ??
                task.errorOf("piecesPerPallet") ??
                task.errorOf("pieces")
              }
            />
            {(count ?? 1) > 1 ? (
              <NumberBox
                label={t("last")}
                hint={t("lastHint")}
                value={last}
                whole={countsWhole(product.unit)}
                onChange={(next) => change({ last: next })}
                error={lastOk ? undefined : t("lastTooMany")}
              />
            ) : null}
          </div>
          <div className="space-y-1.5">
            <SizeFields
              value={size}
              onChange={(next) => change({ size: next })}
              tried={tried}
              heightOptional
              spot={spot}
              error={task.errorOf("size")}
            />
            <p className="text-xs leading-4 text-muted">{t("heightHint")}</p>
          </div>
          {refused ? (
            <Notice
              tone="warning"
              title={errorText(refused.code, refused.values)}
            />
          ) : null}
          {count !== null && each !== null && lastOk ? (
            <p className="text-sm">
              {t("total", {
                count,
                amount: words.pieces(
                  each * count - (last === null ? 0 : each - last),
                  product.id,
                ),
              })}
            </p>
          ) : null}
        </>
      ) : null}
      <TaskState task={task} />
    </PanelPage>
  );
}
