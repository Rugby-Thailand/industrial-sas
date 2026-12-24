"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { countRefs } from "@/lib/convex/stockApi";
import { usePaged } from "../data/usePaged";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { PagedGroup } from "../parts/PagedGroup";
import { useWords } from "../parts/useWords";
import { Meter } from "./CountParts";
import { MainButton } from "../parts/TaskParts";
import { CountSheet } from "./CountSheet";
import { hasStock } from "./scopes";
import { useCountWords, type CountCard } from "./useCountWords";
import { inWalkingOrder } from "./walk";

/** Places on a sheet when nothing is due. */
const ON_SHEET = 12;
const NAMED = 3;

/** How well the stock was counted lately, and every count of the building. */
export function CountsPage() {
  const t = useTranslations("StockCounting.counts");
  const { board, building, warehouseId, open } = useDesk();
  const mayCount = useCan("stock", "countStock");
  const at = { warehouseId, buildingId: building.id };
  const due = useQuery(countRefs.due, at);
  const running = useQuery(countRefs.open, at);
  const done = usePaged(countRefs.closed, at, 25);
  const [sheet, setSheet] = useState<readonly string[] | null>(null);
  const { byId, places } = board.stock;
  const longest = (due?.ok && due.value?.longest) || [];
  const print = () => {
    const codes = longest.flatMap(
      ({ placeId }) => byId.get(placeId)?.place.code ?? [],
    );
    const used = codes.length
      ? codes
      : places
          .filter(hasStock)
          .slice(0, ON_SHEET)
          .map(({ place }) => place.code);
    setSheet(inWalkingOrder(board.layout, used));
  };
  return (
    <PanelPage
      title={t("title")}
      foot={
        <>
          {places.some(hasStock) ? (
            <Button
              type="button"
              variant="outline"
              className="min-w-fit"
              onClick={print}
              disabled={due === undefined}
            >
              {t("print")}
            </Button>
          ) : null}
          {mayCount ? (
            <MainButton onClick={() => open({ at: "countStart" })}>
              {t("start")}
            </MainButton>
          ) : null}
        </>
      }
    >
      <DataGate outcome={due}>
        {(value) => (value ? <Freshness due={value} /> : null)}
      </DataGate>
      <DataGate outcome={running}>
        {(value) =>
          value?.items.length ? (
            <Group
              title={t("running")}
              items={value.items as readonly CountCard[]}
              keyOf={(count) => count.id}
              {...(value.more ? { meta: t("newest") } : {})}
            >
              {(count) => <RunningRow count={count} mayCount={mayCount} />}
            </Group>
          ) : null
        }
      </DataGate>
      <PagedGroup
        title={t("done")}
        paged={done}
        keyOf={(count) => count.id}
        empty={t("none")}
      >
        {(count) => <DoneRow count={count} />}
      </PagedGroup>
      {sheet ? (
        <CountSheet
          codes={sheet}
          blind={board.rules.blindCounts}
          onDone={() => setSheet(null)}
        />
      ) : null}
    </PanelPage>
  );
}

interface Due {
  readonly due: readonly { readonly placeId: string }[];
  readonly longest: readonly { readonly placeId: string }[];
  readonly inUse: number;
  readonly more: boolean;
}

function Freshness({ due }: { readonly due: Due }) {
  const t = useTranslations("StockCounting.counts");
  const { board, show } = useDesk();
  const { byId } = board.stock;
  const [lit, setLit] = useState(false);
  const codes = useMemo(
    () => due.due.flatMap(({ placeId }) => byId.get(placeId)?.place.code ?? []),
    [due, byId],
  );
  const legend = t("legend", { count: codes.length });
  const on = lit && codes.length > 0;
  useMapLayer(
    useMemo(
      () => (on ? { filter: { places: new Set(codes) }, legend } : null),
      [on, codes, legend],
    ),
  );
  if (due.inUse === 0)
    return <p className="text-sm text-muted">{t("noStock")}</p>;
  const fresh = due.inUse - due.due.length;
  const first = due.longest
    .slice(0, NAMED)
    .flatMap(({ placeId }) => byId.get(placeId)?.place.code ?? []);
  const text = t("fresh", {
    fresh,
    spots: due.inUse,
    days: board.rules.countEveryDays,
  });
  return (
    <section className="space-y-1.5">
      <p className="text-sm font-medium">{text}</p>
      <Meter value={fresh} most={due.inUse} label={text} />
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 [--button-height:2.25rem]">
        <p className="min-w-0 flex-1 basis-40 text-xs text-muted">
          {due.due.length === 0
            ? t("nothingDue")
            : t("due", { count: due.due.length, first: first.join(", ") })}
          {due.more ? ` ${t("large")}` : null}
        </p>
        {codes.length ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-pressed={on}
            className="-mr-2"
            onClick={() => {
              setLit(!on);
              if (!on) show(codes);
            }}
          >
            {t(on ? "showAll" : "showOnMap")}
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function RunningRow({
  count,
  mayCount,
}: {
  readonly count: CountCard;
  readonly mayCount: boolean;
}) {
  const t = useTranslations("StockCounting.counts");
  const words = useWords();
  const { name, result, progress } = useCountWords();
  const { open } = useDesk();
  const { id, status, counted, number, by } = count;
  const waits = status === "REVIEW";
  return (
    <ListRow
      title={name(count.scope)}
      facts={
        waits
          ? words.line(
              number,
              result(count.missing ?? 0, count.found ?? 0),
              t("countedBy", { name: by.name }),
            )
          : words.line(
              number,
              progress(count),
              t("startedBy", { name: by.name }),
              count.still && t("still"),
            )
      }
      status={
        waits ? <StatusBadge compact tone="pending" label={t("waits")} /> : null
      }
      onOpen={() => open({ at: "countReview", id })}
      actions={
        !waits && mayCount ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t(counted ? "goOnWith" : "beginWith", {
              name: name(count.scope),
            })}
            onClick={() => open({ at: "count", id })}
          >
            {t(counted ? "goOn" : "begin")}
          </Button>
        ) : null
      }
    />
  );
}

function DoneRow({ count }: { readonly count: CountCard }) {
  const t = useTranslations("StockCounting.counts");
  const words = useWords();
  const { name, result } = useCountWords();
  const { open } = useDesk();
  const { by, approvedBy, endedAt } = count;
  return (
    <ListRow
      title={name(count.scope)}
      facts={
        <>
          <span className="block">
            {words.line(
              endedAt !== undefined && words.moment(endedAt),
              words.spots(count.places),
              result(count.missing ?? 0, count.found ?? 0),
            )}
          </span>
          <span className="block">
            {!approvedBy
              ? t("countedBy", { name: by.name })
              : approvedBy.id === by.id
                ? t("ownCount", { name: by.name })
                : t("bothBy", { name: by.name, other: approvedBy.name })}
          </span>
        </>
      }
      onOpen={() => open({ at: "countReview", id: count.id })}
    />
  );
}
