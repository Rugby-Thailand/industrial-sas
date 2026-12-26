import { useTranslations } from "next-intl";

import { DescriptionList } from "@/components/ui/DescriptionList";
import { Notice } from "@/components/ui/Notice";

/**
 * What another administrator changed while somebody was changing the same
 * list. Their own changes are still there, over what is stored now.
 */
export function ChangedMeanwhile({
  what,
  added,
  removed,
}: {
  readonly what: "role" | "member";
  /** In words, a line for each. */
  readonly added: readonly string[];
  readonly removed: readonly string[];
}) {
  const t = useTranslations("Access");
  if (added.length + removed.length === 0) return null;
  return (
    <Notice
      tone="warning"
      title={t(`meanwhile.${what}`)}
      testId="access-changed-meanwhile"
    >
      <DescriptionList
        layout="dense"
        className="max-h-32 overflow-y-auto"
        items={(
          [
            ["added", added],
            ["removed", removed],
          ] as const
        ).flatMap(([way, lines]) =>
          lines.length === 0
            ? []
            : [
                {
                  id: way,
                  label: t(`history.${way}`),
                  value: lines.map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  )),
                },
              ],
        )}
      />
    </Notice>
  );
}
