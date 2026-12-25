"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useDesk } from "../desk/DeskContext";
import { HOME } from "../desk/pages";

const WAYS = {
  toTodo: HOME,
  toStock: { at: "stock" },
} as const;

/** A page without anything to work on, with the way to where there is. */
export function NothingHere({
  title,
  body,
  way = "toTodo",
  action,
}: {
  readonly title: string;
  readonly body?: string;
  readonly way?: keyof typeof WAYS;
  /** In place of the way back to a list. */
  readonly action?: { readonly label: string; readonly onClick: () => void };
}) {
  const t = useTranslations("StockPlacing");
  const { open } = useDesk();
  return (
    <EmptyState
      title={title}
      body={body}
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={
            action?.onClick ?? (() => open(WAYS[way], { replace: true }))
          }
        >
          {action?.label ?? t(way)}
        </Button>
      }
    />
  );
}
