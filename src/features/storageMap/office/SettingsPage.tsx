"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { stockSettingsRefs } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { changeMapChoices, useMapChoices } from "../desk/mapChoices";
import { PanelPage } from "../desk/PanelPage";
import { Toggles } from "../parts/Choices";
import { TaskFailure } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useRights } from "../parts/useRights";
import { AreaLimits } from "./AreaLimits";
import { RuleFields } from "./RuleFields";
import { editRules, isInRange, shownRules, type RuleEdit } from "./rules";
import { SettingsLinks } from "./SettingsLinks";

type Saved = RefValue<typeof stockSettingsRefs.get>;

export function SettingsPage() {
  const t = useTranslations("StockOffice.settings");
  const { warehouseId } = useDesk();
  const outcome = useQuery(stockSettingsRefs.get, { warehouseId });
  if (outcome?.ok) return <Settings saved={outcome.value} />;
  return (
    <PanelPage title={t("title")}>
      <DataGate outcome={outcome}>{() => null}</DataGate>
    </PanelPage>
  );
}

function Settings({ saved }: { readonly saved: Saved }) {
  const t = useTranslations("StockOffice.settings");
  const { warehouseId, building } = useDesk();
  const { eventText } = useStockTexts();
  const { places: mayChange } = useRights();
  const [edit, setEdit] = useState<{
    readonly set: RuleEdit;
    /** What was on the screen when the first change was made. */
    readonly version: number;
  } | null>(null);
  const [tried, setTried] = useState(false);
  const task = useStockTask(stockSettingsRefs.save, {
    dirty: edit !== null,
    reset: () => setEdit(null),
  });
  const set = edit?.set;
  useMapLayer(useMemo(() => (set ? { rules: shownRules(set) } : null), [set]));
  const change = (part: RuleEdit) => {
    const next = editRules(saved.rules, { ...set, ...part });
    setEdit(
      Object.keys(next).length
        ? { set: next, version: edit?.version ?? saved.version }
        : null,
    );
  };
  const discard = () => {
    setEdit(null);
    setTried(false);
    task.clear();
  };
  const save = () => {
    if (!edit) return;
    setTried(true);
    const changes = shownRules(edit.set);
    const count = Object.keys(edit.set).length;
    if (Object.keys(changes).length !== count) return;
    task.act(
      {
        warehouseId,
        buildingId: building.id,
        // After that refusal the new values are on the screen: saving again
        // is a choice.
        expectedVersion:
          task.failure?.code === "SETTINGS_CHANGED_MEANWHILE"
            ? saved.version
            : edit.version,
        set: changes,
      },
      eventText({ key: "counts.settings", values: { changed: count } }),
      discard,
    );
  };
  return (
    <PanelPage
      title={t("title")}
      onSubmit={save}
      foot={
        edit ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={task.busy}
              onClick={discard}
            >
              {t("discard")}
            </Button>
            <Button type="submit" pending={task.busy}>
              {t("save")}
            </Button>
          </>
        ) : undefined
      }
    >
      <SettingsLinks />
      {mayChange ? null : <Notice title={t("readOnly")} />}
      <section aria-label={t("rules")}>
        <RuleFields
          rules={{ ...saved.rules, ...set }}
          onChange={change}
          disabled={!mayChange || task.busy}
          errorOf={(field) =>
            task.errorOf(field) ??
            (tried && set && set[field] === null && !isInRange(field, null)
              ? t("enterNumber")
              : undefined)
          }
        />
      </section>
      <TaskFailure task={task} />
      <AreaLimits />
      <YourView />
    </PanelPage>
  );
}

/** Only for this person, on this device. It counts at once. */
function YourView() {
  const t = useTranslations("StockOffice.settings.view");
  const { show } = useMapChoices();
  return (
    <Toggles
      label={t("title")}
      options={(["names", "sizes", "areas"] as const).map((part) => ({
        label: t(part),
        on: show[part],
        onChange: (on: boolean) =>
          changeMapChoices({ show: { ...show, [part]: on } }),
      }))}
    />
  );
}
