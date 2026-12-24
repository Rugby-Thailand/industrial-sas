"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { Spinner } from "@/components/ui/spinner";
import { useDesk } from "../desk/DeskContext";
import type { StockTask } from "./useStockTask";

/** Cancel and the button that finishes a form page, for `PanelPage`'s foot. */
export function TaskFoot({
  task,
  label,
  disabled = false,
  danger = false,
}: {
  readonly task: StockTask;
  /** What the button does, such as "Move 3 pallets". */
  readonly label: string;
  readonly disabled?: boolean;
  /** Takes something out of stock for good. */
  readonly danger?: boolean;
}) {
  const t = useTranslations("StockMap");
  const { back } = useDesk();
  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={task.busy}
        onClick={() => back()}
      >
        {t("cancel")}
      </Button>
      <Button
        type="submit"
        variant={danger ? "destructive" : "default"}
        disabled={disabled || task.busy}
        {...(task.busy ? { "data-pending": "" } : {})}
      >
        {task.busy ? <Spinner aria-hidden="true" /> : null}
        {label}
      </Button>
    </>
  );
}

/** Why the server refused. Put it above the foot, at the end of the page. */
export function TaskFailure({ task }: { readonly task: StockTask }) {
  return <ErrorNotice message={task.failure?.message ?? null} />;
}
