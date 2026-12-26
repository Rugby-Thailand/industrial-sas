"use client";

import { useTranslations } from "next-intl";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { PageHeader } from "@/components/ui/PageHeader";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { HR_CODES } from "@/lib/navigation";

import { HrGate, useHrBack } from "./HrShared";
import { AllPeriods } from "./periods/AllPeriods";
import { CreatePeriodForm } from "./periods/CreatePeriodForm";
import { MonthEnd } from "./periods/MonthEnd";

/**
 * Month end. The page is the month being closed; starting a period and
 * looking through every period are steps of their own, and Back returns.
 */
export function HrPeriodsScreen() {
  const t = useTranslations("Hr.periods");
  const back = useHrBack();
  const canClose = useHrCan(HR_CODES.close);
  const live = useHrAccess().timezoneSupported;
  const creation = useWorkflowStep(
    "periodCreate",
    "hr-period-create",
    canClose && live,
  );
  const all = useWorkflowStep("periodList", "hr-period-list", canClose);
  if (!creation.active && !all.active)
    return <MonthEnd onNew={creation.enter} onAll={all.enter} />;
  return (
    <>
      <PageHeader
        title={t(creation.active ? "createTitle" : "title")}
        {...back}
      />
      <HrGate code={HR_CODES.close} allowUnsupportedTimezone>
        {creation.active ? (
          <CreatePeriodForm onCancel={creation.back} />
        ) : (
          <AllPeriods />
        )}
      </HrGate>
    </>
  );
}
