"use client";

import type { ReactNode } from "react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import type { HrSettingsSection } from "@/lib/hrSettingsSections";

import { HrGate } from "../HrShared";
import { mayOpen, useSettingsAreas } from "./useSettingsAreas";

/** No permission has this name, so the shared gate shows its refusal. */
const NOBODY = "";

/**
 * Settings opens for whoever keeps the rules, the shifts or the two basic
 * roles; a page opens only for whoever may use it. The server decides again.
 */
export function SettingsGate({
  section,
  children,
}: {
  readonly section: HrSettingsSection | null;
  readonly children: ReactNode;
}) {
  const { status } = useHrAccess();
  const areas = useSettingsAreas();
  if (status === "READY" && areas.loading)
    return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  const allowed = mayOpen(section ?? "rest", areas);
  return (
    <HrGate code={allowed && areas.code !== null ? areas.code : NOBODY}>
      {children}
    </HrGate>
  );
}
