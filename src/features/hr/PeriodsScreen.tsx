"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { PageHeader } from "@/components/ui/PageHeader";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { HR_CODES } from "@/lib/navigation";

import { HrGate, useHrBack } from "./HrShared";
import { AllPeriods } from "./periods/AllPeriods";
import { CreatePeriodForm } from "./periods/CreatePeriodForm";
import { MonthEnd, type MonthStep } from "./periods/MonthEnd";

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
  const step = creation.active || all.active;
  const top = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const [last, setLast] = useState<MonthStep>();
  const open = (next: MonthStep) => {
    pressed.current = true;
    setLast(next);
    (next === "new" ? creation : all).enter();
  };
  // Both are opened from the foot of the month and start at their own top. A
  // Back or reload into one keeps the place the browser restores.
  useEffect(() => {
    if (!step || !pressed.current) return;
    pressed.current = false;
    top.current?.scrollIntoView?.({ block: "start", behavior: "auto" });
    top.current?.focus({ preventScroll: true });
  }, [step]);
  if (!step) return <MonthEnd onStep={open} returnedFrom={last} />;
  const title = t(creation.active ? "createTitle" : "title");
  return (
    <div
      ref={top}
      tabIndex={-1}
      role="group"
      aria-label={title}
      className="scroll-mt-24 outline-none"
    >
      <PageHeader title={title} {...back} />
      <HrGate code={HR_CODES.close} allowUnsupportedTimezone>
        {creation.active ? (
          <CreatePeriodForm onCancel={creation.back} />
        ) : (
          <AllPeriods />
        )}
      </HrGate>
    </div>
  );
}
