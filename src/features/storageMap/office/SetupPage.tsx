"use client";

import { CircleCheck, CircleDashed } from "lucide-react";
import { useTranslations } from "next-intl";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Ring } from "../parts/Ring";
import { useWords } from "../parts/useWords";
import { useGo } from "../parts/useGo";
import { useRights } from "../parts/useRights";
import { CutOff } from "./CutOff";

type Setup = NonNullable<RefValue<typeof stockSettingsRefs.setup>>;
type Check = Setup["checks"][number];
const NAMES_SHOWN = 1;

/** What to fill in before the numbers can be trusted, with the way there. */
export function SetupPage() {
  const t = useTranslations("StockOffice.setup");
  const { warehouseId, building } = useDesk();
  const outcome = useQuery(stockSettingsRefs.setup, {
    warehouseId,
    buildingId: building.id,
  });
  const setup = outcome?.ok ? outcome.value : null;
  return (
    <PanelPage
      title={t("title")}
      facts={t("why")}
      side={
        setup ? (
          <>
            <Ring share={setup.ready / Math.max(1, setup.checks.length)}>
              {`${setup.ready}/${setup.checks.length}`}
            </Ring>
            <span className="sr-only">
              {t("ready", { ready: setup.ready, count: setup.checks.length })}
            </span>
          </>
        ) : null
      }
      parent={{ at: "settings" }}
    >
      <DataGate outcome={outcome}>
        {(value) =>
          value ? (
            <>
              {value.more ? <CutOff /> : null}
              <RowList>
                {/* What is left to do comes first. */}
                {[
                  ...value.checks.filter(({ ok }) => !ok),
                  ...value.checks.filter(({ ok }) => ok),
                ].map((check) => (
                  <CheckRow key={check.key} check={check} />
                ))}
              </RowList>
            </>
          ) : null
        }
      </DataGate>
    </PanelPage>
  );
}

function CheckRow({ check }: { readonly check: Check }) {
  const t = useTranslations("StockOffice.setup");
  const { key, ok, count, names = [] } = check;
  const words = useWords();
  const Icon = ok ? CircleCheck : CircleDashed;
  const shown = names.slice(0, NAMES_SHOWN).join(", ");
  return (
    <ListRow
      leading={
        <Icon
          aria-hidden="true"
          className={ok ? "size-5 text-success" : "size-5 text-muted"}
        />
      }
      title={
        <>
          {t(`checks.${key}`)}
          {ok ? <span className="sr-only">{t("done")}</span> : null}
        </>
      }
      facts={
        ok
          ? null
          : words.line(
              t(`missing.${key}`, { count }),
              shown &&
                // Its names are products, not the spots that are counted.
                (key === "CONDITIONS"
                  ? t("neededFor", { names: shown })
                  : count > NAMES_SHOWN
                    ? t("such", { names: shown })
                    : shown),
            )
      }
      actions={ok ? undefined : <Repair check={check} />}
    />
  );
}

function Repair({ check: { key, placeIds = [] } }: { readonly check: Check }) {
  const t = useTranslations("StockOffice.setup.repair");
  const { open } = useDesk();
  const go = useGo();
  const rights = useRights();
  const seesPeople = useCan("accessAdministration", "read");
  const button = (label: string, onClick: () => void) => (
    <Button type="button" variant="outline" size="sm" onClick={onClick}>
      {label}
    </Button>
  );
  switch (key) {
    case "CONDITIONS":
      return rights.places
        ? button(t("conditions"), () =>
            go.withSpots({ at: "limits" }, placeIds),
          )
        : null;
    case "FITS":
      return rights.places
        ? button(t("fits"), () => open({ at: "settings" }))
        : null;
    case "MEASURED":
      return button(t("measured"), () => open({ at: "todo", tab: "put" }));
    case "DATES":
      return button(t("dates"), () => open({ at: "stock", tab: "lots" }));
    case "COSTS":
      return button(t("costs"), () => open({ at: "reports", tab: "value" }));
    case "MINIMUMS":
      return button(t("minimums"), () =>
        open({ at: "stock", tab: "products" }),
      );
    case "FIRST_COUNT":
      return rights.count
        ? button(t("count"), () => go.withSpots({ at: "countStart" }, placeIds))
        : null;
    case "APPROVERS":
      return seesPeople ? (
        <Button asChild variant="outline" size="sm">
          <Link href={ROUTES.access}>{t("people")}</Link>
        </Button>
      ) : null;
  }
}
