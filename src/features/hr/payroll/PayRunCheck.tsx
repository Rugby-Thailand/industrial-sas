"use client";

import { ArrowRight, CircleAlert, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Link } from "@/i18n/navigation";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useQuery } from "@/lib/convex/react";
import { HR_CODES, ROUTES } from "@/lib/navigation";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { WriteFeedback } from "../HrShared";
import { PayLock } from "../parts/PayLock";
import { shortName } from "../parts/shortName";
import { dayInPeriod } from "../periods/month";
import {
  useFreshAccess,
  type FreshAccess,
  type Shown,
} from "../useFreshAccess";
import { openEverybody, openRun, type RunAmounts } from "./amounts";
import { WithdrawnBankFile } from "./BankFiles";
import { ChangedPeople, type Choice } from "./ChangedPeople";
import { PayDay } from "./PayDay";
import { PayPeople, RowBars } from "./PayPeople";
import { Standing, TotalAndApproval } from "./PayRunApproval";
import { PaymentCount, RecordPayments } from "./PayRunPayments";
import {
  payRangeText,
  payStep,
  shortMonth,
  type PayRow,
  type PayRun,
} from "./payRun";
import { PaySteps, Working } from "./PayRunPrepare";
import { RunFiles } from "./RunFiles";
import { UnpaidDays } from "./UnpaidDays";
import type { RunWork } from "./useRunWork";

/** What a check lets somebody do with the people it lists. */
interface People {
  readonly run: PayRun;
  readonly work: RunWork;
}
interface Paying {
  /** The company pays from here; off until its months were compared. */
  readonly paymentsOn: boolean;
}

/**
 * A calculated run. Before a recent sign-in it shows only where it stands;
 * then the total, whose pay changed since last month, and one person's
 * amounts as bars. Once approved it has its files and its payments.
 */
export function PayRunCheck({
  run,
  work,
  paymentsOn,
  hasFund,
}: People & Paying & { readonly hasFund: boolean }) {
  // The amounts change with a calculation only, so they stay on the page
  // while the run is approved and paid.
  const access = useFreshAccess<RunAmounts>(
    `pay-run:${run._id}:${run.calculations ?? 0}`,
  );
  const approved = run.status === "CONFIRMED" || run.status === "PAID";
  return (
    <div className="space-y-5">
      <PaySteps current={payStep(run, true)} />
      <div className="space-y-1">
        {run.work ? <Working run={run} work={work} /> : null}
        <Standing run={run} work={work} />
        {approved ? <PaymentCount run={run} paymentsOn={paymentsOn} /> : null}
        <PayDay run={run} work={work} />
      </div>
      {work.pending ? null : (
        <WriteFeedback
          state={work.state}
          saved={null}
          onRetry={() => void work.retry()}
        />
      )}
      {approved ? null : <WithdrawnBankFile files={run.bankFiles} />}
      {approved ? null : <UnpaidDays run={run} work={work} />}
      <PaidPastEnd run={run} />
      {access.shown === null ? (
        <PayLock
          access={access}
          onOpen={() => void access.open(openRun(run))}
        />
      ) : (
        <Amounts
          run={run}
          work={work}
          paymentsOn={paymentsOn}
          access={access}
          shown={access.shown}
        />
      )}
      {approved ? (
        <RunFiles
          run={run}
          work={work}
          paymentsOn={paymentsOn}
          hasFund={hasFund}
        />
      ) : null}
      {/* All of it is decided by now: kept to be looked up. */}
      {approved ? <UnpaidDays run={run} work={work} /> : null}
      {run.status === "CALCULATED" ? <Again run={run} work={work} /> : null}
    </div>
  );
}

/**
 * People an earlier run paid for days after their last one, because that was
 * entered too late. Days only, so it needs no recent sign-in.
 */
function PaidPastEnd({ run }: { readonly run: PayRun }) {
  const t = useTranslations("Hr.payRun.pastEnd");
  const others = useTranslations("Hr.payRun");
  const { people, more } = run.paidPastEnd;
  if (people.length === 0) return null;
  return (
    <section
      aria-label={t("title")}
      className="space-y-1 text-sm leading-6 text-text"
      data-testid="hr-pay-past-end"
    >
      <h2 className="flex items-center gap-2 font-semibold">
        <CircleAlert
          aria-hidden="true"
          className="size-4 shrink-0 text-warning"
        />
        {t("title")}
      </h2>
      <p className="flex flex-wrap gap-x-4">
        {people.map((one) => (
          <span key={one.employeeId}>
            {t("person", { name: shortName(one.name), count: one.days })}
          </span>
        ))}
        {more === 0 ? null : (
          <span className="text-muted">
            {others("others", { count: more })}
          </span>
        )}
      </p>
      <p className="text-xs leading-5 text-muted">{t("hint")}</p>
    </section>
  );
}

/** Calculate once more, after something was put right elsewhere. */
function Again({ run, work }: People) {
  const t = useTranslations("Hr.payRun");
  const locale = useLocale();
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const outcome = useQuery(
    payrollRefs.proposal,
    canManage
      ? { payMonth: run.payMonth, part: run.part, runId: run._id }
      : "skip",
  );
  if (!canManage) return null;
  const dates = outcome?.ok && outcome.value.ok ? outcome.value : undefined;
  const news =
    dates === undefined
      ? []
      : [
          ...(dates.from === run.from && dates.to === run.to
            ? []
            : [
                t("datesChanged", {
                  range: payRangeText(dates.from, dates.to, locale),
                }),
              ]),
          ...(dates.payDate === run.payDate
            ? []
            : [
                t("payDay.changed", {
                  date: dayInPeriod(dates.payDate, locale),
                }),
              ]),
        ];
  return (
    <div className="-ml-2 space-y-1">
      <Button
        type="button"
        variant="ghost"
        pending={work.pending}
        disabled={work.locked}
        onClick={() => void work.calculate(run)}
        data-testid="hr-pay-again"
      >
        <RefreshCw aria-hidden="true" />
        {t("again")}
      </Button>
      {news.map((line) => (
        <p key={line} className="px-3 text-xs leading-5 text-muted">
          {line}
        </p>
      ))}
    </div>
  );
}

function Amounts({
  run,
  work,
  paymentsOn,
  access,
  shown,
}: People &
  Paying & {
    readonly access: FreshAccess<RunAmounts>;
    readonly shown: Shown<RunAmounts>;
  }) {
  const { totals, looked, everybody } = shown.value;
  const blocked = looked.filter((row) => row.attention === "BLOCKED");
  const changed = looked.filter((row) => row.attention === "CHANGED");
  const [picked, setPicked] = useState<Choice | null>(null);
  // In the first month nobody can be compared, so everybody is listed.
  const choice: Choice | null =
    picked ??
    (changed[0]
      ? { kind: "PERSON", id: changed[0].employeeId }
      : run.changes === undefined
        ? { kind: "EVERYONE" }
        : null);
  const choose = (next: Choice) => {
    setPicked(next);
    // The people who did not change are only a count until somebody asks.
    if (next.kind !== "PERSON" && next.kind !== "CHANGED" && !everybody)
      void access.open(openEverybody(run._id, shown), { keep: true });
  };
  const person =
    choice?.kind === "PERSON"
      ? changed.find((row) => row.employeeId === choice.id)
      : undefined;
  const wanted = (row: PayRow) =>
    choice?.kind === "CAUTION"
      ? row.warnings.includes(choice.code)
      : choice?.kind === "SAME"
        ? row.attention === "SAME"
        : row.attention !== "BLOCKED";
  const listed =
    choice?.kind === "CHANGED" ? changed : (everybody?.filter(wanted) ?? null);
  return (
    <div className="space-y-5" data-testid="hr-pay-amounts">
      <TotalAndApproval
        run={run}
        work={work}
        net={totals.net}
        until={shown.until}
      />
      {paymentsOn && (run.status === "CONFIRMED" || run.status === "PAID") ? (
        <RecordPayments run={run} work={work} access={access} shown={shown} />
      ) : null}
      {blocked.length > 0 ? (
        <Blocked run={run} work={work} rows={blocked} />
      ) : null}
      {run.changes === undefined ? null : (
        <ChangedPeople
          rows={changed}
          same={totals.employees - blocked.length - changed.length}
          since={run.changes.since}
          choice={choice}
          onChoose={choose}
        />
      )}
      {person === undefined ? null : <RowBars row={person} />}
      {choice === null || choice.kind === "PERSON" ? null : (
        <PayPeople
          key={choice.kind === "CAUTION" ? choice.code : choice.kind}
          rows={listed}
          pending={access.pending}
          total={
            choice.kind === "EVERYONE"
              ? totals.employees - blocked.length
              : undefined
          }
        />
      )}
      <Aside run={run} work={work} choice={choice} onChoose={choose} />
    </div>
  );
}

const ISSUES: ReadonlySet<string> = new Set([
  "SALARY_MISSING",
  "ATTENDANCE_NOT_CLOSED",
  "ATTENDANCE_RESULT_MISSING",
  "STATUTORY_RATE_MISSING",
  "NET_NEGATIVE",
  "ALREADY_PAID",
  "LEAVE_PAY_UNKNOWN",
]);

/** Where a reason is put right, for whoever may open that page. */
function useFixHref() {
  const canClose = useHrCan(HR_CODES.close);
  const canManage = useHrCan(PAYROLL_CODES.manage);
  return (issues: readonly string[]): string | null => {
    if (issues.includes("SALARY_MISSING"))
      return canManage ? ROUTES.hrSalaries : null;
    return canClose && issues.some((issue) => issue.startsWith("ATTENDANCE_"))
      ? ROUTES.hrPeriods
      : null;
  };
}

/** Who cannot be paid yet and why: put it right, or leave them out. */
function Blocked({
  run,
  work,
  rows,
}: People & { readonly rows: readonly PayRow[] }) {
  const t = useTranslations("Hr.payRun");
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const fixHref = useFixHref();
  const label = t("blocked", { count: rows.length });
  return (
    <section aria-label={label} className="space-y-1">
      <h2 className="flex items-center gap-2 text-sm leading-6 font-semibold text-text">
        <CircleAlert
          aria-hidden="true"
          className="size-4 shrink-0 text-warning"
        />
        {label}
      </h2>
      <RowList flush>
        {rows.map((row) => {
          const href = fixHref(row.issues);
          return (
            <ListRow
              key={row.employeeId}
              title={row.employeeName}
              facts={row.issues
                .map((issue) =>
                  t(`issue.${ISSUES.has(issue) ? issue : "OTHER"}`),
                )
                .join(" · ")}
              testId="hr-pay-blocked"
              actions={
                <>
                  {canManage && run.status === "CALCULATED" ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={work.locked}
                      aria-label={t("leaveOutName", { name: row.employeeName })}
                      onClick={() =>
                        void work.leaveOut(run, [
                          ...run.leftOut.map((one) => one.employeeId),
                          row.employeeId,
                        ])
                      }
                    >
                      {t("leaveOut")}
                    </Button>
                  ) : null}
                  {href === null ? null : (
                    <IconButton
                      asChild
                      label={t("fix", { name: row.employeeName })}
                    >
                      <Link href={href}>
                        <ArrowRight aria-hidden="true" />
                      </Link>
                    </IconButton>
                  )}
                </>
              }
            />
          );
        })}
      </RowList>
    </section>
  );
}

const CAUTIONS: ReadonlySet<string> = new Set([
  "PAYROLL_PROFILE_MISSING",
  "PAYMENT_DETAILS_MISSING",
  "TAX_OPENING_MISSING",
  "UNRECOVERED_BALANCE",
]);

/** Who is not in the run, and what is worth a look before it is approved. */
function Aside({
  run,
  work,
  choice,
  onChoose,
}: People & {
  readonly choice: Choice | null;
  readonly onChoose: (choice: Choice) => void;
}) {
  const t = useTranslations("Hr.payRun");
  const locale = useLocale();
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const cautions = run.cautions ?? [];
  const gone = run.changes?.gone.filter(
    ({ employeeId }) =>
      !run.leftOut.some((one) => one.employeeId === employeeId),
  );
  const first = run.changes === undefined;
  return (
    <div className="space-y-4 text-sm leading-6 empty:hidden">
      {cautions.length === 0 ? null : (
        <ul>
          {cautions.map(({ code, people }) => (
            <li key={code}>
              <Button
                type="button"
                variant="ghost"
                className="-ml-2 h-auto justify-start text-left whitespace-normal text-text"
                aria-pressed={
                  choice?.kind === "CAUTION" && choice.code === code
                }
                onClick={() =>
                  onChoose(
                    choice?.kind === "CAUTION" && choice.code === code && first
                      ? { kind: "EVERYONE" }
                      : { kind: "CAUTION", code },
                  )
                }
              >
                <CircleAlert aria-hidden="true" className="text-warning" />
                {t("cautionCount", {
                  what: t(`caution.${CAUTIONS.has(code) ? code : "OTHER"}`),
                  count: people,
                })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {gone === undefined || gone.length === 0 ? null : (
        <Names
          label={t("gone", { month: shortMonth(run.changes!.since, locale) })}
          more={run.changes?.goneMore}
        >
          {gone.map((one) => (
            <span key={one.employeeId}>{shortName(one.name)}</span>
          ))}
        </Names>
      )}
      {run.owing.people.length === 0 ? null : (
        <Names label={t("owing")} more={run.owing.more}>
          {run.owing.people.map((one) => (
            <span key={one.employeeId}>{shortName(one.name)}</span>
          ))}
        </Names>
      )}
      {run.leftOut.length === 0 ? null : (
        <Names label={t("leftOut")}>
          {run.leftOut.map((one) => (
            <span key={one.employeeId} className="flex items-center gap-1">
              {shortName(one.name)}
              {canManage && run.status === "CALCULATED" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={work.locked}
                  aria-label={t("bringBackName", { name: one.name })}
                  onClick={() =>
                    void work.leaveOut(
                      run,
                      run.leftOut
                        .filter((other) => other !== one)
                        .map((other) => other.employeeId),
                    )
                  }
                >
                  {t("bringBack")}
                </Button>
              ) : null}
            </span>
          ))}
        </Names>
      )}
    </div>
  );
}

function Names({
  label,
  more = 0,
  children,
}: {
  readonly label: string;
  /** People who are only counted. */
  readonly more?: number | undefined;
  readonly children: ReactNode;
}) {
  const t = useTranslations("Hr.payRun");
  return (
    <section aria-label={label}>
      <h2 className="text-[0.8125rem] leading-6 text-muted">{label}</h2>
      <div className="flex flex-wrap items-center gap-x-4 text-text">
        {children}
        {more === 0 ? null : (
          <span className="text-muted">{t("others", { count: more })}</span>
        )}
      </div>
    </section>
  );
}
