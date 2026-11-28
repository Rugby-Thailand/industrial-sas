"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { Notice } from "@/components/ui/Notice";
import { choiceTargetClassName } from "@/components/ui/CheckboxControl";
import { panel, useFGText } from "./shared";
import type { PackingMerge, PackingMergeKey } from "./packingRows";

export type PackingMergeChoice = "local" | "remote";
export type PackingMergeItem = {
  key: PackingMergeKey;
  label: string;
  local: string;
  remote: string;
};

/**
 * Inline review of a draft whose batch changed elsewhere. Nothing is written:
 * applying only rebuilds the local draft on the authoritative revision, and
 * the normal save/confirm path rechecks revision, locks and conservation.
 */
export function PackingConflictReview({
  merge,
  describe,
  legacy,
  eligible,
  lockedUnits,
  summary,
  manageHref,
  onApply,
  onLoadLatest,
}: {
  merge: PackingMerge;
  describe: (key: PackingMergeKey) => PackingMergeItem;
  legacy: boolean;
  eligible: boolean;
  lockedUnits: number;
  summary: string;
  /** Locked created batch: eligible units are repacked in batch management. */
  manageHref?: string;
  onApply: (
    choices: Partial<Record<PackingMergeKey, PackingMergeChoice>>,
  ) => void;
  onLoadLatest: () => void;
}) {
  const { t, tr } = useFGText();
  const [choices, setChoices] = useState<
    Partial<Record<PackingMergeKey, PackingMergeChoice>>
  >({});
  const unresolved = merge.conflicts.some((key) => !choices[key]);
  const list = (keys: readonly PackingMergeKey[], side: "local" | "remote") => (
    <ul className="list-disc space-y-1 pl-5">
      {keys.map((key) => {
        const item = describe(key);
        return (
          <li key={key} className="whitespace-pre-line">
            {item.label}: {item[side]}
          </li>
        );
      })}
    </ul>
  );
  return (
    <section
      className={`${panel} space-y-4`}
      aria-label={t("copy.this-batch-changed-in-another-session")}
    >
      <Notice
        tone="warning"
        title={t("copy.this-batch-changed-in-another-session")}
        body={
          legacy
            ? t(
                "copy.this-draft-has-no-saved-baseline-every-difference-needs-a-choice",
              )
            : t("copy.compare-your-draft-with-the-saved-version")
        }
      />
      <p className="text-sm font-medium" role="status">
        {tr(
          `${merge.kept.length} draft edits kept · ${merge.updated.length} saved changes · ${merge.conflicts.length} need a choice`,
          `เก็บการแก้ไขของคุณ ${merge.kept.length} · การเปลี่ยนแปลงที่บันทึกแล้ว ${merge.updated.length} · ต้องเลือก ${merge.conflicts.length}`,
        )}
      </p>
      {!eligible && (
        <Notice
          tone="danger"
          title={t(
            "copy.your-changes-cannot-be-applied-while-units-are-reserved-moving-or-stored",
          )}
          body={
            lockedUnits > 0
              ? tr(
                  `${lockedUnits} locked. Copy the summary, then load the latest batch.`,
                  `ล็อกอยู่ ${lockedUnits} หน่วย คัดลอกสรุปแล้วโหลดชุดล่าสุด`,
                )
              : tr(
                  "Copy the summary, then load the latest batch.",
                  "คัดลอกสรุปแล้วโหลดชุดล่าสุด",
                )
          }
        />
      )}
      {merge.kept.length > 0 && (
        <div className="space-y-1 text-sm">
          <h3 className="font-medium">{t("copy.kept-from-your-draft")}</h3>
          {list(merge.kept, "local")}
        </div>
      )}
      {merge.updated.length > 0 && (
        <div className="space-y-1 text-sm">
          <h3 className="font-medium">
            {t("copy.taken-from-the-saved-version")}
          </h3>
          {list(merge.updated, "remote")}
        </div>
      )}
      {merge.conflicts.map((key) => {
        const item = describe(key);
        return (
          <fieldset
            key={key}
            disabled={!eligible}
            className="space-y-1 rounded-md border border-border p-3 text-sm"
          >
            <legend className="px-1 font-medium">
              {item.label} · {t("copy.changed-in-both-choose-one")}
            </legend>
            {(["local", "remote"] as const).map((side) => (
              <label
                key={side}
                className={`${choiceTargetClassName} whitespace-pre-line`}
              >
                <input
                  type="radio"
                  className="size-4 accent-link focus-ring"
                  name={`packing-merge-${key}`}
                  checked={choices[key] === side}
                  onChange={() => setChoices({ ...choices, [key]: side })}
                />
                {side === "local" ? t("copy.keep-mine") : t("copy.use-saved")}:{" "}
                {item[side]}
              </label>
            ))}
          </fieldset>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={!eligible || unresolved}
          onClick={() => onApply(choices)}
        >
          {t("copy.apply-to-the-latest-version")}
        </Button>
        {manageHref && (
          <Button asChild variant="outline">
            <Link href={manageHref}>
              {t("copy.repack-available-units-in-batch-management")}
            </Link>
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onLoadLatest}>
          {t("copy.load-latest-batch")}
        </Button>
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
      </div>
      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center text-link">
          {t("copy.unsaved-work-summary")}
        </summary>
        <pre className="whitespace-pre-wrap text-muted">{summary}</pre>
      </details>
    </section>
  );
}
