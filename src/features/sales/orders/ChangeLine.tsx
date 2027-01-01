"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Notice } from "@/components/ui/Notice";
import { LOW } from "../parts";
import { orderWrites } from "./orderApi";
import type { OrderDesk } from "./useOrderDesk";

/** On top of every page of a change: the order still runs as it was agreed. */
export function ChangeLine({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.change");
  const app = useTranslations("SalesOrders");
  const { order, running, changing, run, command, may } = desk;
  const [gives, setGives] = useState(false);
  const giveUp = useMutation(orderWrites.giveUpChange);
  const { versionNo, revision } = order;
  if (!changing && !gives) return null;
  return (
    <>
      <Notice
        tone="accent"
        testId="order-change-line"
        title={t("line", { versionNo, running: running.versionNo })}
        {...(may("giveUp")
          ? {
              action: (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={LOW}
                  disabled={command.busy}
                  onClick={() => {
                    command.clear();
                    setGives(true);
                  }}
                >
                  {t("giveUp")}
                </Button>
              ),
            }
          : {})}
      />
      <ConfirmDialog
        open={gives}
        onOpenChange={setGives}
        title={t("giveUpTitle", { versionNo })}
        description={t("giveUpBody")}
        cancelLabel={app("cancel")}
        confirmLabel={t("giveUp")}
        pendingLabel={app("saving")}
        pending={command.doing("giveUp")}
        error={gives ? command.failure?.message : null}
        tone="destructive"
        onConfirm={() =>
          void run(
            "giveUp",
            revision,
            (ids) => giveUp({ ...ids, expectedRevision: revision }),
            () =>
              command.complete(() => {
                setGives(false);
                desk.open("follow");
              }),
          )
        }
      />
    </>
  );
}
