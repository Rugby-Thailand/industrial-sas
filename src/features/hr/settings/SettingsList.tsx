"use client";

import {
  Banknote,
  BellRing,
  Building2,
  CalendarDays,
  CalendarRange,
  ClockAlert,
  ClockPlus,
  FileText,
  FingerprintPattern,
  Info,
  Layers,
  ListChecks,
  LogOut,
  MapPin,
  Megaphone,
  Plus,
  ReceiptText,
  ShieldCheck,
  TreePalm,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

import { useHrAccess } from "@/components/providers/HrAccessProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { StatusIcon } from "@/components/ui/StatusIcon";
import { hrRefs } from "@/lib/convex/hrApi";
import { useQuery } from "@/lib/convex/react";
import {
  SETTINGS_RULES,
  settingsPath,
  type HrSettingsSection,
} from "@/lib/hrSettingsSections";
import { ROUTES } from "@/lib/navigation";

import { SHIFT_LIST_ROUTE } from "../shifts/routes";
import type { OverviewOutcome, SettingsOverview } from "./overview";
import { mayOpen, useSettingsAreas } from "./useSettingsAreas";
import { useSettingsWords } from "./useSettingsWords";

type RowKey = Exclude<HrSettingsSection, "branches" | "leave-used"> | "shifts";

const ICONS: Readonly<Record<RowKey, LucideIcon>> = {
  late: ClockAlert,
  approvals: ListChecks,
  requests: Plus,
  places: MapPin,
  overtime: ClockPlus,
  leavers: LogOut,
  money: Banknote,
  rest: Layers,
  company: Building2,
  organization: UsersRound,
  holidays: CalendarDays,
  shifts: CalendarRange,
  leave: TreePalm,
  notices: Megaphone,
  payslips: ReceiptText,
  reminders: BellRing,
  documents: FileText,
  devices: FingerprintPattern,
  access: ShieldCheck,
  policy: Info,
};
const REST: readonly RowKey[] = [
  "company",
  "organization",
  "holidays",
  "shifts",
  "leave",
  "notices",
  "payslips",
  "reminders",
  "documents",
  "devices",
  "access",
  "policy",
];

const hrefOf = (key: RowKey) => {
  if (key === "shifts") return SHIFT_LIST_ROUTE;
  return key === "access" ? ROUTES.access : settingsPath(key);
};

/** A row's value, and whether it is set; null where nothing has to be. */
interface RowValue {
  readonly text: string;
  readonly set?: boolean;
}

/** Every rule on one line: what it is, its value now and if it is set. */
export function SettingsList({ rest = false }: { readonly rest?: boolean }) {
  const { t } = useSettingsWords();
  const access = useHrAccess();
  const areas = useSettingsAreas();
  const outcome = useQuery(
    hrRefs.settingsOverview,
    access.today == null ? "skip" : { today: access.today },
  ) as OverviewOutcome;
  const overview =
    outcome?.ok === true && outcome.value.ok ? outcome.value : undefined;
  const valueOf = useRowValues(overview);

  const orgWide = overview?.rules?.policies !== null;
  const shown = (key: RowKey) => {
    if (key === "shifts") return areas.schedule;
    if (key === "access") return areas.access;
    return (
      mayOpen(key, areas) &&
      (orgWide || !["leave", "notices", "payslips"].includes(key))
    );
  };
  const rules = SETTINGS_RULES.filter(shown);
  // Without a rule to keep, the short list would hold one row that opens
  // the other list; show that one straight away.
  const keys: readonly RowKey[] =
    rest || rules.length === 0 ? REST.filter(shown) : [...rules, "rest"];
  return (
    <div className="max-w-3xl space-y-3">
      {outcome?.ok === false ? (
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: outcome.requestId }}
        />
      ) : null}
      <RowList flush aria-label={t(rest ? "row.rest" : "list")}>
        {keys.map((key) => {
          const Icon = ICONS[key];
          const value = valueOf(key);
          return (
            <ListRow
              key={key}
              href={hrefOf(key)}
              leading={
                <Icon
                  aria-hidden="true"
                  className="size-5 shrink-0 text-muted"
                />
              }
              title={t(`row.${key}`)}
              // The line keeps its height until the value is here.
              facts={value?.text ?? "\u00a0"}
              status={
                value?.set === undefined ? null : (
                  <span className="flex items-center gap-1.5 text-xs leading-5 whitespace-nowrap text-text">
                    {t(value.set ? "set" : "todo")}
                    <StatusIcon
                      plain
                      tone={value.set ? "success" : "warning"}
                    />
                  </span>
                )
              }
              testId={`hr-settings-row-${key}`}
            />
          );
        })}
      </RowList>
    </div>
  );
}

function useRowValues(overview: SettingsOverview | undefined) {
  const { t, date, late, overtime, reminders, steps } = useSettingsWords();
  const { timezone } = useHrAccess();
  const rules = overview?.rules;
  const from = (day: string | null | undefined): RowValue =>
    day == null
      ? { text: t("notOn"), set: false }
      : { text: t("inUseFrom", { date: date(day) }), set: true };

  return (key: RowKey): RowValue | undefined => {
    if (key === "access") return { text: t("value.access") };
    if (key === "policy") return { text: timezone ?? "" };
    if (key === "rest") return { text: t("value.rest") };
    if (overview === undefined) return undefined;
    if (key === "shifts")
      return overview.shifts === null
        ? undefined
        : {
            text: t("value.shifts", { count: overview.shifts }),
            set: overview.shifts > 0,
          };
    if (key === "holidays")
      return overview.holiday === null
        ? { text: t("value.noHoliday"), set: false }
        : {
            text: `${date(overview.holiday.date)} · ${overview.holiday.name}`,
            set: true,
          };
    if (rules == null) return undefined;
    switch (key) {
      case "late":
        return rules.late === null
          ? { text: t("notOn"), set: false }
          : {
              text: late(rules.late.after, rules.late.absentAfter),
              set: true,
            };
      case "approvals":
        return { text: steps(rules.approvals), set: true };
      case "requests":
        // Leave and Time fix are always on, so they count on both sides.
        return {
          text: t("value.requests", {
            on: rules.requestsOn + 2,
            total: rules.requestsTotal + 2,
          }),
          set: true,
        };
      case "places": {
        const missing = rules.places.filter(({ set }) => !set);
        if (rules.places.length > 0 && missing.length === 0)
          return { text: t("value.places"), set: true };
        return {
          text:
            missing.length === rules.places.length
              ? t("value.noPlace")
              : missing.length === 1
                ? t("value.placeMissing", { site: missing[0]!.name })
                : t("value.placesMissing", { count: missing.length }),
          set: false,
        };
      }
      case "overtime":
        return rules.overtime === null
          ? { text: t("value.legalRates"), set: true }
          : { text: overtime(rules.overtime), set: true };
      case "leavers":
        return rules.leavers.from === null
          ? { text: t("notOn"), set: false }
          : {
              text:
                rules.leavers.days === 0
                  ? t("value.leaversSameDay")
                  : t("value.leavers", { count: rules.leavers.days }),
              set: true,
            };
      case "money":
        // Both are a choice: a company may pay neither through the app.
        return {
          text: [
            rules.money.expenseTypes === 0
              ? t("value.noExpense")
              : t("value.expenseTypes", { count: rules.money.expenseTypes }),
            t(rules.money.advances ? "value.advanceOn" : "value.advanceOff"),
          ].join(" · "),
        };
      case "company":
        return rules.company === null
          ? { text: t("value.noCompany"), set: false }
          : {
              text: `${rules.company} · ${t("value.branches", { count: rules.branches })}`,
              set: true,
            };
      case "organization":
        return {
          text: `${t("value.departments", { count: rules.departments })} · ${t("value.positions", { count: rules.positions })}`,
          set: rules.departments > 0,
        };
      case "leave":
        return from(rules.policies?.leave);
      case "notices":
        return from(rules.policies?.notices);
      case "payslips":
        return from(rules.policies?.payslips);
      case "reminders":
        return { text: reminders(rules.reminders.in, rules.reminders.out) };
      case "documents":
        return { text: rules.documentExample };
      case "devices":
        return { text: t("value.devices", { count: rules.devices }) };
      default:
        return undefined;
    }
  };
}
