"use client";

import { ClipboardList, Lock, Signpost, Tag, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { Disclosure } from "@/components/ui/Disclosure";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { useQuery } from "@/lib/convex/react";
import {
  dayCheckRefs,
  printRefs,
  stockSettingsRefs,
} from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import {
  BUILT,
  offersPresets,
  presetOf,
  type Flow,
  type FlowRule,
} from "../../../../convex/model/stock/flow";
import { valueOf } from "@/features/storageKit";
import { useSignName } from "../NextSign";
import { ALWAYS_ON, AlwaysOn } from "./AlwaysOn";

/** One line for each page of the settings, with what it says now. */
export function PalletSettingsScreen() {
  const t = useTranslations("PalletsOffice.settings");
  return (
    <PageContainer size="compact">
      <PageHeader
        compact
        title={t("title")}
        backFallbackHref={ROUTES.palletJobs}
      />
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Overview key={warehouseId} warehouseId={warehouseId} />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Overview({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsOffice.settings");
  const outcome = useQuery(stockSettingsRefs.get, { warehouseId });
  const now = useStepsNow();
  const trucks = valueOf(useQuery(dayCheckRefs.settings, { warehouseId }));
  const tTrucks = useTranslations("PalletsOffice.trucks");
  const tSigns = useTranslations("PalletsOffice.signs");
  const name = useSignName();
  const printing = valueOf(useQuery(printRefs.settings, { warehouseId }));
  const tSticker = useTranslations("PalletsOffice.sticker");
  if (outcome && !outcome.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: outcome.requestId }}
      />
    );
  if (!outcome)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  return (
    <div className="space-y-3">
      <RowList flush>
        <ListRow
          href={ROUTES.palletStepSettings}
          leading={
            <ClipboardList aria-hidden="true" className="size-5 text-muted" />
          }
          title={t("steps")}
          value={now(outcome.value.rules.flow)}
        />
        <ListRow
          href={ROUTES.palletSignSettings}
          leading={
            <Signpost aria-hidden="true" className="size-5 text-muted" />
          }
          title={tSigns("title")}
          value={
            outcome.value.rules.nextSigns.map(name).join(", ") || tSigns("off")
          }
        />
        <ListRow
          href={ROUTES.palletStickerSettings}
          leading={<Tag aria-hidden="true" className="size-5 text-muted" />}
          title={tSticker("title")}
          value={
            !printing
              ? undefined
              : printing.bays.map(({ name }) => name).join(", ") ||
                tSticker("noBaysShort")
          }
        />
        <ListRow
          href={ROUTES.palletTruckSettings}
          leading={<Truck aria-hidden="true" className="size-5 text-muted" />}
          title={tTrucks("title")}
          value={
            !trucks
              ? undefined
              : trucks.evening
                ? tTrucks("asks", { time: `${trucks.hour}:00` })
                : tTrucks("off")
          }
        />
      </RowList>
      <Disclosure
        plain
        icon={Lock}
        label={t("always")}
        badge={ALWAYS_ON.length}
      >
        <AlwaysOn rules={ALWAYS_ON} reasons />
      </Disclosure>
    </div>
  );
}

/** The set of steps by its name; while there is one step, what it says. */
export function useStepsNow(built: readonly FlowRule[] = BUILT) {
  const t = useTranslations("PalletsOffice.steps");
  return (flow: Flow) =>
    offersPresets(built)
      ? t(`presets.${presetOf(flow, built) ?? "own"}`)
      : t(`states.${flow[built[0]!]}`);
}
