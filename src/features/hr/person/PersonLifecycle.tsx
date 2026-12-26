"use client";

import { BadgeCheck, UserMinus, UserPlus, type LucideIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { useHrAccess, useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/CountBadge";
import { Disclosure } from "@/components/ui/Disclosure";
import { Notice } from "@/components/ui/Notice";
import { HR_CODES } from "@/lib/navigation";

import type { EmploymentState } from "../EmploymentStateBadge";
import { formatBusinessDate, formatDateTime } from "../format";
import { LifecycleForm } from "./LifecycleForm";
import { PersonDialog } from "./PersonDialog";

interface LifecycleEvent {
  readonly id: string;
  readonly type:
    "PROBATION_CONFIRMED" | "RESIGNED" | "TERMINATED" | "REINSTATED";
  readonly effectiveDate: string;
  readonly reason?: string;
  readonly recordedAt: number;
  readonly recordedByName: string | null;
}
export interface Lifecycle {
  readonly today: string | null;
  readonly state: EmploymentState;
  readonly version: number;
  readonly employmentStartDate: string;
  readonly latestEffectiveDate?: string;
  readonly firstEffectiveDate?: string;
  readonly probationEndDate?: string;
  readonly probationConfirmedDate?: string;
  readonly separation?: {
    readonly type: "RESIGNATION" | "TERMINATION";
    readonly lastWorkingDate: string;
    /** Only for people who manage employees. */
    readonly reason?: string;
  };
  readonly complete: boolean;
  readonly events: readonly LifecycleEvent[];
}
export type LifecycleKind = "CONFIRM_PROBATION" | "OFFBOARD" | "REINSTATE";

const ICONS: Readonly<Record<LifecycleKind, LucideIcon>> = {
  CONFIRM_PROBATION: BadgeCheck,
  OFFBOARD: UserMinus,
  REINSTATE: UserPlus,
};

/** What may happen next to somebody in this state. */
function nextSteps(lifecycle: Lifecycle): readonly LifecycleKind[] {
  if (lifecycle.separation !== undefined) return ["REINSTATE"];
  return lifecycle.state === "PROBATION"
    ? ["CONFIRM_PROBATION", "OFFBOARD"]
    : ["OFFBOARD"];
}

/** Passing probation, leaving and coming back, for people who manage them. */
export function PersonLifecycle({
  employeeId,
  lifecycle,
}: {
  readonly employeeId: string;
  readonly lifecycle: Lifecycle;
}) {
  const t = useTranslations("Hr.employeeProfile");
  const canManage = useHrCan(HR_CODES.peopleManage);
  // A form keeps the exact state and version it opened with.
  const [target, setTarget] = useState<{
    readonly kind: LifecycleKind;
    readonly opened: Lifecycle;
  } | null>(null);
  // Forward reopens the form this entry belonged to.
  const last = useRef<LifecycleKind>("OFFBOARD");
  const open = (kind: LifecycleKind) => {
    last.current = kind;
    setTarget({ kind, opened: lifecycle });
  };
  return (
    <div className="space-y-2" data-testid="hr-employee-lifecycle">
      <LifecycleHistory lifecycle={lifecycle} />
      {canManage ? (
        <div className="flex flex-wrap gap-x-2 gap-y-2.5">
          {nextSteps(lifecycle).map((kind) => {
            const Icon = ICONS[kind];
            return (
              <Button
                key={kind}
                type="button"
                variant="outline"
                onClick={() => open(kind)}
              >
                <Icon aria-hidden="true" />
                {t(`action.${kind}`)}
              </Button>
            );
          })}
        </div>
      ) : null}
      <PersonDialog
        open={target !== null}
        title={target === null ? "" : t(`action.${target.kind}`)}
        description={target === null ? "" : t(`dialogHint.${target.kind}`)}
        onOpenChange={(next) => (next ? open(last.current) : setTarget(null))}
      >
        {(form) =>
          target === null ? null : (
            <>
              {target.opened.version === lifecycle.version ? null : (
                <Notice tone="warning" title={t("sessionStale")} />
              )}
              <LifecycleForm
                kind={target.kind}
                employeeId={employeeId}
                opened={target.opened}
                {...form}
              />
            </>
          )
        }
      </PersonDialog>
    </div>
  );
}

function LifecycleHistory({ lifecycle }: { readonly lifecycle: Lifecycle }) {
  const t = useTranslations("Hr.employeeProfile");
  const locale = useLocale();
  const timezone = useHrAccess().timezone ?? "Asia/Bangkok";
  if (lifecycle.events.length === 0) return null;
  return (
    <Disclosure
      plain
      label={t("history")}
      badge={<CountBadge count={lifecycle.events.length} />}
    >
      <ol
        className="space-y-2 pb-2 text-sm leading-6"
        data-testid="hr-lifecycle-history"
      >
        {lifecycle.events.map((event) => (
          <li key={event.id} className="text-muted">
            <span className="font-medium text-text">
              {t(`event.${event.type}`)}
            </span>
            {" · "}
            {t("effective", {
              date: formatBusinessDate(event.effectiveDate, locale),
            })}
            {event.reason ? (
              <span className="block break-words text-text">
                {event.reason}
              </span>
            ) : null}
            <span className="block text-xs leading-5">
              {t("recorded", {
                at: formatDateTime(event.recordedAt, locale, timezone),
                name: event.recordedByName ?? "—",
              })}
            </span>
          </li>
        ))}
      </ol>
      {lifecycle.complete ? null : (
        <p className="pb-2 text-xs text-muted">{t("historyTruncated")}</p>
      )}
    </Disclosure>
  );
}
