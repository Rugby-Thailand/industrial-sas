"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { FormSelect } from "@/components/ui/FormSelect";
import { useCan } from "@/hooks/useCan";
import { palletRefs } from "@/lib/convex/stockApi";
import { NumberBox, useStockTexts } from "@/features/storageKit";
import { countsWhole } from "../../../../convex/model/stock/amounts";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { allAbove } from "../../../../convex/model/stock/fit";
import type { PlacedPallet } from "../data/boardStock";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Choices } from "../parts/Choices";
import { TaskFoot } from "../parts/TaskFoot";
import { useWords } from "../parts/useWords";
import { GonePallet } from "./GonePallet";
import { noOutInput, outContent, OutFields, type OutInput } from "./OutFields";
import { heightMm } from "../parts/SizeFields";
import { TaskState } from "../parts/TaskParts";
import { useHeldDesk, useParts } from "../parts/useParts";
import { palletOf, usePalletsOf, useSpotsOnMap } from "./usePallet";

type To = "NEW" | "PALLET" | "OUT";
/** A lot can have thousands of pallets; the near and small ones are enough. */
const MOST_OTHERS = 40;

/** Pieces come off a pallet: onto a new one, onto another one, or out. */
export function PiecesPage({
  id,
  onlyOut = false,
}: {
  readonly id?: string | undefined;
  /** A pallet of a job is not split or put together with another. */
  readonly onlyOut?: boolean;
}) {
  const { board } = useDesk();
  const found = palletOf(board, id);
  const [kept, setKept] = useState(found);
  // An emptied pallet is gone before the page has closed.
  if (found && found.pallet !== kept?.pallet) setKept(found);
  return kept ? (
    <Pieces {...kept} here={!!found} onlyOut={onlyOut} />
  ) : (
    <GonePallet />
  );
}

function Pieces({
  pallet,
  placed,
  here,
  onlyOut,
}: {
  readonly pallet: BoardPallet;
  readonly placed?: PlacedPallet | undefined;
  /** It is still in the building. */
  readonly here: boolean;
  readonly onlyOut: boolean;
}) {
  const t = useTranslations("StockPlacing.pieces");
  const words = useWords();
  const { errorText, eventText } = useStockTexts();
  const { building, warehouseId, open } = useDesk();
  const mayTakeOut = useCan("stock", "approveStock");
  const palletsOf = usePalletsOf();
  useSpotsOnMap([pallet]);
  const [pieces, setPieces] = useState<number | null>(null);
  const [to, setTo] = useState<To>(onlyOut ? "OUT" : "NEW");
  const [target, setTarget] = useState("");
  const [height, setHeight] = useState<number | null>(null);
  const [out, setOut] = useState<OutInput | null>(null);
  const [tried, setTried] = useState(false);
  const task = useParts(palletRefs.takePieces, {
    dirty: pieces !== null || height !== null || target !== "" || out !== null,
    reset: () => {
      setPieces(null);
      setHeight(null);
      setTarget("");
      setOut(null);
    },
  });
  const { board } = useHeldDesk(task.busy);
  const product = board.products.get(pallet.productId);
  const others = useMemo(
    () =>
      [...board.stock.pallets.values()]
        .filter(
          ({ pallet: other, seat, at }) =>
            other.id !== pallet.id &&
            other.productId === pallet.productId &&
            other.lot === pallet.lot &&
            other.hold === pallet.hold &&
            !other.shipmentId &&
            // The pieces of a job stay together, and no others come to them.
            !other.ofJob &&
            seat.state === "stored" &&
            !seat.move &&
            !at.counting,
        )
        .sort(
          (a, b) =>
            Number(b.at === placed?.at) - Number(a.at === placed?.at) ||
            a.pallet.pieces - b.pallet.pieces,
        )
        .slice(0, MOST_OTHERS),
    [board.stock.pallets, pallet, placed],
  );
  if (!here && !task.busy) return <GonePallet />;

  const { code } = pallet;
  const outInput = out ?? noOutInput(null, product?.supplier);
  const left = pieces === null ? null : pallet.pieces - pieces;
  const top = placed && allAbove(placed.at, placed.seat).at(-1)?.pallet.code;
  const wrongPieces =
    pieces === null || pieces <= 0
      ? tried
        ? errorText("PIECES_INVALID")
        : undefined
      : left! < 0
        ? errorText("NOT_ENOUGH_PIECES", {
            pallet: code,
            pieces: pallet.pieces,
          })
        : left === 0 && to === "NEW"
          ? t("nothingLeft")
          : left === 0 && top
            ? t("onTop", { pallet: top })
            : undefined;
  const heightWrong = height !== null && heightMm(height) === null;
  const chosen = others.some(({ pallet: other }) => other.id === target)
    ? target
    : "";

  const save = () => {
    setTried(true);
    if (pieces === null || pieces <= 0 || wrongPieces) return;
    if (to === "NEW" && heightWrong) return;
    if (to === "PALLET" && !chosen) return;
    if (to === "OUT" && outInput.reason === null) return;
    const mm = heightMm(height);
    const values = {
      pallet: code,
      pieces,
      unit: product?.unit ?? "",
      product: product?.name ?? "",
    };
    task.run(
      [
        {
          ids: [pallet.id],
          content: {
            warehouseId,
            buildingId: building.id,
            palletId: pallet.id,
            pieces,
            to:
              to === "NEW"
                ? { kind: "NEW", ...(mm === null ? {} : { heightMm: mm }) }
                : to === "PALLET"
                  ? { kind: "PALLET", palletId: chosen }
                  : { kind: "OUT", ...outContent(outInput) },
            ...(pallet.rev ? { rev: pallet.rev } : {}),
          },
        },
      ],
      to === "NEW"
        ? t("splitDone", { pallet: code })
        : to === "OUT"
          ? eventText({ key: "pallets.piecesOut", values })
          : eventText({
              key: "pallets.merged",
              values: {
                ...values,
                to:
                  others.find((other) => other.pallet.id === chosen)?.pallet
                    .code ?? "",
              },
            }),
      // Too many wait: the new one is not on the list yet.
      to === "NEW" && !board.unplaced.truncated
        ? {
            // The new one needs its label, a size and a spot.
            then: ({ historyId }) =>
              void palletsOf(historyId).then((ids) =>
                open(
                  {
                    at: "pallet",
                    id: ids.find((one) => one !== pallet.id) ?? pallet.id,
                  },
                  { replace: true },
                ),
              ),
          }
        : {},
    );
  };
  return (
    <PanelPage
      title={t(onlyOut ? "titleOut" : "title", { pallet: code })}
      facts={words.line(
        words.product(pallet.productId),
        words.pieces(pallet.pieces, pallet.productId),
        placed?.at.place.code,
      )}
      parent={{ at: "pallet", id: pallet.id }}
      onSubmit={save}
      foot={
        <TaskFoot task={task} danger={to === "OUT"} label={t(`save.${to}`)} />
      }
    >
      <NumberBox
        label={t(onlyOut ? "piecesOut" : "pieces")}
        hint={t("of", {
          amount: words.pieces(pallet.pieces, pallet.productId),
        })}
        value={pieces}
        whole={countsWhole(product?.unit ?? "")}
        onChange={setPieces}
        error={wrongPieces ?? task.errorOf("pieces")}
      />
      {onlyOut ? null : (
        <Choices<To>
          label={t("where")}
          value={to}
          onValueChange={setTo}
          options={[
            { value: "NEW", label: t("to.NEW"), help: t("help.NEW") },
            {
              value: "PALLET",
              label: t("to.PALLET"),
              help: t(others.length ? "help.PALLET" : "noOther"),
              disabled: !others.length,
            },
            {
              value: "OUT",
              label: t("to.OUT"),
              help: t(mayTakeOut ? "help.OUT" : "askLead"),
              disabled: !mayTakeOut,
            },
          ]}
        />
      )}
      {to === "NEW" ? (
        <NumberBox
          label={t("height")}
          hint={t("heightHint")}
          value={height}
          whole={false}
          min={0.1}
          max={3}
          onChange={setHeight}
          error={task.errorOf("heightMm")}
        />
      ) : null}
      {to === "PALLET" ? (
        <FormSelect
          label={t("which")}
          value={chosen}
          options={others.map(({ pallet: other, at }) => ({
            value: other.id,
            label: words.line(
              other.code,
              at.place.code,
              words.pieces(other.pieces, other.productId),
            ),
          }))}
          onValueChange={setTarget}
          placeholder={t("choosePallet")}
          emptyLabel={t("noOther")}
          error={tried && !chosen ? t("choosePallet") : undefined}
        />
      ) : null}
      {to === "OUT" ? (
        <OutFields
          value={outInput}
          onChange={setOut}
          tried={tried}
          errorOf={task.errorOf}
        />
      ) : null}
      <TaskState task={task} />
    </PanelPage>
  );
}
