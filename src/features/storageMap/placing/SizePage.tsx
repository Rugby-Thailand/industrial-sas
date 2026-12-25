"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { palletRefs } from "@/lib/convex/stockApi";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { startSize } from "../../../../convex/model/stock/suggest";
import { useStockTexts } from "../data/useStockTexts";
import type { Board } from "../data/useBoard";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { Chip, ChipGroup } from "../parts/Chips";
import { useGo } from "../parts/useGo";
import { useWords } from "../parts/useWords";
import { NothingHere } from "./NothingHere";
import { inParts } from "../parts/inParts";
import {
  metresOf,
  SizeFields,
  sizeMm,
  type SizeInput,
} from "../parts/SizeFields";
import { MainButton, TaskState, useSaid } from "../parts/TaskParts";
import { useHeldDesk, useParts } from "../parts/useParts";
import { useFirst } from "../parts/useHeld";
import { useSecondSave } from "../parts/useSecondSave";

const same = (a: SizeInput, b: SizeInput) =>
  a.w === b.w && a.d === b.d && a.h === b.h;

/** The size a form starts with: what is known, else what is usual. */
function usualSize(
  board: Board,
  { productId, w, d }: Pick<BoardPallet, "productId" | "w" | "d">,
): SizeInput {
  if (w !== null && d !== null) return metresOf({ w, d });
  return metresOf(startSize(board.products.get(productId) ?? {}));
}

/** Pallets that wait without a size get one, all of them the same. */
export function SizePage({
  all,
}: {
  /** All that wait without a size, whatever is ticked. */
  readonly all: boolean;
}) {
  const t = useTranslations("StockPlacing.size");
  const go = useGo();
  const words = useWords();
  const said = useSaid();
  const { eventText } = useStockTexts();
  const { building, warehouseId, open, setPicked } = useDesk();
  const only = useSecondSave();
  const [typed, setTyped] = useState<SizeInput | null>(null);
  const [tried, setTried] = useState(false);
  const task = useParts(palletRefs.setSize, {
    dirty: typed !== null,
    reset: () => setTyped(null),
  });
  const { board, picked } = useHeldDesk(task.busy);
  const { waiting } = board.unplaced;
  // Not one that comes in later: nobody measured that one.
  const everyone = useFirst(
    all && waiting.length ? new Set<string>(waiting.map(({ id }) => id)) : null,
  );
  const wanted = all ? everyone : picked;
  const pallets = useMemo(
    () =>
      waiting.filter((pallet) => wanted?.has(pallet.id) && pallet.h === null),
    [waiting, wanted],
  );
  const [first] = pallets;
  if (!first)
    return (
      <PanelPage title={t("title")} parent={HOME}>
        <NothingHere title={t("none")} body={t("noneHint")} />
      </PanelPage>
    );
  const usual = usualSize(board, first);
  const size = typed ?? usual;
  const products = new Set(pallets.map((pallet) => pallet.productId));

  function save(then: "back" | "put") {
    setTried(true);
    const measured = sizeMm(size);
    if (!measured) return;
    // Other pallets were ticked too: the page before still needs them all.
    const keep = then === "put" || picked.size > pallets.length;
    task.run(
      inParts(pallets.map((pallet) => pallet.id)).map((palletIds) => ({
        ids: palletIds,
        content: {
          warehouseId,
          buildingId: building.id,
          palletIds,
          ...measured,
        },
      })),
      eventText({
        key: "pallets.measured",
        values: {
          ...said(pallets),
          width: size.w ?? 0,
          depth: size.d ?? 0,
          height: size.h ?? 0,
        },
      }),
      {
        keep,
        ...(then === "put"
          ? {
              then: () => {
                if (all) setPicked(new Set(pallets.map((pallet) => pallet.id)));
                open({ at: "put" }, { replace: true });
              },
            }
          : {}),
      },
    );
  }
  return (
    <PanelPage
      title={t("title")}
      facts={words.line(
        words.pallets(pallets.length),
        products.size === 1
          ? words.product(first.productId)
          : t("products", { count: products.size }),
      )}
      parent={HOME}
      onSubmit={() => save(only.isSecond() ? "back" : "put")}
      foot={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={task.busy}
            onClick={only.press}
          >
            {t("save")}
          </Button>
          <MainButton busy={task.busy}>{t("saveAndPut")}</MainButton>
        </>
      }
    >
      <p className="text-xs leading-4 text-muted">{t("hint")}</p>
      <SizeFields
        value={size}
        onChange={(next) => setTyped(same(next, usual) ? null : next)}
        tried={tried}
        error={task.errorOf("size")}
      />
      <ChipGroup
        title={t("pallets")}
        items={pallets}
        keyOf={(pallet) => pallet.id}
      >
        {(pallet) => (
          <Chip
            name={pallet.code}
            said={words.product(pallet.productId)}
            onOpen={() => go.pallet(pallet.id)}
          />
        )}
      </ChipGroup>
      <TaskState task={task} />
    </PanelPage>
  );
}
