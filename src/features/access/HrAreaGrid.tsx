"use client";

import {
  Banknote,
  CalendarCheck2,
  CalendarRange,
  ClockCheck,
  FileWarning,
  FingerprintPattern,
  Hourglass,
  IdCard,
  Megaphone,
  ReceiptText,
  SlidersHorizontal,
  TreePalm,
  UserRound,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";

import { CheckboxField } from "@/components/ui/CheckboxControl";
import { keepWords } from "@/features/hr";
import { cn } from "@/lib/utils";

import {
  HR_AREAS,
  hrArea,
  levelOf,
  withExtra,
  withLevel,
  type HrArea,
  type HrAreaKey,
  type HrLevel,
} from "./hrAreas";
import { chatTopicOf, RoleChatLevel, type RoleChat } from "./RoleChatLevel";

const ICONS: Readonly<Record<HrAreaKey, LucideIcon>> = {
  hrSelfService: UserRound,
  hrTeamReview: UsersRound,
  hrPeople: Users,
  hrPrivate: FingerprintPattern,
  hrWarnings: FileWarning,
  hrRequests: ClockCheck,
  hrSchedule: CalendarRange,
  companyHolidays: TreePalm,
  hrPeriods: CalendarCheck2,
  hrAnnouncements: Megaphone,
  hrPayroll: Banknote,
  hrPayslipFiles: ReceiptText,
  hrBasicRoles: IdCard,
  hrRules: SlidersHorizontal,
};
const AREAS: readonly HrArea[] = HR_AREAS.map(hrArea);
const LEVELS = ["none", "view", "edit"] as const satisfies readonly HrLevel[];

/** The part's name and three choices of one touch target each. */
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_repeat(3,2.75rem)] items-center";

/**
 * The HR parts of a role: None, View or Edit for each, and ticks for what is
 * neither, such as approving pay. A built-in role shows only what it opens.
 */
export function HrAreaGrid({
  codes,
  pendingCodes,
  readOnly,
  disabled,
  chat,
  onChange,
}: {
  readonly codes: readonly string[];
  /** Codes that wait for a second administrator. */
  readonly pendingCodes: readonly string[];
  readonly readOnly: boolean;
  readonly disabled: boolean;
  /** Undefined where the organization has no Chat. */
  readonly chat?: RoleChat | undefined;
  readonly onChange: (codes: readonly string[]) => void;
}) {
  const t = useTranslations("Access");
  const name = useId();
  const held = new Set(codes);
  const waiting = new Set(pendingCodes);
  const cellsOf = (area: HrArea) => [
    ...(area.read === undefined ? [] : [area.read]),
    ...area.edit,
    ...area.extras,
  ];
  const shown = readOnly
    ? AREAS.filter((area) => cellsOf(area).some(({ code }) => held.has(code)))
    : AREAS;
  if (shown.length === 0)
    return (
      <p className="py-3 text-sm leading-6 text-muted">{t("levels.nothing")}</p>
    );
  return (
    <div>
      {readOnly ? null : (
        <div
          aria-hidden="true"
          className={cn(
            COLUMNS,
            // The rows run past one phone screen, and dots need their words.
            "sticky top-0 z-10 border-b border-border bg-background py-1 text-center text-xs leading-5 text-muted",
          )}
        >
          <span />
          {LEVELS.map((level) => (
            <span key={level}>{t(`levels.${level}`)}</span>
          ))}
        </div>
      )}
      <ul className="divide-y divide-border">
        {shown.map((area) => {
          const Icon = ICONS[area.key];
          const label = t(`features.${area.key}`);
          const level = levelOf(area, held);
          const waits = cellsOf(area).some(({ code }) => waiting.has(code));
          const extras = readOnly
            ? area.extras.filter(({ code }) => held.has(code))
            : area.extras;
          const title = (
            <span className="flex min-w-0 items-center gap-3 py-1.5">
              <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />
              <span className="min-w-0 text-sm leading-6 font-medium text-text">
                {keepWords(label)}
                {level === "some" && !readOnly ? (
                  <span className="font-normal text-muted">
                    {" · "}
                    {t("levels.some")}
                  </span>
                ) : null}
                {waits ? (
                  <span className="flex items-center gap-1 text-xs leading-5 font-normal text-pending">
                    <Hourglass aria-hidden="true" className="size-3.5" />
                    {t("levels.waiting")}
                  </span>
                ) : null}
              </span>
            </span>
          );
          return (
            <li key={area.key} data-testid={`access-hr-area-${area.key}`}>
              {readOnly ? (
                <div className="flex min-h-11 items-center justify-between gap-3">
                  {title}
                  <span className="shrink-0 text-right text-sm leading-6 text-text">
                    {[
                      ...(level === "none" ? [] : [t(`levels.${level}`)]),
                      ...extras.map((cell) =>
                        t(`actions.${cell.action as "approve"}`),
                      ),
                    ].map((word) => (
                      <span key={word} className="block">
                        {word}
                      </span>
                    ))}
                  </span>
                </div>
              ) : area.levels.length === 0 ? (
                title
              ) : (
                <div role="radiogroup" aria-label={label} className={COLUMNS}>
                  {title}
                  {LEVELS.map((one) =>
                    area.levels.includes(one) ? (
                      <label
                        key={one}
                        className="grid min-h-touch cursor-pointer place-items-center has-disabled:cursor-not-allowed"
                      >
                        <input
                          type="radio"
                          name={`${name}-${area.key}`}
                          className="size-4.5 accent-link focus-ring"
                          aria-label={t(`levels.${one}`)}
                          checked={level === one}
                          disabled={disabled}
                          onChange={() => onChange(withLevel(area, codes, one))}
                        />
                      </label>
                    ) : (
                      <span key={one} />
                    ),
                  )}
                </div>
              )}
              {readOnly || extras.length === 0 ? null : (
                <div className="-mt-1 flex flex-wrap gap-x-5 pl-8">
                  {extras.map((cell) => {
                    const action = t(`actions.${cell.action as "approve"}`);
                    return (
                      <CheckboxField
                        key={cell.code}
                        label={action}
                        aria-label={t("grid.cellAriaLabel", {
                          action,
                          feature: label,
                        })}
                        checked={held.has(cell.code)}
                        disabled={disabled}
                        onChange={(event) =>
                          onChange(withExtra(codes, cell, event.target.checked))
                        }
                      />
                    );
                  })}
                </div>
              )}
              {chat !== undefined && chatTopicOf(chat, area.key) ? (
                <div className="flex items-center gap-2 pb-2 pl-8 text-sm text-text">
                  <span className="text-muted">{t("grid.columns.chat")}</span>
                  <RoleChatLevel
                    chat={chat}
                    rowId={area.key}
                    feature={label}
                    readOnly={readOnly}
                    pending={disabled}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
