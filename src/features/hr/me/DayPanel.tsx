"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { useHrQuery } from "@/hooks/useHrQuery";
import { Link } from "@/i18n/navigation";
import { hrRefs } from "@/lib/convex/hrApi";

import { useHrError } from "../HrShared";
import { KIND_ICON } from "../parts/requestKinds";
import { fixHref, SENT_HREF } from "../requests/look";
import { markOf, type MyDay } from "./dayMark";
import { DaySummary } from "./DaySummary";

const FixIcon = KIND_ICON.TIME_FIX;

/** The day already shows what it was, so these say only what follows. */
type ShortReason = "HR_DAY_ON_APPROVED_LEAVE" | "HR_PERIOD_CLOSED";
const SHORT: ReadonlySet<string> = new Set<ShortReason>([
  "HR_DAY_ON_APPROVED_LEAVE",
  "HR_PERIOD_CLOSED",
]);

/** The times of one day, and asking to fix them or why that cannot be. */
export function DayPanel({
  day,
  today,
  timezone,
}: {
  readonly day: MyDay;
  readonly today: string;
  readonly timezone: string;
}) {
  const mark = markOf(day);
  return (
    <DaySummary
      day={day}
      timezone={timezone}
      action={
        // Today is still running; the clock on Today is the way to end it.
        day.date === today && mark !== "FIX" && mark !== "WAITING" ? null : (
          <Fix day={day} urgent={mark === "FIX"} />
        )
      }
    />
  );
}

function Fix({
  day,
  urgent,
}: {
  readonly day: MyDay;
  /** A time is missing, so this is what the page is opened for. */
  readonly urgent: boolean;
}) {
  const t = useTranslations("Hr.month");
  const reasonOf = useHrError();
  const answer = useHrQuery(
    hrRefs.ownDays,
    { from: day.date, to: day.date },
    false,
  );
  const own = answer?.ok && answer.value.ok ? answer.value.items[0] : undefined;
  // Before the answer the button keeps its place, and says nothing yet.
  const code = own !== undefined && "noFix" in own ? own.noFix : undefined;
  if (answer !== undefined && code === undefined) return null;
  if (code === "CORRECTION_ALREADY_PENDING")
    return (
      <Button asChild variant="ghost" className="-mr-3 text-link">
        <Link href={SENT_HREF}>
          {t("seeRequest")}
          <ChevronRight aria-hidden="true" />
        </Link>
      </Button>
    );
  if (typeof code === "string")
    return (
      <p className="min-w-0 text-sm leading-6 text-muted">
        {SHORT.has(code) ? t(`why.${code as ShortReason}`) : reasonOf(code)}
      </p>
    );
  const words = (
    <>
      <FixIcon aria-hidden="true" />
      {t("askFix")}
    </>
  );
  const look = urgent
    ? { variant: "default" as const }
    : { variant: "ghost" as const, className: "-mr-3 text-link" };
  return code === undefined ? (
    <Button type="button" disabled {...look}>
      {words}
    </Button>
  ) : (
    <Button asChild {...look}>
      <Link href={fixHref(day.date)}>{words}</Link>
    </Button>
  );
}
