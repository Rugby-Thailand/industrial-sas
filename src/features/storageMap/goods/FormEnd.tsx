"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import type { useStockTask } from "../parts/useStockTask";
import { TaskState } from "../placing/TaskParts";

/**
 * The end of a form: why it was refused, brought into view. When somebody
 * else changed the record first, it offers to begin again with theirs.
 */
export function FormEnd({
  task,
  onNewest,
}: {
  readonly task: Pick<
    ReturnType<typeof useStockTask>,
    "busy" | "failure" | "clear"
  >;
  readonly onNewest?: () => void;
}) {
  const t = useTranslations("StockGoods");
  const { failure } = task;
  const changed =
    onNewest !== undefined && failure?.code === "PLAN_CHANGED_MEANWHILE";
  return (
    <>
      {changed ? (
        <Notice
          tone="danger"
          role="alert"
          title={failure.message}
          action={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                task.clear();
                onNewest();
              }}
            >
              {t("loadNewest")}
            </Button>
          }
        />
      ) : null}
      <TaskState
        task={{
          busy: task.busy,
          held: task.busy,
          progress: null,
          failure: changed ? undefined : failure,
        }}
      />
    </>
  );
}
