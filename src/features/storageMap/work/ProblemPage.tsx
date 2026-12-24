"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { EmptyState } from "@/components/ui/EmptyState";
import { FormField } from "@/components/ui/FormField";
import { Textarea } from "@/components/ui/textarea";
import { problemRefs } from "@/lib/convex/stockApi";
import { PROBLEM_REASONS } from "../../../../convex/model/stock/reasons";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { ReasonChoices } from "../parts/ReasonChoices";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { StockLoading } from "./StockLoading";
import { useMarked } from "./useMarked";

/** Says what is wrong with a pallet or a spot, for a stock lead to settle. */
export function ProblemPage({
  id,
  about,
}: {
  readonly id: string;
  readonly about: "pallet" | "spot";
}) {
  const t = useTranslations("StockWork.problem");
  const { board, warehouseId, building } = useDesk();
  const words = useWords();
  const field = useId();
  const [reason, setReason] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  const { stock, unplaced } = board;
  const placed = about === "pallet" ? stock.pallets.get(id) : undefined;
  const pallet =
    placed?.pallet ??
    (about === "pallet"
      ? unplaced.waiting.find((waiting) => waiting.id === id)
      : undefined);
  const place = about === "spot" ? stock.byId.get(id) : placed?.at;
  const code = place?.place.code;
  const task = useStockTask(problemRefs.report, {
    dirty: reason !== null || text !== "",
    reset: () => {
      setReason(null);
      setText("");
    },
  });
  useMarked(code);
  if (about === "pallet" ? !pallet : !place)
    return (
      <PanelPage title={t("title")}>
        {stock.loading || board.unplacedLoading ? (
          <StockLoading />
        ) : (
          <EmptyState title={t("notHere")} />
        )}
      </PanelPage>
    );
  const send = () => {
    setTried(true);
    if (reason === null) return;
    task.send(
      {
        warehouseId,
        buildingId: building.id,
        reason,
        ...(pallet ? { palletId: pallet.id } : {}),
        // It may be moved before somebody looks at it.
        ...(place ? { locationId: place.place.id } : {}),
        ...(text.trim() ? { text: text.trim() } : {}),
      },
      t("reported"),
    );
  };
  return (
    <PanelPage
      title={t("title")}
      facts={words.line(
        pallet?.code,
        pallet && words.product(pallet.productId),
        code,
      )}
      parent={about === "pallet" ? { at: "pallet", id } : { at: "spot", id }}
      onSubmit={send}
      foot={<TaskFoot task={task} label={t("report")} />}
    >
      <ReasonChoices
        label={t("whatIsWrong")}
        reasons={PROBLEM_REASONS}
        value={reason}
        onValueChange={setReason}
        error={
          tried && reason === null ? t("chooseOne") : task.errorOf("reason")
        }
      />
      <FormField id={field} label={t("more")} error={task.errorOf("text")}>
        {(control) => (
          <Textarea
            {...control}
            rows={3}
            value={text}
            maxLength={500}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </FormField>
      <TaskFailure task={task} />
    </PanelPage>
  );
}
