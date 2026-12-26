"use client";

import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ROUTES } from "@/lib/navigation";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { InlineAsk } from "../parts/InlineAsk";
import { shortName } from "../parts/shortName";
import { shortMonth, type PayMonth, type PayRun } from "./payRun";
import type { RunWork } from "./useRunWork";

/** The page of a run that pays only some people, inside its month. */
export const ownRunHref = (payMonth: string, runId: string) =>
  `${ROUTES.hrPayroll}?month=${payMonth}&run=${encodeURIComponent(runId)}`;

const NAMES = 3;
/** “สมชาย จ., มาลี ส. +2”: who a run is for. */
export function namesOf(run: Pick<PayRun, "people" | "chosen">): string {
  const names = run.people.slice(0, NAMES).map((one) => shortName(one.name));
  const more = (run.chosen ?? 0) - names.length;
  return `${names.join(", ")}${more > 0 ? ` +${more}` : ""}`;
}

/** Runs for just some people: those of the month, and older ones to finish. */
export function OwnRuns({ month }: { readonly month: PayMonth }) {
  const t = useTranslations("Hr.payRun.own");
  const locale = useLocale();
  if (month.own.length === 0) return null;
  return (
    <section aria-label={t("title")} className="space-y-1">
      <h2 className="text-sm leading-6 font-semibold text-text">
        {t("title")}
      </h2>
      <RowList flush>
        {month.own.map((run) => (
          <ListRow
            key={run._id}
            title={<span className="font-normal">{namesOf(run)}</span>}
            facts={
              run.payMonth === month.payMonth
                ? undefined
                : t("of", { month: shortMonth(run.payMonth, locale) })
            }
            status={
              <span className="text-[0.8125rem] leading-5 text-muted">
                {t(`is.${run.status}`)}
              </span>
            }
            href={ownRunHref(run.payMonth, run._id)}
            testId="hr-pay-own-run"
          />
        ))}
      </RowList>
    </section>
  );
}

/** Over such a run: who it is for, and the way to drop it again. */
export function OwnRunHead({
  run,
  work,
  onDropped,
}: {
  readonly run: PayRun;
  readonly work: RunWork;
  readonly onDropped: () => void;
}) {
  const t = useTranslations("Hr.payRun.own");
  const canManage = useHrCan(PAYROLL_CODES.manage);
  const [asking, setAsking] = useState(false);
  const canDrop =
    canManage &&
    run.work === null &&
    (run.status === "DRAFT" || run.status === "CALCULATED");
  if (asking && canDrop)
    return (
      <div className="border-y border-border py-2">
        <InlineAsk question={t("ask")}>
          <IconButton
            label={t("keep")}
            disabled={work.pending}
            onClick={() => setAsking(false)}
          >
            <X aria-hidden="true" />
          </IconButton>
          <Button
            type="button"
            pending={work.pending}
            disabled={work.locked}
            onClick={() =>
              void work.drop(run).then((done) => {
                if (done.kind === "SAVED") onDropped();
              })
            }
            data-testid="hr-pay-drop-yes"
          >
            {t("drop")}
          </Button>
        </InlineAsk>
      </div>
    );
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3">
      <p className="text-sm leading-6 font-medium text-text">
        {t("only", { names: namesOf(run) })}
      </p>
      {canDrop ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={work.locked}
          onClick={() => setAsking(true)}
          data-testid="hr-pay-drop"
        >
          {t("drop")}
        </Button>
      ) : null}
    </div>
  );
}
