"use client";

import { ArrowRight } from "lucide-react";
import { useQuery } from "convex/react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import { packageScanPath } from "@/lib/navigation";
import { IntakeStages } from "./IntakeStages";
import {
  batchPath,
  measurePath,
  palletPath,
  storagePath,
  useCanManage,
  useUnitText,
} from "./shared";

export function BatchIntakeProgress({
  warehouseId,
  palletId,
  storageFormat,
  stage = "storage",
}: {
  warehouseId: string;
  palletId: string;
  storageFormat?: string | undefined;
  stage?: "measure" | "storage";
}) {
  const { t } = useUnitText(storageFormat);
  const canManage = useCanManage();
  const outcome = useQuery(fgRefs.batchIntakeProgress, {
    warehouseId,
    palletId,
  });
  if (!outcome?.ok || !outcome.value) return null;

  const progress = outcome.value;
  const next =
    stage === "storage" && canManage && progress.currentStored
      ? progress.next
      : null;
  const finished =
    stage === "storage" &&
    progress.currentStored &&
    progress.stored === progress.total;
  let href;
  if (next) {
    if (next.status === "RESERVED") href = palletPath(next.palletId);
    else if (progress.simplePacking)
      href = packageScanPath({ unitId: next.palletId });
    else
      href = next.needsDimensions
        ? measurePath(next.palletId)
        : storagePath(next.palletId);
  }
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
              <Link href={href}>
                {t("copy.batch-intake-next", {
                  code: next.code,
                  row: next.row,
                })}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </Button>
          ) : (
            <Button asChild variant="link" size="sm" className="px-0">
              <Link href={batchPath(progress.batchId)}>
                {t("copy.batch-intake-open-batch")}
              </Link>
            </Button>
          )}
        </div>
      ) : null}
    </section>
  );
}
