"use client";

import { useLocale, useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

const clock = (start: number, minutes: number) => {
  const total = (start + minutes) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};

/** The shift in the picture starts at eight. */
const START = 8 * 60;
const HATCHED =
  "bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--color-danger)_38%,transparent)_0_3px,color-mix(in_srgb,var(--color-danger)_12%,transparent)_3px_7px)]";

/**
 * Lateness as a bar along the start of a shift: on time, late, absent, and
 * very late where a company uses it. A picture of the order with its times,
 * not a scale: five minutes would be a hair beside four hours. Late from the
 * first minute draws no "on time" part.
 */
export function RuleBar({
  lateAfter,
  veryLateAfter = null,
  absentAfter,
}: {
  readonly lateAfter: number;
  readonly veryLateAfter?: number | null;
  readonly absentAfter: number | null;
}) {
  const t = useTranslations("Hr.settingsPages.bar");
  const locale = useLocale();
  const spoken = (minutes: number) => {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return [
      ...(hours === 0 ? [] : [t("hours", { count: hours })]),
      ...(rest === 0 && hours > 0 ? [] : [t("minutes", { count: rest })]),
    ].join(" ");
  };
  const parts = [
    ...(lateAfter === 0
      ? []
      : [
          {
            key: "onTime",
            from: 0,
            grow: 18 + Math.min(30, lateAfter) * 0.6,
            className: "bg-data-track text-text",
          },
        ]),
    {
      key: "late",
      from: lateAfter,
      grow: 20 + (Math.min(480, absentAfter ?? 480) / 480) * 24,
      className: "bg-warning text-surface",
    },
    ...(veryLateAfter === null
      ? []
      : [
          {
            key: "veryLate",
            from: veryLateAfter,
            grow: 22,
            className: "bg-danger text-surface",
          },
        ]),
    ...(absentAfter === null
      ? []
      : [
          {
            key: "absent",
            from: absentAfter,
            grow: 30,
            className: HATCHED,
          },
        ]),
  ];
  return (
    <div
      role="img"
      aria-label={new Intl.ListFormat(locale).format([
        t("spokenLate", { time: spoken(lateAfter) }),
        ...(veryLateAfter === null
          ? []
          : [t("spokenVeryLate", { time: spoken(veryLateAfter) })]),
        ...(absentAfter === null
          ? []
          : [t("spokenAbsent", { time: spoken(absentAfter) })]),
      ])}
      className="flex min-w-0"
    >
      {parts.map((part, index) => (
        <div
          key={part.key}
          data-part={part.key}
          style={{ flexGrow: part.grow }}
          className="min-w-0 basis-0 transition-[flex-grow] duration-200 motion-reduce:transition-none"
        >
          <div
            className={cn(
              "flex h-9 items-center justify-center text-[0.8125rem] leading-6 font-semibold whitespace-nowrap",
              index === 0 && "rounded-l-md",
              index === parts.length - 1 && "rounded-r-md",
              part.className,
            )}
          >
            <span
              className={cn(
                part.key === "absent" && "rounded bg-surface px-1.5 text-text",
              )}
            >
              {t(part.key)}
            </span>
          </div>
          <span className="mt-1 block text-xs leading-5 text-muted tabular-nums">
            {clock(START, part.from)}
          </span>
        </div>
      ))}
    </div>
  );
}
