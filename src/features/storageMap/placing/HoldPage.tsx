"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Notice } from "@/components/ui/Notice";
import { palletRefs } from "@/lib/convex/stockApi";
import { HOLD_REASONS } from "../../../../convex/model/stock/reasons";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { ReasonChoices } from "../parts/ReasonChoices";
import { TaskFoot } from "../parts/TaskFoot";
import { inParts } from "./plan";
import { NoneTicked, usePicked, usePickedFacts } from "./picked";
import { TaskState, useSaid } from "./TaskParts";
import { useHeldDesk, useParts } from "./useParts";

/** Pallets stay where they are, and nobody can ship them for now. */
export function HoldPage() {
  const t = useTranslations("StockPlacing.hold");
  const said = useSaid();
  const { errorText, eventText } = useStockTexts();
  const { building, warehouseId } = useDesk();
  const [reason, setReason] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const task = useParts(palletRefs.hold, {
    dirty: reason !== null,
    reset: () => setReason(null),
  });
  const { board, picked } = useHeldDesk(task.held);
  const pallets = usePicked(board, picked);
  const factsOf = usePickedFacts();
  if (!pallets.length) return <NoneTicked title={t("titleNone")} />;

  const booked = pallets.filter((pallet) => pallet.shipmentId).length;
  const already = pallets.filter((pallet) => pallet.hold !== undefined).length;
  const save = () => {
    setTried(true);
    const why = reason?.trim();
    if (!why) return;
    task.run(
      inParts(pallets.map((pallet) => pallet.id)).map((palletIds) => ({
        ids: palletIds,
        content: {
          warehouseId,
          buildingId: building.id,
          palletIds,
          reason: why,
          on: true,
        },
      })),
      eventText({ key: "pallets.held", values: said(pallets) }),
    );
  };
  return (
    <PanelPage
      title={t("title", { count: pallets.length })}
      facts={factsOf(pallets)}
      parent={HOME}
      onSubmit={save}
      foot={
        <TaskFoot task={task} label={t("save", { count: pallets.length })} />
      }
    >
      <p className="text-sm text-muted">{t("hint")}</p>
      {booked ? (
        <Notice tone="warning" title={t("booked", { count: booked })} />
      ) : null}
      {already ? <Notice title={t("already", { count: already })} /> : null}
      <ReasonChoices
        label={t("reason")}
        reasons={HOLD_REASONS}
        typed
        value={reason}
        onValueChange={setReason}
        error={
          tried && !reason?.trim()
            ? errorText("REASON_NEEDED")
            : task.errorOf("reason")
        }
      />
      <TaskState task={task} />
    </PanelPage>
  );
}
