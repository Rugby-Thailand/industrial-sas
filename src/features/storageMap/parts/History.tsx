"use client";

import {
  ArrowRightLeft,
  Building2,
  CalendarClock,
  ClipboardCheck,
  Factory,
  Forklift,
  Hand,
  History as Clock,
  Lock,
  PackageMinus,
  PackagePlus,
  PackageSearch,
  Pencil,
  Settings,
  Trash2,
  Truck,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import { ListRow } from "@/components/ui/ListRow";
import { Tag } from "@/components/ui/Tag";
import type { HistoryLine } from "@/lib/convex/stockApi";
import { useStockTexts } from "@/features/storageKit";
import { useDesk } from "../desk/DeskContext";
import { PagedFold } from "./PagedFold";
import { Person } from "./Person";
import { useWords } from "./useWords";

const ICONS: Readonly<Record<HistoryLine["kind"], LucideIcon>> = {
  RECEIVED: PackagePlus,
  PUT_AWAY: Forklift,
  MOVED: ArrowRightLeft,
  SHIPPED: Truck,
  ARRIVED: Factory,
  SENT_TO_BUILDING: Building2,
  CAME_FROM_BUILDING: Building2,
  CUSTOMER_RETURN: Undo2,
  SUPPLIER_RETURN: Undo2,
  USED: Hand,
  WRITTEN_OFF: Trash2,
  FOUND: PackageSearch,
  COUNTED: ClipboardCheck,
  HOLD: Lock,
  CORRECTED: Pencil,
  PLANNED: CalendarClock,
  SETTINGS: Settings,
};

/** One change of the past: what, when, who, and whether it was undone. */
export function HistoryRow({
  entry,
  when,
}: {
  readonly entry: HistoryLine;
  /** In place of the day and the time, where the day stands above. */
  readonly when?: string;
}) {
  const t = useTranslations("StockMap.history");
  const { open } = useDesk();
  const { eventText, reasonText } = useStockTexts();
  const words = useWords();
  const Icon = ICONS[entry.kind] ?? PackageMinus;
  return (
    <ListRow
      leading={
        <Icon aria-hidden="true" className="size-[1.125rem] text-muted" />
      }
      title={
        <span
          className={
            entry.undone ? "font-normal text-muted line-through" : "font-normal"
          }
        >
          {eventText(entry.text)}
        </span>
      }
      facts={
        entry.undone || entry.reason ? (
          <>
            {entry.undone ? <Tag tone="muted">{t("undone")}</Tag> : null}
            {entry.reason ? ` ${reasonText(entry.reason)}` : null}
          </>
        ) : null
      }
      value={
        <span className="flex items-center gap-1.5 text-xs font-normal text-muted">
          {when ?? words.moment(entry.at)}
          <Person name={entry.by.name} />
        </span>
      }
      arrow={false}
      onOpen={() => open({ at: "entry", id: entry.id })}
    />
  );
}

/** What happened to one thing. */
export function HistoryFold(props: {
  readonly title: string;
  readonly empty?: ReactNode;
  readonly paged: ComponentProps<typeof PagedFold<HistoryLine>>["paged"];
}) {
  return (
    <PagedFold {...props} icon={Clock} keyOf={(entry) => entry.id}>
      {(entry) => <HistoryRow entry={entry} />}
    </PagedFold>
  );
}
