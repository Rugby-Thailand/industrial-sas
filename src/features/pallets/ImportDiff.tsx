"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { useStockCommand } from "@/features/storageKit";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { useDayWords } from "./useDayWords";

/**
 * Where a job is not what the last import said, because somebody changed it
 * here. One tap takes the value of the import, by the same change as the form.
 */
export function ImportDiff({
  warehouseId,
  job,
  mayPlan,
}: {
  readonly warehouseId: string;
  readonly job: PackJob;
  readonly mayPlan: boolean;
}) {
  const t = useTranslations("PalletsOffice.import");
  const format = useFormatter();
  const { full } = useDayWords();
  const change = useStockCommand(packJobRefs.change);
  if (!job.differs.length) return null;
  return (
    <ul className="space-y-0.5">
      {job.differs.map(({ field, value, label }) => (
        <li key={field} className="flex flex-wrap items-center gap-x-2 text-xs">
          <span className="min-w-0 wrap-anywhere text-warning">
            {t("says", {
              field: t(`field.${field}`),
              value:
                label ??
                (field === "deliveryOn"
                  ? full(String(value))
                  : typeof value === "number"
                    ? format.number(value)
                    : value),
            })}
          </span>
          {/* The number and the product stay on packed pallets. */}
          {mayPlan &&
          !(job.started && (field === "number" || field === "productId")) ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={change.busy}
              onClick={() =>
                change.run(
                  {
                    warehouseId,
                    jobId: job.id,
                    rev: job.rev,
                    [field]: value,
                  } as never,
                  () => undefined,
                )
              }
            >
              {t("take")}
            </Button>
          ) : null}
        </li>
      ))}
      <ErrorNotice message={change.failure?.message ?? null} />
    </ul>
  );
}
