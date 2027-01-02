"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { RowList } from "@/components/ui/ListRow";
import { SectionCard } from "@/components/ui/SectionCard";
import type { RefValue } from "@/lib/convex/clientRef";
import { useRecordEditor } from "./CustomerRecordSheet";
import type { ProblemCustomer } from "./problemDraft";
import { NewProblemSheet } from "./ProblemForm";
import { ProblemRow } from "./ProblemRows";
import { ProblemSheet } from "./ProblemSheet";

type ProblemsOfCustomer = RefValue<
  typeof api.customers.problems.listOfCustomer
>;

/**
 * Rows for the problems nobody has dealt with yet, for Needs attention, and
 * the panel they open in, which must stay on the page beside them.
 */
export function useOpenProblems(problems: ProblemsOfCustomer | undefined) {
  const opened = useRecordEditor();
  return {
    rows: problems?.open.length
      ? problems.open.map((problem) => (
          <ProblemRow
            key={problem.problemId}
            ofCustomer
            problem={problem}
            onOpen={() => opened.edit(problem.problemId)}
          />
        ))
      : null,
    sheet: (
      <ProblemSheet
        ofCustomer
        control={opened.control}
        problemId={opened.key}
      />
    ),
  };
}

/** The customer's problems for the Details tab, the open ones first. */
export function ProblemsCard({
  customer,
  problems: { open, openMore, done, doneMore },
  canEdit,
}: {
  readonly customer: ProblemCustomer;
  readonly problems: ProblemsOfCustomer;
  readonly canEdit: boolean;
}) {
  const t = useTranslations("CustomerProblems");
  const opened = useRecordEditor();
  const added = useRecordEditor();
  return (
    <SectionCard
      title={t("title")}
      actions={
        canEdit ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => added.edit(null)}
          >
            <Plus aria-hidden="true" />
            {t("save")}
          </Button>
        ) : null
      }
    >
      {open.length || done.length ? (
        <RowList plain data-testid="customer-problems">
          {[...open, ...done].map((problem) => (
            <ProblemRow
              key={problem.problemId}
              ofCustomer
              problem={problem}
              onOpen={() => opened.edit(problem.problemId)}
            />
          ))}
        </RowList>
      ) : (
        <p className="text-sm text-muted">{t("none")}</p>
      )}
      {openMore || doneMore ? (
        <p className="text-xs text-muted">
          {[
            openMore && t("openMore", { count: open.length }),
            doneMore && t("doneMore", { count: done.length }),
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      ) : null}
      <ProblemSheet
        ofCustomer
        control={opened.control}
        problemId={opened.key}
      />
      {canEdit ? (
        <NewProblemSheet control={added.control} start={{ customer }} />
      ) : null}
    </SectionCard>
  );
}
