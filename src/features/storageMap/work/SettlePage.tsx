"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Textarea } from "@/components/ui/textarea";
import { useQuery } from "@/lib/convex/react";
import { problemRefs, type Problem } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";
import { useMarked } from "./useMarked";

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
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const task = useStockTask(problemRefs.settle, {
    dirty: note !== "",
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
  const settle = () => {
    setTried(true);
    if (!note.trim()) return;
    task.send(
      { warehouseId, problemId: problem.id, note: note.trim() },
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
      {rights.approve && (active || note) ? (
        <FormField
          id={field}
          label={t("whatWasDone")}
          required
          error={
            tried && !note.trim() ? t("sayWhatWasDone") : task.errorOf("note")
          }
        >
          {(control) => (
            <Textarea
              {...control}
              rows={3}
              value={note}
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
  const action = (label: string, onClick: () => void) => (
    <Button type="button" variant="outline" size="sm" onClick={onClick}>
      {label}
    </Button>
  );
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold">{t("act")}</h3>
      <div className="flex flex-wrap gap-2">
        {pallet ? action(t("openPallet"), () => go.pallet(pallet.id)) : null}
        {place && board.stock.byId.has(place.id)
          ? action(t("openSpot"), () => go.spot(place.id))
          : null}
        {pallet && placed && rights.approve
          ? action(t("correct"), () => open({ at: "correct", id: pallet.id }))
          : null}
        {pallet && stored && rights.approve && placed.pallet.hold === undefined
          ? action(t("hold"), () => go.withPallets({ at: "hold" }, [pallet.id]))
          : null}
        {pallet && stored && rights.approve
          ? action(t("takeOut"), () =>
              go.withPallets({ at: "takeOut" }, [pallet.id]),
            )
          : null}
      </div>
    </section>
  );
}
