"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Notice } from "@/components/ui/Notice";
import { palletRefs } from "@/lib/convex/stockApi";
import { NumberBox, useStockTexts } from "@/features/storageKit";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { byLeaving } from "../../../../convex/model/stock/packJobs";
import { CORRECT_REASONS } from "../../../../convex/model/stock/reasons";
import type { PlacedPallet } from "../data/boardStock";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { ReasonChoices } from "../parts/ReasonChoices";
import { TaskFoot } from "../parts/TaskFoot";
import { useWords } from "../parts/useWords";
import { GonePallet } from "./GonePallet";
import { refusalError } from "./plan";
import {
  metresOf,
  sizeInMetres,
  SizeFields,
  sizeMm,
  sizeRefusal,
  type SizeInput,
} from "../parts/SizeFields";
import { Hint, TaskState } from "../parts/TaskParts";
import { useParts } from "../parts/useParts";
import { palletOf, useShares, useSpotsOnMap } from "./usePallet";

interface Input {
  readonly pieces: number | null;
  readonly size: SizeInput;
  readonly reason: string | null;
}
const inputOf = (pallet: BoardPallet): Input => ({
  pieces: pallet.pieces,
  size: metresOf(pallet),
  reason: null,
});
/** The number of pieces or the size was wrong in the system. */
export function CorrectPage({ id }: { readonly id?: string | undefined }) {
  const { board } = useDesk();
  const found = palletOf(board, id);
  // The form keeps the numbers it started with, so it knows what changed.
  return found ? <Correct {...found} /> : <GonePallet />;
}

function Correct({
  pallet: live,
  placed,
}: {
  readonly pallet: BoardPallet;
  readonly placed?: PlacedPallet | undefined;
}) {
  const t = useTranslations("StockPlacing.correct");
  const words = useWords();
  const { errorText, eventText } = useStockTexts();
  const { board, building, warehouseId } = useDesk();
  useSpotsOnMap([live]);
  // As the server does it: of the job that leaves last, the last of them first.
  const [lastJob] = [...useShares(live)]
    .reverse()
    .sort((a, b) => byLeaving(b.deliveryOn, a.deliveryOn));
  const [pallet, setPallet] = useState(live);
  const [input, setInput] = useState(() => inputOf(live));
  const [tried, setTried] = useState(false);
  const start = inputOf(pallet);
  const startOver = () => {
    setPallet(live);
    setInput(inputOf(live));
    setTried(false);
  };
  const recount = input.pieces !== start.pieces;
  const resized = sizeInMetres(input.size) !== sizeInMetres(start.size);
  const dirty = recount || resized || input.reason !== null;
  const task = useParts(palletRefs.correct, { dirty, reset: startOver });
  const changed = live.rev !== pallet.rev && !task.busy;
  if (changed && !dirty) startOver();

  const size = sizeMm(input.size);
  const refusal =
    resized && size && placed ? sizeRefusal(placed.at, pallet, size) : null;
  // Too high is said at the field, with the height of the level.
  const tooLarge =
    refusal && refusal.code !== "PALLET_TOO_HIGH" && placed
      ? refusalError(refusal, placed.at.place.code)
      : null;
  const piecesOk = input.pieces !== null && input.pieces > 0;
  const nothing = !recount && !resized;

  const save = () => {
    setTried(true);
    if (!piecesOk || nothing || !input.reason || refusal || (resized && !size))
      return;
    task.run(
      [
        {
          ids: [pallet.id],
          content: {
            warehouseId,
            buildingId: building.id,
            palletId: pallet.id,
            ...(recount ? { pieces: input.pieces! } : {}),
            ...(resized && size ? { size } : {}),
            reason: input.reason,
            ...(pallet.rev ? { rev: pallet.rev } : {}),
          },
        },
      ],
      eventText(
        recount
          ? {
              key: "pallets.corrected",
              values: {
                pallet: pallet.code,
                from: pallet.pieces,
                to: input.pieces!,
                unit: words.unitOf([pallet.productId]),
              },
            }
          : {
              key: "pallets.resized",
              values: {
                pallet: pallet.code,
                sizeFrom: sizeInMetres(start.size),
                sizeTo: sizeInMetres(input.size),
              },
            },
      ),
    );
  };
  const unit = board.products.get(pallet.productId)?.unit;
  return (
    <PanelPage
      title={t("title", { pallet: pallet.code })}
      facts={words.line(words.product(pallet.productId), placed?.at.place.code)}
      parent={{ at: "pallet", id: pallet.id }}
      onSubmit={save}
      foot={<TaskFoot task={task} label={t("save")} />}
    >
      {changed ? (
        <Hint
          text={t("changed", { pallet: pallet.code })}
          action={t("startOver")}
          onAction={startOver}
        />
      ) : null}
      <NumberBox
        label={t("pieces")}
        value={input.pieces}
        whole={countsWhole(unit ?? "")}
        {...(unit ? { unit } : {})}
        onChange={(pieces) => setInput({ ...input, pieces })}
        error={
          tried && !piecesOk
            ? errorText("PIECES_INVALID")
            : task.errorOf("pieces")
        }
      />
      {lastJob && recount ? (
        <p className="text-xs leading-4 text-muted">
          {t("lastJob", { job: lastJob.number })}
        </p>
      ) : null}
      <SizeFields
        value={input.size}
        onChange={(next) => setInput({ ...input, size: next })}
        tried={tried && resized}
        spot={resized ? placed?.at : undefined}
        error={
          tooLarge
            ? errorText(tooLarge.code, tooLarge.values)
            : task.errorOf("size")
        }
      />
      <ReasonChoices
        label={t("reason")}
        reasons={CORRECT_REASONS}
        value={input.reason}
        onValueChange={(reason) => setInput({ ...input, reason })}
        error={
          tried && !nothing && !input.reason
            ? errorText("REASON_NEEDED")
            : task.errorOf("reason")
        }
      />
      {tried && nothing ? (
        <Notice
          tone="warning"
          title={errorText("NOTHING_CHANGED")}
          role="alert"
        />
      ) : null}
      <TaskState task={task} />
    </PanelPage>
  );
}
