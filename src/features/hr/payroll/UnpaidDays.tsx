"use client";

import { CircleAlert, MoreHorizontal, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";

import { useHrCan } from "@/components/providers/HrAccessProvider";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow, RowList } from "@/components/ui/ListRow";
import type { RefValue } from "@/lib/convex/clientRef";
import { payrollRefs } from "@/lib/convex/payrollApi";
import { useQuery } from "@/lib/convex/react";
import { PAYROLL_CODES } from "@/lib/navigationHr";

import { ownRunHref } from "./OwnRuns";
import { PayReason } from "./PayReason";
import { payRangeText, shortMonth, type PayRun } from "./payRun";
import type { RunWork } from "./useRunWork";

type Unpaid = Extract<
  RefValue<typeof payrollRefs.unpaidDays>,
  { ok: true }
>["items"][number];
interface Shared {
  readonly run: PayRun;
  readonly work: RunWork;
  readonly canSettle: boolean;
}

/**
 * Employed days before the run that nobody was paid for. Whoever prepares pay
 * says what becomes of them; the approver sees who said it and why. Names and
 * days only, so it needs no recent sign-in.
 */
export function UnpaidDays({
  run,
  work,
}: {
  readonly run: PayRun;
  readonly work: RunWork;
}) {
  const canManage = useHrCan(PAYROLL_CODES.manage);
  return (
    <Page
      run={run}
      work={work}
      canSettle={
        canManage &&
        run.work === null &&
        (run.status === "DRAFT" || run.status === "CALCULATED")
      }
    />
  );
}

/** Fifty people, and the next ones once somebody asks for them. */
function Page({ cursor, ...shared }: Shared & { readonly cursor?: string }) {
  const t = useTranslations("Hr.payRun.unpaid");
  const { run, work, canSettle } = shared;
  const [more, setMore] = useState(false);
  const outcome = useQuery(payrollRefs.unpaidDays, {
    runId: run._id,
    ...(cursor === undefined ? {} : { cursor }),
  });
  const value = outcome?.ok && outcome.value.ok ? outcome.value : undefined;
  if (value === undefined || value.items.length === 0) return null;
  const open = value.items.filter(
    (one) => one.status === "OPEN" && one.own.length === 0,
  );
  const rows = (
    <>
      <RowList flush>
        {value.items.map((one) => (
          <Person key={one.id} one={one} {...shared} />
        ))}
      </RowList>
      {value.nextCursor === null ? null : more ? (
        <Page cursor={value.nextCursor} {...shared} />
      ) : (
        <Button type="button" variant="ghost" onClick={() => setMore(true)}>
          {t("more")}
        </Button>
      )}
    </>
  );
  if (cursor !== undefined) return rows;
  const label = t(run.daysOpen ? "title" : "settled");
  return (
    <section
      aria-label={label}
      className="space-y-1"
      data-testid="hr-pay-unpaid"
    >
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3">
        <h2 className="flex items-center gap-2 text-sm leading-6 font-semibold text-text">
          {run.daysOpen ? (
            <CircleAlert
              aria-hidden="true"
              className="size-4 shrink-0 text-warning"
            />
          ) : null}
          {label}
        </h2>
        {canSettle && open.length > 1 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={work.locked}
            onClick={() => void work.settle(run, { choice: "HERE" })}
          >
            {t("everybodyHere")}
          </Button>
        ) : null}
      </div>
      {rows}
    </section>
  );
}

function Person({
  one,
  run,
  work,
  canSettle,
}: Shared & { readonly one: Unpaid }) {
  const t = useTranslations("Hr.payRun.unpaid");
  const locale = useLocale();
  const [asking, setAsking] = useState(false);
  const settle = (choice: "HERE" | "OWN_RUN" | "ASK") =>
    void work.settle(run, { choice, employeeIds: [one.employeeId] });
  const facts = `${payRangeText(one.from, one.to, locale)} · ${t("days", { count: one.days })}`;
  const [own] = one.own;
  if (own !== undefined)
    return (
      <ListRow
        title={one.name}
        facts={facts}
        status={
          <span className="text-[0.8125rem] leading-5 text-muted">
            {t("inOwnRun", { month: shortMonth(own.payMonth, locale) })}
          </span>
        }
        href={ownRunHref(own.payMonth, own.runId)}
        testId="hr-pay-unpaid-row"
      />
    );
  const settled = one.status !== "OPEN";
  return (
    <ListRow
      title={one.name}
      facts={facts}
      testId="hr-pay-unpaid-row"
      status={
        settled ? (
          <span className="text-[0.8125rem] leading-5 text-text">
            {t(`is.${one.status}`)}
          </span>
        ) : undefined
      }
      actions={
        !canSettle ? undefined : settled ? (
          <IconButton
            label={t("again", { name: one.name })}
            disabled={work.locked}
            onClick={() => settle("ASK")}
          >
            <Undo2 aria-hidden="true" />
          </IconButton>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={work.locked}
              aria-label={t("hereName", { name: one.name })}
              onClick={() => settle("HERE")}
            >
              {t("here")}
            </Button>
            <ActionMenu
              actions={[
                {
                  id: "own",
                  label: t("ownRun"),
                  onSelect: () => settle("OWN_RUN"),
                },
                {
                  id: "nothing",
                  label: t("nothing"),
                  onSelect: () => setAsking(true),
                },
              ]}
            >
              <IconButton
                label={t("others", { name: one.name })}
                disabled={work.locked}
              >
                <MoreHorizontal aria-hidden="true" />
              </IconButton>
            </ActionMenu>
          </>
        )
      }
      footer={
        asking && !settled ? (
          <PayReason
            label={t("why")}
            action={t("nothing")}
            work={work}
            onSend={async (reason) =>
              (
                await work.settle(run, {
                  choice: "NOTHING",
                  employeeIds: [one.employeeId],
                  reason,
                })
              ).kind === "SAVED"
            }
            onCancel={() => setAsking(false)}
          />
        ) : undefined
      }
    >
      {one.reason === null ? null : (
        <span className="block text-xs leading-5 wrap-anywhere text-text">
          {one.reason}
          {one.by === null ? null : (
            <span className="block text-muted">{one.by}</span>
          )}
        </span>
      )}
    </ListRow>
  );
}
