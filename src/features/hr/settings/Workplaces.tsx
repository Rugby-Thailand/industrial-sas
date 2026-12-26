"use client";

import { useId, useState, type ReactNode } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { EmptyState } from "@/components/ui/EmptyState";
import { Label } from "@/components/ui/label";
import { TabList, tabPanelProps } from "@/components/ui/Tabs";
import { guardedNavigate } from "@/lib/navigationGuard";

import { HrSiteSelect } from "../HrSiteSelect";
import { useSettingsWords } from "./useSettingsWords";

/** More workplaces than this do not fit a strip of tabs. */
const MOST_TABS = 6;

/**
 * Settings that each workplace has for itself: its tabs, or a list where
 * there are many. One workplace needs neither.
 */
export function Workplaces({
  surface,
  children,
}: {
  readonly surface: string;
  /** Keyed by the workplace, so nothing typed moves to another one. */
  readonly children: (siteId: string) => ReactNode;
}) {
  const { t } = useSettingsWords();
  const id = useId();
  const { sites, sitesComplete } = useHrAccess();
  const [chosen, setChosen] = useState<string | null>(null);
  const siteId = chosen ?? sites[0]?.id;
  // Unsaved changes belong to one workplace, so leaving it asks first.
  const open = (value: string) => guardedNavigate(() => setChosen(value));
  if (siteId === undefined) return <EmptyState title={t("noWorkplace")} />;
  const page = (
    <div key={siteId} className="space-y-4">
      {children(siteId)}
    </div>
  );
  if (sitesComplete !== false && sites.length === 1)
    return <div className="max-w-3xl">{page}</div>;
  if (sitesComplete === false || sites.length > MOST_TABS)
    return (
      <div className="max-w-3xl space-y-4">
        <div className="max-w-sm">
          <Label htmlFor={`${id}-site`} className="sr-only">
            {t("workplace")}
          </Label>
          <HrSiteSelect
            id={`${id}-site`}
            surface={surface}
            value={siteId}
            onChange={open}
            placeholder={t("workplace")}
            emptyLabel={t("noWorkplace")}
          />
        </div>
        {page}
      </div>
    );
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <TabList
        id={id}
        label={t("workplace")}
        tabs={sites.map((site) => ({ value: site.id, label: site.name }))}
        value={siteId}
        onValueChange={open}
        onePanel
        low
      />
      <div {...tabPanelProps(id, siteId, { shared: true })}>{page}</div>
    </div>
  );
}
