"use client";

import { ArrowRight, PackageCheck, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { Link } from "@/i18n/navigation";
import { mapPutAwayPath } from "@/lib/storageMapPaths";
import type { changedCompletion } from "./packingDraft";

type UnitAction = { id: string; label: string; href: string };

const secondaryAction =
  "justify-start px-0 text-[0.8rem] font-medium whitespace-normal text-muted underline hover:text-text";

function PrimaryLink({
  href,
  label,
  arrow = false,
}: {
  href: string;
  label: string;
  arrow?: boolean;
}) {
  return (
    <Button
      asChild
      variant="link"
      size="sm"
      className="max-w-full p-0 no-underline hover:no-underline md:min-h-8"
    >
      <Link href={href} className="group/primary">
        <span className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-primary-border bg-primary px-2.5 py-1 text-[0.8rem] whitespace-normal text-primary-foreground group-hover/primary:bg-primary-hover">
          <span>{label}</span>
          {arrow ? <ArrowRight className="size-3.5" aria-hidden /> : null}
        </span>
      </Link>
    </Button>
  );
}

export function PackingCompletion({
  summary,
  units,
  simplePacking,
  warehouseId,
  labelMap,
  productHref,
  onReviewBatch,
  onPrepareAnother,
}: {
  summary: string;
  units: readonly UnitAction[];
  simplePacking: boolean;
  /** The warehouse, when it is not the one in use. */
  warehouseId?: string | undefined;
  labelMap: {
    retired: readonly { id: string; code: string }[];
    replacements: readonly { id: string; code: string }[];
  } | null;
  productHref: string;
  onReviewBatch: () => void;
  onPrepareAnother: () => void;
}) {
  const t = useTranslations("FinishedGoods");
  return (
    <div className="max-w-2xl space-y-2">
      <div className="flex items-center gap-2 text-sm font-medium">
        <PackageCheck className="size-5 shrink-0 text-success" aria-hidden />
        <p>{summary}</p>
      </div>
      <p className="text-sm text-muted">
        {simplePacking
          ? t(
              "copy.scan-a-package-label-on-the-storage-map-then-choose-its-spot",
            )
          : t("copy.choose-a-spot-for-each-unit-on-the-storage-map")}
      </p>
      {labelMap && labelMap.retired.length > 0 && (
        <div className="space-y-2 text-sm">
          <p>{t("copy.replace-retired-package-labels-before-storage")}</p>
          <p>
            {labelMap.retired.map((unit) => unit.code).join(", ")} →{" "}
            {labelMap.replacements.map((unit) => unit.code).join(", ")}
          </p>
          <p className="text-muted">
            {t("copy.labels-map-to-replacement-group")}
          </p>
        </div>
      )}
      <ul className="flex flex-col items-start md:flex-row md:flex-wrap md:items-center md:gap-x-4">
        {units.map((unit, index) => (
          <li key={unit.id} className="max-w-full">
            {!simplePacking && index === 0 ? (
              <PrimaryLink href={unit.href} label={unit.label} arrow />
            ) : (
              <Button
                asChild
                variant="link"
                size="sm"
                className="max-w-full justify-start gap-1.5 px-0 text-[0.8rem] font-medium whitespace-normal underline"
              >
                <Link href={unit.href}>
                  <span>{unit.label}</span>
                  <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-x-4 border-t border-border pt-1">
        {simplePacking ? (
          <PrimaryLink
            href={mapPutAwayPath(warehouseId)}
            label={t("copy.put-away-on-the-map")}
          />
        ) : (
          <Button asChild variant="link" size="sm" className={secondaryAction}>
            <Link href={productHref}>{t("copy.product-and-batches")}</Link>
          </Button>
        )}
        <Button
          variant="link"
          size="sm"
          className={secondaryAction}
          onClick={onReviewBatch}
        >
          {t("copy.review-or-edit-this-batch")}
        </Button>
        <Button
          variant="link"
          size="sm"
          className={secondaryAction}
          onClick={onPrepareAnother}
        >
          <Plus className="size-3.5" aria-hidden />
          {t("copy.prepare-another-batch")}
        </Button>
      </div>
    </div>
  );
}

/** Replaces a completed result that no longer describes its batch. */
export function ChangedCompletion({
  change,
  onLoadLatest,
}: {
  change: NonNullable<ReturnType<typeof changedCompletion>>;
  onLoadLatest: () => void;
}) {
  const t = useTranslations("FinishedGoods");
  return (
    <Notice
      tone="warning"
      title={t(change.title)}
      body={t(change.body)}
      action={
        <Button onClick={onLoadLatest}>{t("copy.load-latest-batch")}</Button>
      }
    />
  );
}
