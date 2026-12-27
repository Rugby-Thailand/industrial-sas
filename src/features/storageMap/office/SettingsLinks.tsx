"use client";

import {
  FileSpreadsheet,
  ListChecks,
  MapIcon,
  QrCode,
  Ruler,
  Sunrise,
  Users,
  Workflow,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { layoutPlanRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { useDesk } from "../desk/DeskContext";
import { ActionTiles } from "../parts/ActionTiles";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";

/** The pages behind the settings, without those somebody may not use. */
export function SettingsLinks() {
  const t = useTranslations("StockOffice.settings.links");
  const { warehouseId, building, board, open } = useDesk();
  const { approve, places } = useRights();
  const go = useGo();
  const seesPeople = useCan("accessAdministration", "read");
  const changesLayouts = useCan("buildingLayouts", "update");
  const plans = useQuery(
    layoutPlanRefs.list,
    changesLayouts ? { warehouseId } : "skip",
  );
  const all = plans?.ok ? plans.value : [];
  const here = all.find(({ buildingId }) => buildingId === building.id);
  const sizes = here?.measures ?? [];
  const left = sizes.filter(({ measured }) => measured === undefined).length;
  const waiting = all.filter(({ upToDate }) => !upToDate).length;
  return (
    <ActionTiles
      actions={[
        places && {
          icon: Workflow,
          label: t("steps"),
          said: t("stepsHelp"),
          href: ROUTES.palletSettings,
        },
        {
          icon: ListChecks,
          label: t("setup"),
          said: t("setupHelp"),
          onPress: () => open({ at: "setup" }),
        },
        here !== undefined &&
          sizes.length > 0 && {
            icon: Ruler,
            label: t("measures"),
            said: left
              ? t("measuresLeft", { left, count: sizes.length })
              : t("measuresDone"),
            badge: left,
            onPress: () => open({ at: "measures", id: here.key }),
          },
        all.length > 0 && {
          icon: MapIcon,
          label: t("layouts"),
          said: waiting
            ? t("layoutsNew", { count: waiting })
            : t("layoutsDone"),
          badge: waiting,
          onPress: () => open({ at: "layouts" }),
        },
        {
          icon: QrCode,
          label: t("labels"),
          said: t("labelsHelp", { building: building.code }),
          onPress: () =>
            go.withSpots(
              { at: "labels", tab: "spots" },
              board.stock.places.map(({ place }) => place.id),
            ),
        },
        approve && {
          icon: FileSpreadsheet,
          label: t("import"),
          said: t("importHelp"),
          onPress: () => open({ at: "import" }),
        },
        {
          icon: Sunrise,
          label: t("summary"),
          said: t("summaryHelp"),
          onPress: () => open({ at: "summary" }),
        },
        seesPeople && {
          icon: Users,
          label: t("people"),
          said: t("peopleHelp"),
          href: ROUTES.access,
        },
      ]}
    />
  );
}
