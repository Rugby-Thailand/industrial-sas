"use client";

import {
  Baby,
  CalendarDays,
  Clock,
  HeartHandshake,
  History,
  HousePlus,
  ShieldHalf,
  Thermometer,
  TreePalm,
  UserCheck,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { Disclosure } from "@/components/ui/Disclosure";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import type { RefValue } from "@/lib/convex/clientRef";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { settingsPath } from "@/lib/hrSettingsSections";
import { ROUTES } from "@/lib/navigation";

import {
  thailandDefaults,
  type PolicyConfig,
} from "../../../../convex/model/hr/policy";
import { DayNumber } from "./DayNumber";
import { Loaded } from "./Loaded";
import { SaveBar } from "./SaveBar";
import { useSettingsWords } from "./useSettingsWords";
import { useVersionedDraft } from "./useVersionedDraft";

type Rules = Extract<RefValue<typeof hrRefs.leaveRules>, { readonly ok: true }>;
type DayField = keyof Rules["days"];

const FIRST: readonly { field: DayField; icon: LucideIcon }[] = [
  { field: "annualDays", icon: TreePalm },
  { field: "sickPaidDays", icon: Thermometer },
  { field: "personalDays", icon: UserRound },
];
const OTHERS: readonly { field: DayField; icon: LucideIcon }[] = [
  { field: "firstYearAnnualDays", icon: TreePalm },
  { field: "maternityDays", icon: Baby },
  { field: "maternityPaidDays", icon: Baby },
  { field: "spouseDays", icon: HeartHandshake },
  { field: "newbornCareDays", icon: HousePlus },
  { field: "newbornCarePayPercent", icon: HousePlus },
  { field: "militaryPaidDays", icon: ShieldHalf },
];
const ALL = [...FIRST, ...OTHERS];
/** The least the law allows; leave never starts below it. */
const LAW: PolicyConfig = thailandDefaults();

const icon = (Icon: LucideIcon, tone = "text-muted") => (
  <Icon aria-hidden="true" className={`size-5 shrink-0 ${tone}`} />
);

/** The company's leave days, and the one button that switches leave on. */
export function LeaveSettings() {
  return (
    <Loaded outcome={useQuery(hrRefs.leaveRules, {})}>
      {(rules: Rules) => <LeaveForm rules={rules} />}
    </Loaded>
  );
}

function LeaveForm({ rules }: { readonly rules: Rules }) {
  const { t: page } = useSettingsWords();
  const { t, date } = useLeaveWords();
  const id = useId();
  const save = useMutation(hrRefs.saveLeaveRules);
  const on = rules.start !== null;
  // A slip may be put right for as long as nobody has used the rules.
  const day =
    on && (rules.open || rules.from! > rules.today) ? rules.from! : rules.today;
  const { draft, dirty, write, change, submit, retry } = useVersionedDraft({
    intent: "leave-rules",
    saved: { days: rules.days, from: day },
    version: rules.version,
    stale: "POLICY_STALE",
    asIs: !on,
  });
  const least = (field: DayField) =>
    rules.open || !on ? LAW[field] : Math.max(LAW[field], rules.days[field]);
  const most = (field: DayField) =>
    field === "newbornCarePayPercent"
      ? 100
      : field === "maternityPaidDays"
        ? Math.min(366, draft.days.maternityDays)
        : 366;
  const wrong = ALL.find(({ field }) => {
    const value = draft.days[field];
    return (
      !Number.isInteger(value) || value < least(field) || value > most(field)
    );
  })?.field;
  const problem =
    draft.from === ""
      ? page("dateMissing")
      : wrong !== undefined
        ? t("range", {
            what: t(`days.${wrong}`),
            least: least(wrong),
            most: most(wrong),
          })
        : on && !dirty
          ? t("onFrom", { date: date(rules.start!) })
          : undefined;
  const row = ({ field, icon: Icon }: (typeof ALL)[number]) => (
    <ListRow
      key={field}
      leading={icon(Icon)}
      title={t(`days.${field}`)}
      facts={t(`per.${field}`)}
      actions={
        <DayNumber
          label={t(`days.${field}`)}
          value={draft.days[field]}
          least={least(field)}
          most={most(field)}
          disabled={write.locked}
          onChange={(value) =>
            change({ ...draft, days: { ...draft.days, [field]: value } })
          }
        />
      }
    />
  );
  return (
    <form
      noValidate
      className="max-w-3xl space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit((requestId, expectedVersion) =>
          save({ requestId, expectedVersion, ...draft }),
        );
      }}
    >
      <RowList flush aria-label={t("list")}>
        {FIRST.map(row)}
      </RowList>
      <Disclosure
        plain
        keepMounted
        label={t("others")}
        {...(wrong !== undefined && OTHERS.some((item) => item.field === wrong)
          ? { open: true }
          : {})}
      >
        <RowList flush>{OTHERS.map(row)}</RowList>
        <ul className="space-y-1 pt-3 text-xs leading-5 text-muted">
          {rules.sources.map((source) => (
            <li key={source.url}>
              <a
                className="text-link underline underline-offset-4"
                href={source.url}
                target="_blank"
                rel="noreferrer"
              >
                {source.title}
              </a>
            </li>
          ))}
        </ul>
      </Disclosure>
      {on ? <AfterStart start={rules.start!} /> : null}
      <SaveBar
        state={write.state}
        onRetry={retry}
        problem={problem}
        note={
          on
            ? t("onFrom", { date: date(rules.start!) })
            : draft.from > rules.today
              ? t("startsLater", { date: date(draft.from) })
              : t("startsNow")
        }
        locked={write.locked}
        label={on ? undefined : t("turnOn")}
        start={
          <label
            htmlFor={`${id}-from`}
            className="flex items-center gap-2 text-sm leading-6"
          >
            {t("from")}
            <Input
              id={`${id}-from`}
              type="date"
              required
              min={rules.open && day < rules.today ? day : rules.today}
              value={draft.from}
              disabled={write.locked}
              className="min-h-9 w-auto min-w-0 px-2 py-1"
              onChange={(event) =>
                change({ ...draft, from: event.target.value })
              }
            />
          </label>
        }
      />
    </form>
  );
}

/** What can be done once leave is on, and what would still stop somebody. */
function AfterStart({ start }: { readonly start: string }) {
  const { t, date, some } = useLeaveWords();
  const outcome = useQuery(hrRefs.leaveChecks, {});
  const checks =
    outcome?.ok === true && outcome.value.ok ? outcome.value : undefined;
  const missing: {
    key: string;
    icon: LucideIcon;
    facts: string;
    href: string;
  }[] =
    checks === undefined
      ? []
      : [
          ...(checks.holidays.length > 0
            ? [
                {
                  key: "holidays",
                  icon: CalendarDays,
                  facts: some(checks.holidays, checks.holidays.length),
                  href: settingsPath("holidays"),
                },
              ]
            : []),
          ...(checks.week.count > 0
            ? [
                {
                  key: "week",
                  icon: Clock,
                  facts: some(checks.week.names, checks.week.count),
                  href: ROUTES.hrEmployees,
                },
              ]
            : []),
          ...(checks.approver.count > 0
            ? [
                {
                  key: "approver",
                  icon: UserCheck,
                  facts: some(checks.approver.names, checks.approver.count),
                  href: ROUTES.hrEmployees,
                },
              ]
            : []),
        ];
  return (
    <>
      <RowList flush aria-label={t("after")}>
        <ListRow
          leading={icon(History)}
          title={t("used.title")}
          facts={t("used.facts", { date: date(start) })}
          href={settingsPath("leave-used")}
        />
        {missing.map((item) => (
          <ListRow
            key={item.key}
            leading={icon(item.icon, "text-warning")}
            title={t(`missing.${item.key}`)}
            facts={item.facts}
            href={item.href}
          />
        ))}
      </RowList>
      {checks?.complete === false ? (
        <p className="text-sm leading-6 text-muted">
          {t("someChecked", { count: checks.people })}
        </p>
      ) : null}
    </>
  );
}

/** Dates, and names as people say them: a few, then how many more. */
function useLeaveWords() {
  const { date } = useSettingsWords();
  const t = useTranslations("Hr.leaveSettings");
  const some = (names: readonly string[], count: number): string => {
    const shown = names.slice(0, 3);
    // Thai names hold spaces, so only a comma tells them apart.
    const list = shown.join(", ");
    return count > shown.length
      ? t("andMore", { names: list, count: count - shown.length })
      : list;
  };
  return { t, date, some };
}
