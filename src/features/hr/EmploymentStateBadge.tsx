import { useTranslations } from "next-intl";

import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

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
