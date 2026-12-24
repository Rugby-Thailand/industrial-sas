"use client";

import { Download } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useMemo, useState } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/FormField";
import { Input } from "@/components/ui/input";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice } from "@/components/ui/Notice";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { SelectControl } from "@/components/ui/SelectControl";
import { useConvex } from "@/lib/convex/react";
import {
  historyRefs,
  stockReportRefs,
  type HistoryLine,
} from "@/lib/convex/stockApi";
import { useCan } from "@/hooks/useCan";
import { usePaged } from "../data/usePaged";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk } from "../desk/DeskContext";
import { useWords } from "../parts/useWords";
import { useDayOf } from "../work/useWork";
import { groupBy } from "../work/waiting";
import {
  daysOf,
  HISTORY_KINDS,
  PERIODS,
  type Days,
  type Period,
} from "./reporting";
import { useExport } from "./useExport";

interface Person {
  readonly id: string;
  readonly name: string;
}
interface Filter {
  readonly kind: HistoryLine["kind"] | "";
  readonly person: string;
  /** Who can be chosen: while one is, the list only has their changes. */
  readonly people: readonly Person[];
  readonly period: Period;
  readonly days: Days;
}
const ALL: Filter = {
  kind: "",
  person: "",
  people: [],
  period: "any",
  days: {},
};
/** The filter of each building, for the way back from one change. */
const kept = new Map<string, Filter>();
/** As low as the buttons beside the map; a finger may land just outside. */
const LOW =
  "relative min-h-9 py-1 after:absolute after:inset-x-0 after:-inset-y-1 after:content-['']";

export function HistoryReport() {
  const t = useTranslations("StockOffice.history");
  const format = useFormatter();
  const { warehouseId, building, open, today } = useDesk();
  const { eventText, reasonText } = useStockTexts();
  const words = useWords();
  const dayOf = useDayOf();
  const [filter, setFilter] = useState(() => kept.get(building.id) ?? ALL);
  const change = (part: Partial<Filter>) => {
    const next = { ...filter, ...part };
    kept.set(building.id, next);
    setFilter(next);
  };
  const { kind, person, period } = filter;
  const days = daysOf(period, filter.days, today);
  const backwards = days.from && days.to ? days.from > days.to : false;
  const { items, loading, denied, more } = usePaged(
    historyRefs.entries,
    backwards
      ? "skip"
      : {
          warehouseId,
          buildingId: building.id,
          ...(kind ? { kinds: [kind] } : {}),
          ...(person ? { byUserId: person } : {}),
          ...days,
        },
  );
  const people = useMemo(
    () =>
      [
        ...new Map(
          [...filter.people, ...items.map(({ by }) => by)].map((one) => [
            one.id as string,
            one.name,
          ]),
        ),
      ]
        .map(([id, name]): Person => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [filter.people, items],
  );
  const byDay = useMemo(
    () => [...groupBy(items, ({ at }) => dayOf(at))],
    [items, dayOf],
  );
  const filtered = kind !== "" || person !== "" || period !== "any";
  const time = (at: number) =>
    format.dateTime(new Date(at), {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  if (denied)
    return <LedgerPanelStatus state={{ kind: "DENIED", requestId: denied }} />;
  return (
    <>
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <SelectControl
            size="compact"
            className={LOW}
            label={t("type")}
            placeholder={t("allChanges")}
            emptyLabel={t("allChanges")}
            value={kind}
            options={[
              { value: "", label: t("allChanges") },
              ...HISTORY_KINDS.map((value) => ({
                value,
                label: t(`kinds.${value}`),
              })),
            ]}
            onValueChange={(value) => change({ kind: value as Filter["kind"] })}
          />
          <SelectControl
            size="compact"
            className={LOW}
            label={t("person")}
            placeholder={t("everyone")}
            emptyLabel={t("everyone")}
            value={person}
            options={[
              { value: "", label: t("everyone") },
              ...people.map(({ id, name }) => ({ value: id, label: name })),
            ]}
            onValueChange={(value) => change({ person: value, people })}
          />
          <SelectControl
            size="compact"
            className={LOW}
            label={t("period")}
            placeholder={t("periods.any")}
            emptyLabel={t("periods.any")}
            value={period}
            options={PERIODS.map((value) => ({
              value,
              label: t(`periods.${value}`),
            }))}
            onValueChange={(value) => change({ period: value as Period })}
          />
          <HistoryExport filter={filter} days={days} disabled={backwards} />
        </div>
        {period === "days" ? (
          <DayRange
            days={filter.days}
            today={today}
            error={backwards ? t("backwards") : undefined}
            onChange={(next) => change({ days: next })}
          />
        ) : null}
      </div>
      {byDay.map(([day, entries]) => (
        <DayGroup key={day} title={words.day(day)}>
          {entries.map((entry) => (
            <ListRow
              key={entry.id}
              title={
                <span className="font-normal">{eventText(entry.text)}</span>
              }
              facts={words.line(
                time(entry.at),
                entry.by.name,
                entry.reason && reasonText(entry.reason),
                entry.undone && t("undoneBy", { name: entry.undone.by.name }),
              )}
              onOpen={() => open({ at: "entry", id: entry.id })}
            />
          ))}
        </DayGroup>
      ))}
      {loading && !backwards ? (
        <p role="status" className="text-sm text-muted">
          {t("loading")}
        </p>
      ) : (
        <>
          {items.length === 0 && !backwards ? (
            <p role="status" className="text-sm text-muted">
              {t(more ? "notYet" : filtered ? "nothingLike" : "nothing")}
            </p>
          ) : null}
          {more ? (
            <Button type="button" variant="ghost" size="sm" onClick={more}>
              {t("more")}
            </Button>
          ) : null}
        </>
      )}
    </>
  );
}

function DayGroup({
  title,
  children,
}: {
  readonly title: string;
  readonly children: React.ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-1.5">
      <SectionHeader id={id} level={3} title={title} />
      <RowList>{children}</RowList>
    </section>
  );
}

function DayRange({
  days,
  today,
  error,
  onChange,
}: {
  readonly days: Days;
  readonly today: string;
  readonly error: string | undefined;
  readonly onChange: (days: Days) => void;
}) {
  const t = useTranslations("StockOffice.history");
  const id = useId();
  return (
    <div className="grid grid-cols-2 gap-2">
      {(["from", "to"] as const).map((end) => (
        <FormField
          key={end}
          id={`${id}-${end}`}
          label={t(end)}
          error={end === "to" ? error : undefined}
        >
          {(control) => (
            <Input
              {...control}
              type="date"
              max={today}
              value={days[end] ?? ""}
              className="min-h-9 py-1"
              onChange={(event) =>
                onChange({ ...days, [end]: event.target.value })
              }
            />
          )}
        </FormField>
      ))}
    </div>
  );
}

/** What the filter shows, without what was undone. */
function HistoryExport({
  filter: { kind, person },
  days,
  disabled,
}: {
  readonly filter: Filter;
  readonly days: Days;
  readonly disabled: boolean;
}) {
  const t = useTranslations("StockOffice.history");
  const convex = useConvex();
  const { warehouseId, building, today, tell } = useDesk();
  const { eventText, reasonText } = useStockTexts();
  const dayOf = useDayOf();
  const format = useFormatter();
  const seesCosts = useCan("stock", "seeCosts");
  const { rows, failed, start } = useExport(() =>
    tell({ text: t("exported") }),
  );
  const clock = (at: number) =>
    format.dateTime(new Date(at), {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  const run = () =>
    start(
      {
        file: `history-${building.code}-${today}.csv`,
        head: [
          ...(
            ["date", "time", "type", "who", "what", "product", "lot"] as const
          ).map((name) => t(`columns.${name}`)),
          t("columns.pieces"),
          t("columns.reason"),
          ...(seesCosts ? [t("columns.value")] : []),
        ],
      },
      async (cursor) => {
        const answer = await convex.query(stockReportRefs.rows, {
          warehouseId,
          buildingId: building.id,
          what: "HISTORY",
          ...(kind ? { kinds: [kind] } : {}),
          ...days,
          ...(cursor === undefined ? {} : { cursor }),
        });
        if (!answer.ok || !answer.value) return null;
        const items = answer.value.items as readonly ExportedChange[];
        return {
          cursor: answer.value.cursor,
          rows: items
            .filter(({ by }) => !person || by.id === person)
            .flatMap((entry) =>
              // A change without goods, such as a setting, is one row too.
              (entry.lines.length ? entry.lines : [undefined]).map((line) => [
                dayOf(entry.at),
                clock(entry.at),
                t(`kinds.${entry.kind}`),
                entry.by.name,
                eventText(entry.text),
                line?.product,
                line?.lot,
                line?.pieces,
                entry.reason && reasonText(entry.reason),
                ...(seesCosts ? [line?.value] : []),
              ]),
            ),
        };
      },
    );
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-9"
        disabled={rows !== null || disabled}
        onClick={() => void run()}
      >
        <Download aria-hidden="true" />
        {t("export")}
      </Button>
      {rows === null ? null : (
        <p role="status" className="col-span-2 text-xs leading-4 text-muted">
          {t("exporting", { count: rows })}
        </p>
      )}
      {failed ? (
        <div className="col-span-2">
          <ErrorNotice message={t("exportFailed")} />
        </div>
      ) : null}
    </>
  );
}

/** One history row of `reports.rows`, which has a shape for every list. */
interface ExportedChange extends Pick<
  HistoryLine,
  "at" | "kind" | "by" | "text" | "reason"
> {
  readonly lines: readonly {
    readonly product: string;
    readonly lot: string;
    readonly pieces: number;
    readonly value?: number;
  }[];
}
