"use client";

import { CircleCheck, RotateCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Skeleton } from "@/components/ui/skeleton";

import { useLeavers } from "./useLeavers";
import { useStartList } from "./useStartList";
import {
  useApprovals,
  useLetters,
  useOpenPeriods,
  usePayRun,
  usePeopleDue,
  useStandIns,
  useUnconfirmedNotice,
  type WaitingItem,
} from "./useWaiting";

/** People shown before the rest is asked for. */
const FEW = 3;

const row = ({ key, leading, title, facts, end, href }: WaitingItem) => (
  <ListRow
    key={key}
    leading={leading}
    title={title}
    facts={facts}
    value={end}
    {...(href === undefined ? {} : { href })}
  />
);

/**
 * Everything that waits for the reader, a row each and only when there is
 * something.
 */
export function Waiting() {
  const t = useTranslations("Hr.waiting");
  const begin = useTranslations("Hr.start");
  const start = useStartList();
  const letters = useLetters();
  const approvals = useApprovals();
  const standIns = useStandIns();
  const periods = useOpenPeriods();
  const payRun = usePayRun();
  const people = usePeopleDue();
  const leavers = useLeavers();
  const notice = useUnconfirmedNotice();
  const [all, setAll] = useState(false);
  const sources = [
    start,
    letters,
    approvals,
    standIns,
    periods,
    payRun,
    people,
    leavers,
    notice,
  ];
  const loading = sources.some((source) => source.loading);
  const failed = sources.filter((source) => source.failed);
  const rest = people.items.length - FEW;
  const shown = all ? people.items : people.items.slice(0, FEW);
  const rows = [
    ...letters.items,
    ...approvals.items,
    ...standIns.items,
    ...periods.items,
    ...payRun.items,
    ...shown,
    ...leavers.items,
    ...notice.items,
  ].length;
  return (
    <section aria-label={t("title")} className="space-y-1">
      {start.items.length > 0 ? (
        <div className="pb-4" data-testid="hr-start-list">
          <h2 className="pb-1 text-sm leading-6 font-semibold text-text">
            {begin("title")}
          </h2>
          <RowList flush>{start.items.map(row)}</RowList>
        </div>
      ) : null}
      {rows > 0 ? (
        <RowList flush>
          {letters.items.map(row)}
          {approvals.items.map(row)}
          {standIns.items.map(row)}
          {periods.items.map(row)}
          {payRun.items.map(row)}
          {shown.map(row)}
          {rest > 0 && !all ? (
            <li>
              <Button
                type="button"
                variant="ghost"
                className="-ml-2 text-link"
                aria-expanded={false}
                onClick={() => setAll(true)}
              >
                {t(people.more ? "othersMore" : "others", { count: rest })}
              </Button>
            </li>
          ) : null}
          {leavers.items.map(row)}
          {notice.items.map(row)}
        </RowList>
      ) : null}
      {loading && rows === 0 && start.items.length === 0 ? (
        <div role="status" className="space-y-3 py-2">
          <span className="sr-only">{t("loading")}</span>
          <Skeleton aria-hidden="true" className="h-10" />
        </div>
      ) : null}
      {failed.length > 0 ? (
        <p
          role="status"
          className="flex flex-wrap items-center gap-x-2 text-sm leading-6 text-muted"
        >
          {t("failed")}
          <Button
            type="button"
            variant="ghost"
            className="text-link"
            onClick={() => {
              for (const source of failed) source.refresh?.();
            }}
          >
            <RotateCw aria-hidden="true" />
            {t("retry")}
          </Button>
        </p>
      ) : null}
      {!loading &&
      failed.length === 0 &&
      !approvals.unsure &&
      rows === 0 &&
      start.items.length === 0 ? (
        <p className="flex items-center gap-2 py-2 text-sm leading-6 text-success">
          <CircleCheck aria-hidden="true" className="size-5 shrink-0" />
          {t("nothing")}
        </p>
      ) : null}
    </section>
  );
}

/** For staff only what they were asked or given to do, and nothing without. */
export function StaffWaiting() {
  const letters = useLetters();
  const approvals = useApprovals();
  const standIns = useStandIns();
  const leavers = useLeavers();
  const items = [
    ...letters.items,
    ...approvals.items,
    ...standIns.items,
    ...leavers.items,
  ];
  return items.length === 0 ? null : <RowList flush>{items.map(row)}</RowList>;
}
