"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";

type Stage = "product" | "packing" | "labels" | "measure" | "storage";
type Counts = { total: number; measured: number; stored: number };

export function IntakeStages({
  stage,
  simplePacking,
  counts,
}: {
  stage: Stage;
  simplePacking?: boolean | undefined;
  counts?: Counts | undefined;
}) {
  const t = useTranslations("FinishedGoods.copy");
  const stages: { key: Stage; label: string }[] = [
    { key: "product", label: t("intake-product") },
    { key: "packing", label: t("intake-packing") },
    { key: "labels", label: t("intake-labels") },
    ...(simplePacking && stage !== "measure"
      ? []
      : [
          {
            key: "measure" as const,
            label: counts
              ? t("batch-intake-measured", {
                  done: counts.measured,
                  total: counts.total,
                })
              : t("intake-measure"),
          },
        ]),
    {
      key: "storage",
      label: counts
        ? t("batch-intake-stored", { done: counts.stored, total: counts.total })
        : t("intake-storage"),
    },
  ];
  return (
    <ol
      role="list"
      aria-label={t("creation-steps")}
      className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-snug"
    >
      {stages.map(({ key, label }, index) => (
        <li
          key={key}
          aria-current={key === stage ? "step" : undefined}
          className={
            key === stage
              ? "inline-flex items-center gap-2 font-semibold text-text"
              : "inline-flex items-center gap-2 text-muted"
          }
        >
          {index > 0 ? (
            <ChevronRight
              aria-hidden="true"
              className="size-3 shrink-0 text-muted"
            />
          ) : null}
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}
