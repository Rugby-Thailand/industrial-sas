"use client";

import {
  Ban,
  CalendarClock,
  Flag,
  PackagePlus,
  Pencil,
  RotateCcw,
  type LucideIcon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { DayField, valueOf } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { Link } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import { packJobRefs, type PackJob } from "@/lib/convex/stockApi";
import { palletPackingPath } from "@/lib/storageMapPaths";
import { addDays, isIsoDate } from "../../../convex/model/hr/calendar";
import { packedOf, toMakeOf } from "../../../convex/model/stock/packJobs";
import { ImportDiff } from "./ImportDiff";
import { JobPallets } from "./JobPallets";
import { JobRecord } from "./JobRecord";
import { SheetMark } from "./SheetMark";
import type { JobActions } from "./useJobActions";
import { useDayWords } from "./useDayWords";
import { useOrderRight } from "./useOrderRight";

/** The days somebody moves a job to, one tap each. */
const NEXT_DAYS = 7;
const DAY = { day: "numeric", month: "short" } as const;

/** What is under an open row: its pallets, who added it, and what to do. */
export function OpenJob({
  warehouseId,
  job,
  today,
  actions,
  onChange,
}: {
  readonly warehouseId: string;
  readonly job: PackJob;
  readonly today: string;
  /** Left out for somebody who may only look. */
  readonly actions: JobActions | undefined;
  readonly onChange: (job: PackJob) => void;
}) {
  const t = useTranslations("PalletsOffice");
  const format = useFormatter();
  const [moving, setMoving] = useState(false);
  const mayPack = useCan("stock", "handleGoods");
  const page = valueOf(
    useQuery(packJobRefs.get, { warehouseId, jobId: job.id }),
  );
  const packed = packedOf(job);
  const open = job.status === "OPEN";
  return (
    <div className="space-y-2 pb-1">
      <p className="text-xs leading-5 text-muted">
        {[
          ...(packed ? [] : [t("nothingPacked")]),
          t("onEach", { pieces: job.perPallet, unit: job.product.unit }),
          ...(job.orderedFirst === null
            ? []
            : [t("orderedFirst", { pieces: job.orderedFirst })]),
          ...(page
            ? [
                t("addedBy", {
                  name: page.addedBy.name,
                  day: format.dateTime(page.addedAt, DAY),
                }),
              ]
            : []),
          ...(job.closedAt === null
            ? []
            : [t("closedOn", { day: format.dateTime(job.closedAt, DAY) })]),
        ].join(" · ")}
      </p>
      {job.product.productId ? null : (
        <SheetMark
          text={t(actions ? "needsProduct" : "sheetSays", {
            text: job.productText ?? job.product.name,
          })}
        />
      )}
      <ImportDiff
        warehouseId={warehouseId}
        job={job}
        mayPlan={actions !== undefined}
      />
      {job.started ? (
        <JobPallets warehouseId={warehouseId} jobId={job.id} />
      ) : null}
      {actions && moving ? (
        <MoveDay
          job={job}
          today={today}
          busy={actions.busy}
          onMove={(day) => {
            setMoving(false);
            if (day !== job.deliveryOn) actions.move(job, day);
          }}
          onCancel={() => setMoving(false)}
        />
      ) : (
        <div className="-ml-2.5 flex flex-wrap gap-x-1 empty:hidden">
          {open && mayPack && job.product.productId ? (
            <Button asChild variant="ghost" size="sm">
              <Link href={palletPackingPath(job.id)}>
                <PackagePlus aria-hidden="true" />
                {t("pack")}
              </Link>
            </Button>
          ) : null}
          {actions ? (
            <Changes
              job={job}
              actions={actions}
              onChange={onChange}
              onMove={() => setMoving(true)}
            />
          ) : null}
          {job.started ? (
            <JobRecord warehouseId={warehouseId} jobId={job.id} />
          ) : null}
        </div>
      )}
      <ErrorNotice message={actions?.failureOf(job) ?? null} />
    </div>
  );
}

/** What the office changes with one tap. */
function Changes({
  job,
  actions,
  onChange,
  onMove,
}: {
  readonly job: PackJob;
  readonly actions: JobActions;
  readonly onChange: (job: PackJob) => void;
  readonly onMove: () => void;
}) {
  const t = useTranslations("PalletsOffice");
  const packed = packedOf(job);
  const open = job.status === "OPEN";
  return (
    <>
      {open ? (
        <Action
          icon={CalendarClock}
          label={t(job.deliveryOn === null ? "giveDay" : "moveDay")}
          disabled={actions.busy}
          onClick={onMove}
        />
      ) : null}
      {open && packed && toMakeOf(job) ? (
        <Action
          icon={Flag}
          label={t("finish")}
          disabled={actions.busy}
          onClick={() => actions.finish(job)}
        />
      ) : null}
      {open ? (
        <Action
          icon={Pencil}
          label={t("change")}
          disabled={actions.busy}
          onClick={() => onChange(job)}
        />
      ) : null}
      {open && !packed ? (
        <Action
          icon={Ban}
          label={t("cancelJob")}
          disabled={actions.busy}
          onClick={() => actions.finish(job)}
        />
      ) : null}
      {job.closedBecause === "CANCELLED" ? (
        <Action
          icon={RotateCcw}
          label={t("reopen")}
          disabled={actions.busy}
          onClick={() => actions.reopen(job)}
        />
      ) : null}
    </>
  );
}

function Action({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      onClick={onClick}
    >
      <Icon aria-hidden="true" />
      {label}
    </Button>
  );
}

function MoveDay({
  job,
  today,
  busy,
  onMove,
  onCancel,
}: {
  readonly job: PackJob;
  readonly today: string;
  readonly busy: boolean;
  readonly onMove: (day: string | null) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations("PalletsOffice");
  const tJobs = useTranslations("PalletsFloor.jobs");
  const { short, full } = useDayWords();
  const [other, setOther] = useState("");
  const mayTakeDayOff = useOrderRight() || job.deliveryOn === null;
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (isIsoDate(other)) onMove(other);
      }}
    >
      <div
        role="group"
        aria-label={t("newDay")}
        className="flex flex-wrap items-center gap-1.5"
      >
        {Array.from({ length: NEXT_DAYS }, (_, i) => addDays(today, i)).map(
          (day) => (
            <Button
              key={day}
              type="button"
              size="sm"
              variant={day === job.deliveryOn ? "active" : "ghost"}
              aria-pressed={day === job.deliveryOn}
              aria-label={full(day)}
              disabled={busy}
              onClick={() => onMove(day)}
            >
              {short(day)}
            </Button>
          ),
        )}
        {mayTakeDayOff ? (
          <Button
            type="button"
            size="sm"
            variant={job.deliveryOn === null ? "active" : "ghost"}
            aria-pressed={job.deliveryOn === null}
            disabled={busy}
            onClick={() => onMove(null)}
          >
            {tJobs("noDay")}
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <DayField
          label={t("otherDay")}
          value={other}
          onValueChange={setOther}
          min={today}
        />
        {isIsoDate(other) ? (
          <Button type="submit" size="sm" disabled={busy}>
            {t("move")}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t("back")}
        </Button>
      </div>
    </form>
  );
}
