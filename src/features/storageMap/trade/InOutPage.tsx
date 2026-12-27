"use client";

import { ClipboardList, PackagePlus, Truck, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { Segmented } from "@/components/ui/Segmented";
import { DayRowsHere } from "@/features/pallets";
import { useCan } from "@/hooks/useCan";
import { ROUTES } from "@/lib/navigation";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { ActionTiles } from "../parts/ActionTiles";
import { useGo } from "../parts/useGo";
import { ComingIn } from "./ComingIn";
import { GoingOut } from "./GoingOut";

const SIDES = ["in", "out"] as const;

/** The tab "In and out": what is expected, planned, on the way and finished. */
export function InOutPage({ tab }: { readonly tab: string | undefined }) {
  const t = useTranslations("StockTrade");
  const { open } = useDesk();
  const go = useGo();
  const mayPlan = useCan("stock", "planWork");
  const mayHandle = useCan("stock", "handleGoods");
  const side = tab === "out" ? "out" : "in";
  return (
    <PanelPage
      title={t("io.title")}
      foot={
        side === "in" ? (
          <>
            {mayHandle ? (
              <>
                <IconButton
                  label={t("in.cameBack")}
                  className="flex-none!"
                  onClick={() => open({ at: "comeBack" })}
                >
                  <Undo2 aria-hidden="true" />
                </IconButton>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => open({ at: "addPallets" })}
                >
                  {t("in.addPallets")}
                </Button>
              </>
            ) : null}
            {mayPlan ? (
              <Button type="button" onClick={() => open({ at: "expect" })}>
                {t("in.expect")}
              </Button>
            ) : null}
          </>
        ) : mayPlan ? (
          <Button
            type="button"
            // Not with what was ticked for something else.
            onClick={() => go.withPallets({ at: "ship" }, [])}
          >
            {t("ship.title")}
          </Button>
        ) : null
      }
    >
      <DayRowsHere />
      <ActionTiles
        actions={[
          {
            icon: ClipboardList,
            label: t("io.jobs"),
            href: ROUTES.palletJobs,
          },
          mayHandle && {
            icon: PackagePlus,
            label: t("io.pack"),
            href: ROUTES.palletPacking,
          },
          mayHandle && {
            icon: Truck,
            label: t("io.load"),
            href: ROUTES.palletLoading,
          },
        ]}
      />
      <Segmented
        fill
        label={t("io.side")}
        value={side}
        options={SIDES.map((value) => ({ value, label: t(`io.${value}`) }))}
        onValueChange={(next) =>
          open({ at: "io", tab: next }, { replace: true })
        }
      />
      {side === "in" ? <ComingIn /> : <GoingOut />}
    </PanelPage>
  );
}
