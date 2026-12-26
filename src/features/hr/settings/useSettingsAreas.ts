"use client";

import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { useCan } from "@/hooks/useCan";
import type { HrSettingsSection } from "@/lib/hrSettingsSections";
import { HR_CODES } from "@/lib/navigation";

export interface SettingsAreas {
  readonly rules: boolean;
  readonly schedule: boolean;
  readonly roles: boolean;
  readonly holidays: boolean;
}

/** What this person may do in settings, each with its own permission. */
export function useSettingsAreas(): SettingsAreas & {
  /** The two cells outside the HR areas are not known yet. */
  readonly loading: boolean;
  /** A held code that lets the page's shared checks run, or null. */
  readonly code: string | null;
} {
  const { permissions } = useHrAccess();
  const grants = useEffectiveGrants();
  const roles = useCan("hrBasicRoles", "update");
  const holidays = useCan("companyHolidays", "read");
  const rules = permissions.includes(HR_CODES.rules);
  const schedule = permissions.includes(HR_CODES.schedule);
  return {
    rules,
    schedule,
    roles,
    holidays,
    loading: grants !== null && !grants.ready,
    code: rules
      ? HR_CODES.rules
      : schedule
        ? HR_CODES.schedule
        : roles
          ? (permissions[0] ?? null)
          : null,
  };
}

/** Whether one page of settings may be opened. */
export function mayOpen(
  section: HrSettingsSection,
  areas: SettingsAreas,
): boolean {
  if (section === "access") return areas.roles;
  if (section === "holidays") return areas.holidays;
  if (section === "rest" || section === "policy")
    return areas.rules || areas.schedule || areas.roles;
  return areas.rules;
}
