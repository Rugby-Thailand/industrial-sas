"use client";

import { useTranslations } from "next-intl";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { layoutPlanRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { useDesk } from "../desk/DeskContext";
import type { DeskPage } from "../desk/pages";
import { useRights } from "../parts/useRights";

/** The pages behind the settings, without those somebody may not use. */
export function SettingsLinks() {
  const t = useTranslations("StockOffice.settings.links");
  const { warehouseId, building, open } = useDesk();
  const { approve } = useRights();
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
  const link = (page: DeskPage, title: string, facts: string) => (
    <ListRow title={title} facts={facts} onOpen={() => open(page)} />
  );
  return (
    <RowList>
      {link({ at: "setup" }, t("setup"), t("setupHelp"))}
      {here && sizes.length
        ? link(
            { at: "measures", id: here.key },
            t("measures"),
            left
              ? t("measuresLeft", { left, count: sizes.length })
              : t("measuresDone"),
          )
        : null}
      {all.length
        ? link(
            { at: "layouts" },
            t("layouts"),
            waiting ? t("layoutsNew", { count: waiting }) : t("layoutsDone"),
          )
        : null}
      {approve ? link({ at: "import" }, t("import"), t("importHelp")) : null}
      {link({ at: "summary" }, t("summary"), t("summaryHelp"))}
      {seesPeople ? (
        <ListRow
          title={t("people")}
          facts={t("peopleHelp")}
          href={ROUTES.access}
        />
      ) : null}
    </RowList>
  );
}
