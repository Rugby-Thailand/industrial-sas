"use client";

import { Lock, MapPin, Package, PackageMinus, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Textarea } from "@/components/ui/textarea";
import { useQuery } from "@/lib/convex/react";
import { problemRefs, type Problem } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { ActionTiles } from "../parts/ActionTiles";
import { Choices } from "../parts/Choices";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";
import { useMarked } from "./useMarked";

/** Answers nobody has to type. Most of the time the first one is right. */
const FIXES = ["fixed", "moved", "label", "nothing", "other"] as const;
type Fix = (typeof FIXES)[number];

export function SettlePage({ id }: { readonly id: string }) {
  const t = useTranslations("StockWork.problem");
  const { warehouseId, building } = useDesk();
  const answer = useQuery(problemRefs.list, {
    warehouseId,
    buildingId: building.id,
    problemId: id as Problem["id"],
  });
  // It leaves the list when it is settled; the page closes a moment later.
  const found = answer?.ok
    ? answer.value.items.find((problem) => problem.id === id)
    : undefined;
  const [seen, setSeen] = useState<Problem | null>(null);
  if (found && found !== seen) setSeen(found);
  const problem = found ?? seen;
  return problem ? (
    <Settle problem={problem} open={found !== undefined} />
  ) : (
    <PanelPage title={t("settle")}>
      <DataGate outcome={answer}>
        {() => <EmptyState title={t("settledAlready")} />}
      </DataGate>
    </PanelPage>
  );
}

function Settle({
  problem,
  open: isOpen,
}: {
  readonly problem: Problem;
  readonly open: boolean;
}) {
  const t = useTranslations("StockWork.problem");
  const { warehouseId, board } = useDesk();
  const { reasonText, eventText } = useStockTexts();
  const words = useWords();
  const rights = useRights();
  const field = useId();
  const [fix, setFix] = useState<Fix>("fixed");
  const [typed, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const task = useStockTask(problemRefs.settle, {
    dirty: typed !== "",
    reset: () => setNote(""),
  });
  const { reason, text, pallet, place, by, at, number } = problem;
  // Settled by somebody else: a note that was typed can still be read.
  const active = isOpen || task.busy;
  // A pallet may stand somewhere else since it was reported.
  const { pallets, byId } = board.stock;
  const now = pallet && pallets.get(pallet.id)?.at.place;
  const code = (now ?? (place && byId.get(place.id)?.place))?.code;
  useMarked(code);
  const own = fix === "other";
  const note = own ? typed.trim() : t(`fixes.${fix}`);
  const settle = () => {
    setTried(true);
    if (!note) return;
    task.send(
      { warehouseId, problemId: problem.id, note },
      eventText({ key: "pallets.settled", values: { number } }),
    );
  };
  return (
    <PanelPage
      title={reasonText(reason)}
      facts={words.line(
        pallet?.code,
        place?.code,
        t("by", { person: by.name }),
        words.moment(at),
      )}
      {...(rights.approve && active
        ? {
            onSubmit: settle,
            foot: <TaskFoot task={task} label={t("settled")} />,
          }
        : {})}
    >
      {active ? null : (
        <p role="status" className="text-sm text-muted">
          {t("settledAlready")}
        </p>
      )}
      {text ? <p className="text-sm wrap-anywhere">{text}</p> : null}
      <Actions problem={problem} />
      {rights.approve && active ? (
        <Choices
          label={t("whatWasDone")}
          value={fix}
          options={FIXES.map((value) => ({
            value,
            label: t(`fixes.${value}`),
          }))}
          onValueChange={setFix}
          error={own ? undefined : task.errorOf("note")}
        />
      ) : null}
      {rights.approve && (active ? own : typed) ? (
        <FormField
          id={field}
          label={t("sayIt")}
          required
          error={tried && !note ? t("enterIt") : task.errorOf("note")}
        >
          {(control) => (
            <Textarea
              {...control}
              rows={2}
              value={typed}
              maxLength={500}
              readOnly={!active}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </FormField>
      ) : null}
      <TaskFailure task={task} />
    </PanelPage>
  );
}

/** Most problems end with something that is done to the pallet or the spot. */
function Actions({ problem }: { readonly problem: Problem }) {
  const t = useTranslations("StockWork.problem");
  const { board, open } = useDesk();
  const rights = useRights();
  const go = useGo();
  const { pallet, place } = problem;
  const placed = pallet && board.stock.pallets.get(pallet.id);
  const stored = placed?.seat.state === "stored" && !placed.seat.move;
  const { approve } = rights;
  return (
    <ActionTiles
      actions={[
        pallet !== undefined && {
          icon: Package,
          label: t("short.pallet"),
          said: t("openPallet"),
          onPress: () => go.pallet(pallet.id),
        },
        place !== undefined &&
          board.stock.byId.has(place.id) && {
            icon: MapPin,
            label: t("short.spot"),
            said: t("openSpot"),
            onPress: () => go.spot(place.id),
          },
        pallet !== undefined &&
          placed !== undefined &&
          approve && {
            icon: Pencil,
            label: t("short.correct"),
            said: t("correct"),
            onPress: () => open({ at: "correct", id: pallet.id }),
          },
        pallet !== undefined &&
          stored === true &&
          approve &&
          placed?.pallet.hold === undefined && {
            icon: Lock,
            label: t("short.hold"),
            said: t("hold"),
            onPress: () => go.withPallets({ at: "hold" }, [pallet.id]),
          },
        pallet !== undefined &&
          stored === true &&
          approve && {
            icon: PackageMinus,
            label: t("short.takeOut"),
            said: t("takeOut"),
            danger: true,
            onPress: () => go.withPallets({ at: "takeOut" }, [pallet.id]),
          },
      ]}
    />
  );
}
