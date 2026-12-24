"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { Spinner } from "@/components/ui/spinner";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { useDesk } from "../desk/DeskContext";
import { TaskFailure } from "../parts/TaskFoot";
import type { PartsTask } from "./useParts";

/** The button that finishes a page, where the other one is not "Cancel". */
export function MainButton({
  busy,
  disabled = false,
  children,
}: {
  readonly busy: boolean;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Button
      type="submit"
      disabled={disabled || busy}
      {...(busy ? { "data-pending": "" } : {})}
    >
      {busy ? <Spinner aria-hidden="true" /> : null}
      {children}
    </Button>
  );
}

/** How far a large change is, and why it stopped, at the end of a form. */
export function TaskState({ task }: { readonly task: PartsTask }) {
  const t = useTranslations("StockPlacing.parts");
  const { progress, failure } = task;
  return (
    <div className="space-y-4 empty:hidden">
      {progress && (task.busy || failure) ? (
        <p role="status" className="text-sm text-muted">
          {t(failure ? "stopped" : "under", {
            done: progress.done,
            total: progress.total,
          })}
        </p>
      ) : null}
      <TaskFailure task={task} />
    </div>
  );
}

/** Something about some of the pallets, with the way to solve it. */
export function Hint({
  text,
  action,
  onAction,
}: {
  readonly text: string;
  readonly action?: string | undefined;
  readonly onAction?: (() => void) | undefined;
}) {
  return (
    <Notice
      tone="warning"
      title={text}
      action={
        action && onAction ? (
          <Button type="button" variant="ghost" size="sm" onClick={onAction}>
            {action}
          </Button>
        ) : undefined
      }
    />
  );
}

/** What a message says about pallets: how many, and of which product. */
export function useSaid() {
  const { board } = useDesk();
  return (pallets: readonly Pick<BoardPallet, "productId">[]) => {
    const products = new Set(pallets.map((pallet) => pallet.productId));
    const [first] = products;
    return {
      pallets: pallets.length,
      products: products.size,
      product: (first && board.products.get(first)?.name) || "",
    };
  };
}
