"use client";

import {
  Bell,
  CalendarClock,
  MessageCircleQuestion,
  Minus,
  Moon,
  Plus,
  Smartphone,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { useStockCommand, valueOf } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { dayCheckRefs, stockSettingsRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { flowRules } from "../../../../convex/model/stock/flow";
import {
  TRUCK_HOURS,
  type ChosenTrucks,
} from "../../../../convex/model/stock/trucks";
import { Carriers } from "./Carriers";
import { SettingRow } from "./SettingRow";
import { TruckSizes } from "./TruckSizes";
import { useQueuedChoices } from "./useQueuedChoices";

const mark = (Icon: LucideIcon) => (
  <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />
);

/** What the app does about trucks by itself, and what it allows. */
export function TruckSettingsScreen() {
  const t = useTranslations("PalletsOffice.trucks");
  return (
    <PageContainer size="compact">
      <PageHeader
        compact
        title={t("title")}
        backFallbackHref={ROUTES.palletSettings}
      />
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Trucks key={warehouseId} warehouseId={warehouseId} />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Trucks({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsOffice.trucks");
  const mayChange = useCan("stock", "changePlaces");
  const outcome = useQuery(dayCheckRefs.settings, { warehouseId });
  const save = useStockCommand(dayCheckRefs.saveSettings);
  const steps = valueOf(useQuery(stockSettingsRefs.get, { warehouseId }));
  // Shown and saved at once, so nothing is switched off while it saves.
  const { unsaved, choose: queue } = useQueuedChoices<ChosenTrucks>(
    ({ sizes, carriers, ...set }, _version, done, refused) =>
      save.run(
        {
          warehouseId,
          set: {
            ...set,
            ...(sizes ? { sizes: [...sizes] } : {}),
            ...(carriers ? { carriers: [...carriers] } : {}),
          },
        },
        done,
        refused,
      ),
  );
  if (!outcome?.ok)
    return (
      <LedgerPanelStatus
        state={
          outcome
            ? { kind: "DENIED", requestId: outcome.requestId }
            : { kind: "LOADING" }
        }
        label={t("loading")}
      />
    );
  const chosen = outcome.value;
  const rules = { ...chosen, ...unsaved };
  const choose = (set: ChosenTrucks) => queue(set, { chosen });
  const flow = steps && flowRules({ flow: steps.chosen });
  const toggle = (
    key: "evening" | "undo" | "late" | "driver" | "ask",
    icon: LucideIcon,
    why?: string,
    disabled = !mayChange,
  ) => (
    <SettingRow mark={mark(icon)} title={t(key)} why={why}>
      <AnimatedToggle
        label={t(key)}
        checked={rules[key]}
        disabled={disabled}
        onChange={(on) => choose({ [key]: on })}
      />
    </SettingRow>
  );
  return (
    <div className="space-y-3">
      {mayChange ? null : <Notice title={t("readOnly")} />}
      <ul className="divide-y divide-border">
        {toggle("evening", Moon, t("eveningWhy"))}
        {rules.evening ? (
          <SettingRow mark={mark(Bell)} title={t("at")}>
            <span className="flex items-center gap-1">
              <IconButton
                label={t("earlier")}
                disabled={!mayChange || rules.hour <= TRUCK_HOURS.min}
                onClick={() => choose({ hour: rules.hour - 1 })}
              >
                <Minus aria-hidden="true" />
              </IconButton>
              <output className="w-12 text-center font-semibold tabular-nums">
                {`${rules.hour}:00`}
              </output>
              <IconButton
                label={t("later")}
                disabled={!mayChange || rules.hour >= TRUCK_HOURS.max}
                onClick={() => choose({ hour: rules.hour + 1 })}
              >
                <Plus aria-hidden="true" />
              </IconButton>
            </span>
          </SettingRow>
        ) : null}
        {toggle("undo", Undo2, t("undoWhy"))}
        {toggle("late", CalendarClock)}
        {toggle(
          "driver",
          Smartphone,
          t(flow?.scan === "must" ? "driverScan" : "driverWhy"),
        )}
        {toggle(
          "ask",
          MessageCircleQuestion,
          t(chosen.mayAsk ? "askWhy" : "askWho"),
          // Whoever may change the settings can always switch it off.
          !mayChange || !(rules.ask || chosen.mayAsk),
        )}
      </ul>
      {flow && flow.plan !== "off" ? (
        <TruckSizes
          sizes={rules.sizes}
          onChange={mayChange ? (sizes) => choose({ sizes }) : undefined}
        />
      ) : null}
      <Carriers
        carriers={rules.carriers}
        onChange={mayChange ? (carriers) => choose({ carriers }) : undefined}
      />
      <ErrorNotice message={save.failure?.message ?? null} />
    </div>
  );
}
