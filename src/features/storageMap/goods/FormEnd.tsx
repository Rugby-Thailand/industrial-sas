"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import type { useStockTask } from "../parts/useStockTask";
import { showProblem } from "../placing/showProblem";
import { TaskState } from "../placing/TaskParts";

/** A question of the server. On a phone it could be out of sight. */
export function InView({ children }: { readonly children: ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => showProblem(area.current), []);
  return <div ref={area}>{children}</div>;
}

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
        <InView>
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
        </InView>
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
