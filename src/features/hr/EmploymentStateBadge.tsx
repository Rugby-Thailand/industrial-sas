import { useLocale, useTranslations } from "next-intl";

import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

import { formatBusinessDate } from "./format";

export type EmploymentState =
  "PROBATION" | "ACTIVE" | "INACTIVE" | "RESIGNED" | "TERMINATED";

const STATE_TONE: Readonly<Record<EmploymentState, BadgeTone>> = {
  PROBATION: "warning",
  ACTIVE: "success",
  INACTIVE: "muted",
  RESIGNED: "muted",
  TERMINATED: "danger",
};

/** The truthful employment state, shared by the registry and the profile. */
export function EmploymentStateBadge({
  state,
}: {
  readonly state: EmploymentState;
}) {
  const t = useTranslations("Hr.employeeProfile");
  return <StatusBadge tone={STATE_TONE[state]} label={t(`state.${state}`)} />;
}

/** A last day that is planned, wherever the person is named. */
export function LastDayBadge({
  leaving,
}: {
  readonly leaving: { readonly lastDay: string; readonly failed: boolean };
}) {
  const t = useTranslations("Hr.leaving");
  const locale = useLocale();
  return (
    <StatusBadge
      tone={leaving.failed ? "danger" : "warning"}
      label={t(leaving.failed ? "badgeFailed" : "badge", {
        date: formatBusinessDate(leaving.lastDay, locale, { short: true }),
      })}
    />
  );
}
