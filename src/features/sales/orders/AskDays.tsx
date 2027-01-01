"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { LOW } from "../parts";
import { orderWrites } from "./orderApi";
import type { OrderDesk } from "./useOrderDesk";

/** Customer contact asks the Planner whether all the days are possible. */
export function AskDays({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.check");
  const { order, may, run, command, who, questions, rights } = desk;
  const askDays = useMutation(orderWrites.askDays);
  const dated = order.lines.some(({ deliveries }) =>
    deliveries.some(({ on }) => on !== undefined),
  );
  if (!may("ask") || !dated || questions.some(({ kind }) => kind === "DAYS"))
    return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={LOW}
      disabled={command.busy || desk.draft.dirty}
      pending={command.doing("askDays")}
      onClick={() => void run("askDays", order.answers, (ids) => askDays(ids))}
    >
      {rights.has("PLAN")
        ? t("checkDays")
        : t("askDays", { name: who("PLAN").name })}
    </Button>
  );
}
