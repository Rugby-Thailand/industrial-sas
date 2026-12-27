"use client";

import { CalendarClock, CircleCheck, Moon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { valueOf } from "@/features/storageKit";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useQuery } from "@/lib/convex/react";
import { dayCheckRefs, type DayRowsPage } from "@/lib/convex/stockApi";
import { palletEveningPath, palletJobPath } from "@/lib/storageMapPaths";
import { useAskingTime } from "./useAskingTime";
import { useMoment } from "./useMoment";

/**
 * "Did these leave today?" for each building that has something to ask, or who
 * answered it, and the late jobs. Nothing at all when there is neither.
 */
export function DayRows({
  warehouseId,
  onLate,
}: {
  readonly warehouseId: string;
  /** On the jobs page itself the late job opens in place. */
  readonly onLate?: (jobId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.evening");
  const at = useAskingTime();
  const page = valueOf(
    useQuery(
      dayCheckRefs.rows,
      at === undefined ? "skip" : { warehouseId, at },
    ),
  );
  if (!page || (!page.late && !page.days.length)) return null;
  const { late, days } = page;
  return (
    <RowList flush>
      {days.map((day) => (
        <DayRow key={day.buildingId} day={day} />
      ))}
      {late ? (
        <ListRow
          {...(onLate
            ? { onOpen: () => onLate(late.jobId) }
            : { href: palletJobPath(late.jobId) })}
          leading={
            <CalendarClock
              aria-hidden="true"
              className="size-5 shrink-0 text-danger"
            />
          }
          title={t(late.more ? "lateMore" : "late", { count: late.jobs })}
        />
      ) : null}
    </RowList>
  );
}

/** For a page that does not hold the warehouse itself. */
export function DayRowsHere() {
  const { selectedWarehouseId } = useWorkspace();
  return selectedWarehouseId ? (
    <DayRows warehouseId={selectedWarehouseId} />
  ) : null;
}

function DayRow({
  day: { buildingId, building, pallets, answered },
}: {
  readonly day: DayRowsPage["days"][number];
}) {
  const t = useTranslations("PalletsFloor.evening");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const moment = useMoment(today ?? "");
  const Icon = answered ? CircleCheck : Moon;
  return (
    <ListRow
      href={palletEveningPath(buildingId)}
      leading={
        <Icon
          aria-hidden="true"
          className={
            answered
              ? "size-5 shrink-0 text-success"
              : "size-5 shrink-0 text-link"
          }
        />
      }
      title={
        !answered
          ? t("title")
          : answered.pallets
            ? t("left", { count: answered.pallets })
            : t("nothing")
      }
      facts={[
        answered
          ? t("saidBy", {
              name: answered.by.name,
              time: moment(answered.at),
            })
          : t("pallets", { count: pallets }),
        building,
      ]
        .filter(Boolean)
        .join(" · ")}
    />
  );
}
