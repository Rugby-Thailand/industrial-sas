"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, type ReactNode } from "react";
import { ListRow } from "@/components/ui/ListRow";
import { Tag } from "@/components/ui/Tag";
import type { PackJob } from "@/lib/convex/stockApi";
import { packedOf, palletsToMake } from "../../../convex/model/stock/packJobs";
import { CustomerSign } from "./CustomerSign";
import { JobBlocks } from "./JobBlocks";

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
            <b className="font-semibold">{packed}</b>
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
