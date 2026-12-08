"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { DayDetail } from "./DayDetailView";
import { PlanText, TimeText } from "./HrShared";

/** Original and proposed clock times side by side; changed times stand out. */
export function ReviewComparisonTable({
  detail,
  correction,
  timezone,
}: {
  readonly detail: DayDetail;
  readonly correction: {
    readonly proposedStartAt: number;
    readonly proposedEndAt: number;
  };
  readonly timezone: string;
}) {
  const t = useTranslations("Hr.review");
  const changedTimes = {
    start: correction.proposedStartAt !== detail.originalStartAt,
    end: correction.proposedEndAt !== detail.originalEndAt,
  };
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <Table scroll={false} className="table-fixed caption-top">
        <TableCaption className="mt-0 border-b border-border bg-raised px-3 py-2 text-left text-sm text-muted">
          {t("planned")}:{" "}
          <span className="font-medium text-text">
            <PlanText plan={detail.plan} />
          </span>
        </TableCaption>
        <TableHeader className="bg-transparent [&_tr]:border-b-0">
          <TableRow className="border-b-0 text-left text-xs text-muted hover:bg-transparent">
            <TableCell className="h-auto w-[30%] px-3 pt-2 pb-0" />
            <TableHead
              scope="col"
              wrap
              className="h-auto px-2 pt-2 pb-0 font-medium text-muted"
            >
              {t("original")}
            </TableHead>
            <TableHead
              scope="col"
              wrap
              className="h-auto px-2 pt-2 pb-0 font-semibold text-link"
            >
              <span className="inline-flex items-center gap-1">
                <ArrowRight aria-hidden="true" className="size-3.5" />
                {t("proposed")}
              </span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="tabular-nums">
          {(
            [
              [
                "clockIn",
                detail.originalStartAt,
                correction.proposedStartAt,
                changedTimes.start,
              ],
              [
                "clockOut",
                detail.originalEndAt,
                correction.proposedEndAt,
                changedTimes.end,
              ],
            ] as const
          ).map(([key, original, proposed, differs]) => (
            <TableRow
              key={key}
              data-testid={`hr-compare-${key}`}
              className="border-b-0 hover:bg-transparent"
            >
              <TableHead
                scope="row"
                wrap
                className="h-auto px-3 py-2 text-sm font-normal text-muted"
              >
                {t(key)}
              </TableHead>
              <TableCell
                wrap
                className="h-auto px-2 py-2 font-medium text-text"
              >
                <TimeText at={original} timeZone={timezone} />
              </TableCell>
              <TableCell
                wrap
                className={`h-auto px-2 py-2 ${
                  differs
                    ? "bg-selected/40 font-semibold text-link"
                    : "font-medium text-text"
                }`}
              >
                <TimeText at={proposed} timeZone={timezone} />
                {differs ? (
                  <span className="sr-only"> ({t("changed")})</span>
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
