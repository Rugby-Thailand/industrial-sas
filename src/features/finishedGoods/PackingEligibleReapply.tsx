"use client";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/Notice";
import { Link } from "@/i18n/navigation";
import { panel, useFGText } from "./shared";
import type { ReapplyBlock } from "./packingRows";

export type ReapplyUnit = {
  unitId: string;
  label: string;
  before: string;
  after: string;
};

/**
 * Locked created batch: which edited units can still be saved on their own,
 * which are locked (with a link to that exact unit), and why anything else
 * cannot be saved separately. Writing happens only after the review dialog.
 */
export function PackingEligibleReapply({
  eligible,
  locked,
  blocks,
  issue,
  ready,
  manageHref,
  summary,
  onReview,
}: {
  eligible: readonly ReapplyUnit[];
  locked: readonly ReapplyUnit[];
  blocks: readonly ReapplyBlock[];
  issue: string;
  ready: boolean;
  /**
   * The in-scope batch management page. Locked units cannot be corrected
   * from a unit link (correction requires an editable unit), so they are
   * inspected there with their lock reasons.
   */
  manageHref: string;
  /** Exportable unsaved work; omitted where the changed-batch review has it. */
  summary?: string;
  onReview: () => void;
}) {
  const { t } = useFGText();
  const reason: Record<ReapplyBlock, string> = {
    IDENTITY: t("copy.reapply-identity-unproven"),
    ROWS: t("copy.reapply-units-added-or-removed"),
    GLOBAL: t("copy.reapply-batch-wide-value-changed"),
    CONFLICT: t("copy.reapply-saved-version-changed-an-edited-unit"),
    SUBTOTAL: t("copy.reapply-subtotal-not-conserved"),
  };
  return (
    <section
      className={`${panel} space-y-3 text-sm`}
      aria-label={t("copy.save-edited-units-that-are-still-available")}
    >
      <h2 className="text-base font-semibold">
        {t("copy.save-edited-units-that-are-still-available")}
      </h2>
      {eligible.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-medium">{t("copy.still-available")}</h3>
          <ul className="list-disc space-y-1 pl-5">
            {eligible.map((unit) => (
              <li key={unit.unitId}>
                {unit.label}: {unit.after}
              </li>
            ))}
          </ul>
        </div>
      )}
      {locked.length > 0 && (
        <div className="space-y-1">
          <h3 className="font-medium">
            {t("copy.locked-edits-stay-in-this-draft")}
          </h3>
          <ul className="list-disc space-y-1 pl-5">
            {locked.map((unit) => (
              <li key={unit.unitId}>
                {unit.label}: {unit.after}
              </li>
            ))}
          </ul>
          <p className="text-muted">
            {t("copy.locked-units-are-reserved-moving-stored-or-supporting")}{" "}
            <Link className="text-link underline" href={manageHref}>
              {t("copy.view-locked-units-in-batch-management")}
            </Link>
          </p>
        </div>
      )}
      {blocks.map((block) => (
        <Notice key={block} tone="warning" title={reason[block]} />
      ))}
      {issue && <Notice tone="warning" title={issue} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!ready} onClick={onReview}>
          {t("copy.review-available-unit-changes")}
        </Button>
        {summary !== undefined && (
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              void navigator.clipboard?.writeText(summary).catch(() => {
                // The summary stays readable below when the clipboard is unavailable.
              })
            }
          >
            {t("copy.copy-unsaved-summary")}
          </Button>
        )}
      </div>
      {summary !== undefined && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-link">
            {t("copy.unsaved-work-summary")}
          </summary>
          <pre className="whitespace-pre-wrap text-muted">{summary}</pre>
        </details>
      )}
    </section>
  );
}
