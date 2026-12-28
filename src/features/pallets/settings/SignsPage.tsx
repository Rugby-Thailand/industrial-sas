"use client";

import { Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import AnimatedToggle from "@/components/ui/animated-toggle";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { useStockCommand } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { api } from "../../../../convex/_generated/api";
import {
  FLOOR_LANGUAGES,
  LANGUAGE_WORDS,
  type ChosenLanguages,
} from "../../../../convex/model/stock/languages";
import {
  NEXT_SIGNS,
  signOn,
  type ChosenSigns,
  type NextSign,
} from "../../../../convex/model/stock/nextSigns";
import { NextMark, useSignName } from "../NextSign";
import { SettingRow } from "./SettingRow";
import { WallPoster } from "./WallPoster";

/** The machines this business has, and the languages people read here. */
export function SignSettingsScreen() {
  const t = useTranslations("PalletsOffice.signs");
  const { readiness } = useWorkspace();
  const [printing, setPrinting] = useState(false);
  const done = useCallback(() => setPrinting(false), []);
  return (
    <PageContainer size="compact">
      <PageHeader
        compact
        title={t("title")}
        backFallbackHref={ROUTES.palletSettings}
      >
        <IconButton
          label={t("poster")}
          pending={printing}
          keepFocusWhilePending
          disabled={readiness.kind !== "READY_TO_QUERY"}
          onClick={() => setPrinting(true)}
        >
          <Printer aria-hidden="true" />
        </IconButton>
      </PageHeader>
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <>
            <Signs key={warehouseId} warehouseId={warehouseId} />
            {printing ? (
              <Poster warehouseId={warehouseId} onDone={done} />
            ) : null}
          </>
        )}
      </QueryGate>
    </PageContainer>
  );
}

/** Whoever may not see the customers gets the signs without a company. */
function Poster({
  warehouseId,
  onDone,
}: {
  readonly warehouseId: string;
  readonly onDone: () => void;
}) {
  const mayRead = useCan("customers", "read");
  const board = useQuery(api.customers.signs.companies, mayRead ? {} : "skip");
  const outcome = useQuery(stockSettingsRefs.get, { warehouseId });
  const denied = outcome?.ok === false;
  useEffect(() => {
    if (denied) onDone();
  }, [denied, onDone]);
  if (!outcome?.ok || (mayRead && !board)) return null;
  const { rules } = outcome.value;
  return (
    <WallPoster
      signs={rules.nextSigns}
      languages={rules.floorLanguages}
      companies={(board?.ok ? board.value.companies : []).map(
        ({ code, name, colour, customers }) => ({
          ...{ code, name, colour },
          customer: customers.find((one) => one.colour !== undefined)?.colour,
        }),
      )}
      onDone={onDone}
    />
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
  const [wanted, setWanted] = useState<{
    readonly signs?: ChosenSigns;
    readonly languages?: ChosenLanguages;
  }>();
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
  const chosen = { ...rules.signs, ...wanted?.signs };
  const choose = (set: NonNullable<typeof wanted>) => {
    setWanted(set);
    const done = () => setWanted(undefined);
    save.run({ warehouseId, expectedVersion: version, set }, done, done);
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
              onChange={(on) => choose({ signs: { [fieldOf(sign)]: on } })}
            />
          </SettingRow>
        ))}
      </ul>
      <p className="text-xs text-muted">{t("why")}</p>
      <section className="space-y-1 pt-2">
        <h2 className="text-sm font-semibold">{t("languages")}</h2>
        <p className="text-xs text-muted">{t("languagesWhy")}</p>
        <ul className="divide-y divide-border">
          {FLOOR_LANGUAGES.map((language) => (
            <SettingRow
              key={language}
              mark={
                <span lang={language} className="w-16 text-base">
                  {LANGUAGE_WORDS[language]}
                </span>
              }
              title={t(`languageNames.${language}`)}
            >
              <AnimatedToggle
                label={t(`languageNames.${language}`)}
                checked={
                  wanted?.languages?.[language] ??
                  rules.floorLanguages.includes(language)
                }
                disabled={!mayChange || save.busy}
                onChange={(on) => choose({ languages: { [language]: on } })}
              />
            </SettingRow>
          ))}
        </ul>
      </section>
      <ErrorNotice message={save.failure?.message ?? null} />
    </div>
  );
}
