"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/Notice";
import { lotRefs } from "@/lib/convex/stockApi";
import { MAX_LOT } from "../../../../convex/model/stock/receiving";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { DayField, PAIR, TextLine } from "../parts/fields";
import { inParts } from "../parts/inParts";
import { lotHere, lotOnBoard, oneLot } from "../parts/lotHere";
import { Group } from "../parts/Group";
import { PalletRow } from "../parts/PalletRow";
import { TaskFoot } from "../parts/TaskFoot";
import { TaskState } from "../parts/TaskParts";
import { useHeldDesk, useParts } from "../parts/useParts";
import { useRights } from "../parts/useRights";
import { useWords } from "../parts/useWords";
import { NothingHere } from "./NothingHere";
import { NoneTicked, usePicked, usePickedFacts } from "./picked";
import { useSpotsOnMap } from "./usePallet";

/** The ticked pallets came without a lot, or got the wrong one. */
export function SetLotPage({
  productId: listed,
}: {
  /** Lists what this product has without a lot, to tick it here. */
  readonly productId?: string | undefined;
}) {
  const t = useTranslations("StockPlacing.setLot");
  const fields = useTranslations("StockPlacing.add");
  const words = useWords();
  const rights = useRights();
  const { errorText, eventText } = useStockTexts();
  const { building, warehouseId, today, setPicked, open } = useDesk();
  /** Null: what these pallets have now. */
  const [code, setCode] = useState<string | null>(null);
  const [day, setDay] = useState("");
  const [tried, setTried] = useState(false);
  const task = useParts(lotRefs.give, {
    dirty: code !== null || day !== "",
    reset: () => {
      setCode(null);
      setDay("");
      setTried(false);
    },
  });
  const { board, picked } = useHeldDesk(task.busy);
  const all = usePicked(board, picked);
  const without = useMemo(
    () => (listed ? lotHere(board, { productId: listed, lot: "" }) : []),
    [board, listed],
  );
  // Only what the list shows: another tick may be older, or somebody gave
  // that pallet a lot meanwhile.
  const ticked = useMemo(() => {
    if (!listed) return all;
    const shown = new Set(without.map(({ id }) => id));
    return all.filter(({ id }) => shown.has(id));
  }, [all, listed, without]);
  const one = oneLot(ticked);
  const lot = useMemo(() => (one ? lotHere(board, one) : []), [board, one]);
  const more = lot.length - ticked.length;
  const every = without.every(({ id }) => picked.has(id));
  useSpotsOnMap(ticked);
  const factsOf = usePickedFacts();
  const productId = ticked[0]?.productId ?? without[0]?.productId;
  if (!productId) return <NoneTicked title={t("titleNone")} />;
  if (ticked.some((pallet) => pallet.productId !== productId))
    return (
      <PanelPage title={t("titleNone")} parent={HOME}>
        <NothingHere
          title={t("different")}
          body={t("differentHint")}
          way="toStock"
        />
      </PanelPage>
    );

  const product = board.products.get(productId);
  const dated = product?.shelfLifeDays !== undefined;
  const typed = (code ?? one?.lot ?? "").trim();
  const known = lotOnBoard(board, productId, typed)?.expires;
  const expires = known ?? day;
  const late = dated && expires !== "" && expires < today;
  const errors = {
    lot: typed ? undefined : errorText("LOT_MISSING"),
    expires: !dated || expires ? undefined : errorText("LOT_DATE_NEEDED"),
  };
  const shown: Partial<typeof errors> = tried ? errors : {};
  const save = () => {
    setTried(true);
    if (errors.lot || errors.expires) return;
    // The first part makes the lot, with the day its oldest pallet came.
    const oldest = [...ticked].sort((a, b) => a.since - b.since);
    task.run(
      inParts(oldest.map(({ id }) => id)).map((palletIds) => ({
        ids: palletIds,
        content: {
          warehouseId,
          buildingId: building.id,
          palletIds,
          lot: {
            code: typed,
            ...(dated && !known ? { expiresOn: day } : {}),
          },
        },
      })),
      eventText({
        key: "pallets.lotSet",
        values: {
          pallets: ticked.length,
          product: product?.name ?? "",
          lot: typed,
        },
      }),
    );
  };
  return (
    <PanelPage
      title={
        ticked.length ? t("title", { count: ticked.length }) : t("titleNone")
      }
      facts={ticked.length ? factsOf(ticked) : words.product(productId)}
      parent={HOME}
      onSubmit={save}
      foot={
        <TaskFoot
          task={task}
          label={t("save")}
          disabled={ticked.length === 0}
        />
      }
    >
      <p className="text-sm text-muted">
        {t(without.length > 1 ? "pickHint" : "hint")}
      </p>
      {without.length > 1 ? (
        <Group
          title={t("without")}
          items={without}
          keyOf={({ id }) => id}
          first={5}
          actions={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={task.busy}
              onClick={() =>
                setPicked(
                  new Set(every ? [] : without.map((pallet) => pallet.id)),
                )
              }
            >
              {t(every ? "pickNone" : "pickAll")}
            </Button>
          }
        >
          {(pallet) => (
            <PalletRow
              pallet={pallet}
              place
              checked={picked.has(pallet.id)}
              disabled={task.busy}
              onCheckedChange={(on) => {
                const next = new Set(picked);
                if (on) next.add(pallet.id);
                else next.delete(pallet.id);
                setPicked(next);
              }}
            />
          )}
        </Group>
      ) : null}
      {one && more > 0 ? (
        <Notice
          title={t("more", { lot: one.lot, count: more })}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={task.busy}
              onClick={() => setPicked(new Set(lot.map(({ id }) => id)))}
            >
              {t("pickMore")}
            </Button>
          }
        />
      ) : null}
      <div className={PAIR}>
        <TextLine
          label={fields("lot")}
          value={code ?? one?.lot ?? ""}
          maxLength={MAX_LOT}
          code
          onValueChange={setCode}
          error={shown.lot ?? task.errorOf("lot")}
        />
        {dated ? (
          known ? (
            <FormField
              id="set-lot-expires"
              label={fields("expires")}
              hint={fields("knownLot")}
              error={task.errorOf("expiresOn")}
              className="min-w-0"
            >
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={known}
                  disabled
                  readOnly
                  className="min-h-9 py-1"
                />
              )}
            </FormField>
          ) : (
            <DayField
              label={fields("expires")}
              value={day}
              onValueChange={setDay}
              hint={fields("asPrinted")}
              error={shown.expires ?? task.errorOf("expiresOn")}
            />
          )
        ) : null}
      </div>
      {dated ? null : (
        <Notice
          title={t("noDates", { product: words.product(productId) })}
          action={
            rights.places ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => open({ at: "productSettings", id: productId })}
              >
                {t("settings")}
              </Button>
            ) : undefined
          }
        />
      )}
      {late ? <Notice tone="warning" title={t("late")} /> : null}
      <TaskState task={task} />
    </PanelPage>
  );
}
