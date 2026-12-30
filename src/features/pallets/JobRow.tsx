"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, type ReactNode } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Skeleton } from "@/components/ui/skeleton";
import { ListRow } from "@/components/ui/ListRow";
import { RollingText } from "@/components/ui/changeMotion";
import { Tag } from "@/components/ui/Tag";
import type { PackJob } from "@/lib/convex/stockApi";
import { packedOf, palletsToMake } from "../../../convex/model/stock/packJobs";
import { CustomerSign } from "./CustomerSign";
import { JobBlocks } from "./JobBlocks";

/** Match the job name, customer sign, quantities and row of pallet blocks. */
export function LoadingJobs({ label }: { readonly label: string }) {
  return (
    <LedgerPanelStatus
      state={{ kind: "LOADING" }}
      label={label}
      placeholder={
        <div className="divide-y divide-border">
          {[3, 2, 4].map((blocks) => (
            <div
              key={blocks}
              className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2 dense:grid-cols-[1fr_auto_auto] dense:py-1.5"
            >
              <div className="grid min-w-0 gap-1">
                <Skeleton className="h-4 w-40 max-w-full" />
                <div className="flex items-center gap-1.5">
                  <Skeleton className="size-4 shrink-0 rounded-full" />
                  <Skeleton className="h-3 w-24 max-w-2/3" />
                </div>
              </div>
              <Skeleton className="row-span-2 h-4 w-14 dense:row-span-1" />
              <div className="flex gap-1">
                {Array.from({ length: blocks }, (_, index) => (
                  <Skeleton key={index} className="h-5 w-6 rounded-sm" />
                ))}
              </div>
            </div>
          ))}
        </div>
      }
    />
  );
}

/** One job: what it is, its pallets, and how much of it is packed. */
export function JobRow({
  job,
  open,
  arrival,
  onOpenChange,
  children,
}: {
  readonly job: PackJob;
  /** Left out where a tap leads away instead of opening the row. */
  readonly open?: boolean;
  /** A number, new each time, brings the open row into view. */
  readonly arrival?: number | undefined;
  readonly onOpenChange: (open: boolean) => void;
  /** Under the row while it is open. */
  readonly children?: ReactNode;
}) {
  const t = useTranslations("PalletsFloor.jobs");
  const format = useFormatter();
  const cancelled = job.closedBecause === "CANCELLED";
  const counts = {
    left: job.palletsLeft,
    here: job.palletsHere,
    make: cancelled ? 0 : palletsToMake(job),
  };
  const packed = format.number(packedOf(job));
  const ordered = format.number(job.ordered);
  return (
    <ListRow
      title={job.product.name}
      facts={
        <>
          <CustomerSign customer={job.customer} className="mr-1.5" />
          {job.customer.name} · {job.number}
          {job.missing ? (
            // Why a job that had left is open again.
            <span className="font-medium text-danger">
              {" "}
              · {t("missing", { pieces: job.missing })}
            </span>
          ) : null}
        </>
      }
      {...(open === undefined ? {} : { expanded: open })}
      onOpen={() => onOpenChange(!open)}
      status={
        cancelled ? (
          <Tag>{t("cancelled")}</Tag>
        ) : !job.product.productId ? (
          <Tag tone="warning">{t("noProduct")}</Tag>
        ) : (
          <JobBlocks
            counts={counts}
            className="hidden justify-end dense:flex"
          />
        )
      }
      value={
        <span
          className="inline-block text-right dense:min-w-24"
          title={t("packedOf", { packed, ordered })}
        >
          <span className="sr-only">{t("packedOf", { packed, ordered })}</span>
          <span aria-hidden="true">
            <RollingText value={packed} as="b" className="font-semibold">
              {packed}
            </RollingText>
            <span className="font-normal text-muted"> / {ordered}</span>
          </span>
        </span>
      }
      footer={open ? <Under arrival={arrival}>{children}</Under> : null}
    >
      <JobBlocks counts={counts} className="mt-1 dense:hidden" />
    </ListRow>
  );
}

function Under({
  arrival,
  children,
}: {
  readonly arrival: number | undefined;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (arrival === undefined) return;
    const row = ref.current?.closest("li");
    row?.scrollIntoView?.({ block: "center" });
    row?.querySelector("button")?.focus({ preventScroll: true });
  }, [arrival]);
  return <div ref={ref}>{children}</div>;
}
