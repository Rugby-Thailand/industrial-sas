"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import {
  NEXT_SIGNS,
  signOn,
  type ChosenSigns,
  type NextSign,
} from "../../../../convex/model/stock/nextSigns";
import { NextMark, useSignName } from "../NextSign";
import { SettingRow } from "./SettingRow";

/** The machines this business has. One that is off is offered nowhere. */
export function SignSettingsScreen() {
  const t = useTranslations("PalletsOffice.signs");
  return (
    <PageContainer size="compact">
      <PageHeader
        compact
        title={t("title")}
        backFallbackHref={ROUTES.palletSettings}
      />
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => <Signs key={warehouseId} warehouseId={warehouseId} />}
      </QueryGate>
    </PageContainer>
  );
}

const fieldOf = (sign: NextSign) =>
  sign.toLowerCase() as keyof Required<ChosenSigns>;

function Signs({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsOffice.signs");
  const name = useSignName();
  const mayChange = useCan("stock", "changePlaces");
  const outcome = useQuery(stockSettingsRefs.get, { warehouseId });
  const save = useStockCommand(stockSettingsRefs.save);
  /** Shown at once; the server's answer puts it right. */
  const [wanted, setWanted] = useState<ChosenSigns>();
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
  const { rules, version } = outcome.value;
  const chosen = { ...rules.signs, ...wanted };
  const choose = (signs: ChosenSigns) => {
    setWanted(signs);
    const done = () => setWanted(undefined);
    save.run(
      { warehouseId, expectedVersion: version, set: { signs } },
      done,
      done,
    );
  };
  return (
    <div className="space-y-3">
      {mayChange ? null : <Notice title={t("readOnly")} />}
      {rules.flow.next === "off" ? <Notice title={t("stepOff")} /> : null}
      <ul className="divide-y divide-border">
        {NEXT_SIGNS.map((sign) => (
          <SettingRow
            key={sign}
            mark={<NextMark next={sign} size={32} />}
            title={name(sign)}
          >
            <AnimatedToggle
              label={name(sign)}
              checked={signOn(chosen, sign)}
              disabled={!mayChange || save.busy}
              onChange={(on) => choose({ [fieldOf(sign)]: on })}
            />
          </SettingRow>
        ))}
      </ul>
      <p className="text-xs text-muted">{t("why")}</p>
      <ErrorNotice message={save.failure?.message ?? null} />
    </div>
  );
}
