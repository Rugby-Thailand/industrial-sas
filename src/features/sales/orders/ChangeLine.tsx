"use client";

import { useMutation } from "convex/react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Notice } from "@/components/ui/Notice";
import { LOW } from "../parts";
import { orderWrites } from "./orderApi";
import { useOrderAsSeen } from "./useOrderCommand";
import type { OrderDesk } from "./useOrderDesk";

/** On top of every page of a change: the order still runs as it was agreed. */
export function ChangeLine({ desk }: { readonly desk: OrderDesk }) {
  const t = useTranslations("SalesOrders.change");
  const app = useTranslations("SalesOrders");
  const { order, running, changing, command, may } = desk;
  const [gives, setGives] = useState(false);
  const { seen, look } = useOrderAsSeen(order, command);
  const giveUp = useMutation(orderWrites.giveUpChange);
  const { versionNo } = order;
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
                    look();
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
          void command.write(seen, "giveUp", {}, giveUp, () =>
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
