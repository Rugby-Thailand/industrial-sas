"use client";

import { ArrowRight } from "lucide-react";
import { useQuery } from "convex/react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { IntakeStages } from "./IntakeStages";
import { intakeUnitPath } from "./intakeNavigation";
import { batchPath, useCanManage, useUnitText } from "./shared";

export function BatchIntakeProgress({
  warehouseId,
  palletId,
  batchId,
  storageFormat,
  stage = "storage",
  replaceReceipt = false,
}: {
  warehouseId: string;
  palletId: string;
  batchId?: string | undefined;
  storageFormat?: string | undefined;
  stage?: "measure" | "storage";
  replaceReceipt?: boolean;
}) {
  const { t } = useUnitText(storageFormat);
  const canManage = useCanManage();
  const outcome = useQuery(fgRefs.batchIntakeProgress, {
    warehouseId,
    palletId,
  });
  if (!outcome?.ok || !outcome.value) return null;

  const progress = outcome.value;
  if (batchId && batchId !== progress.batchId) return null;
  const next =
    stage === "storage" && canManage && progress.currentStored
      ? progress.next
      : null;
  const finished =
    stage === "storage" &&
    progress.currentStored &&
    progress.stored === progress.total;
  const href = next
    ? intakeUnitPath(next, progress.batchId, progress.simplePacking)
    : undefined;
  return (
    <section aria-label={t("copy.batch-intake-progress")} className="mb-3">
      <IntakeStages
        stage={stage}
        counts={progress}
        simplePacking={progress.simplePacking}
      />
      {(next && href) || finished ? (
        <div className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
          <p>
            {t("copy.batch-intake-row", {
              row: progress.row,
              total: progress.total,
            })}
          </p>
          {next && href ? (
            <Button asChild size="sm">
              <Link href={href} replace={replaceReceipt}>
                {t("copy.batch-intake-next", {
                  code: next.code,
                  row: next.row,
                })}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </Button>
          ) : (
            <Button asChild variant="link" size="sm" className="px-0">
              <Link href={batchPath(progress.batchId)} replace={replaceReceipt}>
                {t("copy.batch-intake-open-batch")}
              </Link>
            </Button>
          )}
        </div>
      ) : null}
    </section>
  );
}
