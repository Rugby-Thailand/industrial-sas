"use client";

import {
  CalendarDays,
  CircleAlert,
  CircleCheck,
  FileText,
  FileWarning,
  History,
  IdCard,
  MessageCircle,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { useHrQuery } from "@/hooks/useHrQuery";
import { useMyLine } from "@/hooks/useMyLine";
import { hrRefs } from "@/lib/convex/hrApi";
import { mePath, ROUTES } from "@/lib/navigation";

import { monthEnd } from "../parts/MonthGrid";
import { RowIcon } from "../parts/RowIcon";
import { shortDate } from "../parts/shortDate";
import { markOf } from "./dayMark";
import { useOwnLetters } from "./useOwnLetters";

const ROWS = "max-w-3xl [--row-height:3rem]";

/** Everything about me, a line each; what needs me shows in its line. */
export function MeRows() {
  const t = useTranslations("Hr.profile");
  const { today } = useHrAccess();
  return (
    <RowList flush className={ROWS}>
      <ListRow
        leading={<RowIcon icon={History} />}
        title={t("time")}
        {...(today === undefined ? {} : { status: <ToFix today={today} /> })}
        href={ROUTES.hrTime}
      />
      <ListRow
        leading={<RowIcon icon={IdCard} />}
        title={t("details")}
        href={mePath("details")}
      />
      <ListRow
        leading={<RowIcon icon={CalendarDays} />}
        title={t("holidays")}
        {...(today === undefined
          ? {}
          : { status: <NextHoliday today={today} /> })}
        href={ROUTES.hrHolidays}
      />
      <ListRow
        leading={<RowIcon icon={FileText} />}
        title={t("documents")}
        href={mePath("documents")}
      />
      <LettersRow />
    </RowList>
  );
}

/** Warning letters, only for somebody who has one. */
function LettersRow() {
  const t = useTranslations("Hr.profile");
  const words = useTranslations("Hr.myLetters");
  const { letters, waiting } = useOwnLetters();
  return letters.length === 0 ? null : (
    <ListRow
      leading={<RowIcon icon={FileWarning} />}
      title={t("letters")}
      status={
        waiting.length === 0 ? null : (
          <span className="flex items-center gap-1.5 text-sm leading-6 text-text">
            <CircleAlert
              aria-hidden="true"
              className="size-[18px] text-danger"
            />
            {words("waiting")}
          </span>
        )
      }
      href={mePath("letters")}
    />
  );
}

/** Days of this month without a time, so somebody opens the month. */
function ToFix({ today }: { readonly today: string }) {
  const t = useTranslations("Hr.profile");
  const month = today.slice(0, 7);
  const answer = useHrQuery(
    hrRefs.myTime,
    { from: `${month}-01`, to: monthEnd(month) },
    false,
  );
  const days = answer?.ok && answer.value.ok ? answer.value.days : [];
  const count = days.filter((day) => markOf(day) === "FIX").length;
  return count === 0 ? null : (
    <span className="flex items-center gap-1.5 text-sm leading-6 text-text">
      <CircleAlert aria-hidden="true" className="size-[18px] text-danger" />
      {t("toFix", { count })}
    </span>
  );
}

function NextHoliday({ today }: { readonly today: string }) {
  const t = useTranslations("Hr.profile");
  const locale = useLocale();
  const year = Number(today.slice(0, 4));
  const current = useHrQuery(hrRefs.holidays, { year }, false);
  const now = current?.ok && current.value.ok ? current.value : undefined;
  // After the last one of this year comes the first one of the next.
  const over = now?.nextHoliday === null;
  const following = useHrQuery(
    hrRefs.holidays,
    over ? { year: year + 1 } : "skip",
    false,
  );
  const next =
    now?.nextHoliday ??
    (following?.ok && following.value.ok ? following.value.nextHoliday : null);
  return next == null ? null : (
    <span className="text-sm leading-6 text-muted" title={next.name}>
      {t("next", { date: shortDate(next.date, locale) })}
    </span>
  );
}

/** Shown only with Staff LINE and at least one chat topic. */
export function LineRow() {
  const t = useTranslations("Hr.profile");
  const line = useMyLine();
  if (!line) return null;
  const linked = line.status === "linked";
  return (
    <RowList flush className={`${ROWS} border-t border-border`}>
      <ListRow
        leading={<RowIcon icon={MessageCircle} />}
        title={t("myLine")}
        status={
          <span className="flex items-center gap-1.5 text-sm leading-6 text-text">
            {linked ? (
              <CircleCheck
                aria-hidden="true"
                className="size-[18px] text-success"
              />
            ) : null}
            {t(linked ? "lineLinked" : "lineNotLinked")}
          </span>
        }
        href={ROUTES.myLine}
        testId="hr-profile-my-line"
      />
    </RowList>
  );
}
