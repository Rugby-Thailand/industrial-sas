"use client";

import { useTranslations } from "next-intl";
import { ListRow } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useBusinessDateText } from "@/hooks/useBusinessClock";
import type { ProblemRow as Row } from "./customerRecords";
import { PROBLEM_ICONS } from "./ProblemParts";
import { usePieces } from "./ProblemSheet";

/** One problem in a list; on the customer's own page without their name. */
export function ProblemRow({
  problem,
  ofCustomer = false,
  onOpen,
}: {
  readonly problem: Row;
  readonly ofCustomer?: boolean;
  readonly onOpen: () => void;
}) {
  const t = useTranslations("CustomerProblems");
  const pieces = usePieces();
  const date = useBusinessDateText();
  const { kind, quantity, responsible, done } = problem;
  const Icon = PROBLEM_ICONS[kind];
  return (
    <ListRow
      onOpen={onOpen}
      leading={
        <Icon aria-hidden="true" className="size-5 shrink-0 text-muted" />
      }
      title={
        ofCustomer ? problem.words : (problem.customer.name ?? t("noName"))
      }
      facts={[
        t(`kinds.${kind}`),
        quantity && pieces(quantity),
        date(problem.receivedOn),
        problem.photos > 0 && t("photoCount", { count: problem.photos }),
      ]
        .filter(Boolean)
        .join(" · ")}
      status={
        done ? (
          <StatusBadge
            tone="success"
            label={
              done.what === "OTHER" ? t("isDone") : t(`fixes.${done.what}`)
            }
          />
        ) : responsible.left ? (
          <StatusBadge tone="warning" label={t("nobody")} />
        ) : (
          <StatusBadge
            tone={responsible.isMe ? "accent" : "muted"}
            label={
              responsible.isMe ? t("you") : (responsible.name ?? t("noName"))
            }
          />
        )
      }
    >
      {ofCustomer ? null : (
        <span className="line-clamp-2 text-sm leading-5 wrap-anywhere">
          {problem.words}
        </span>
      )}
    </ListRow>
  );
}
