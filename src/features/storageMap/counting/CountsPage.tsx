"use client";

import { ClipboardCheck, Lightbulb, Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { DataGate } from "@/components/system/DataGate";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import { countRefs } from "@/lib/convex/stockApi";
import { usePaged } from "../data/usePaged";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { PagedFold } from "../parts/PagedFold";
import { Person } from "../parts/Person";
import { Ring } from "../parts/Ring";
import { RowIcon } from "../parts/RowIcon";
import { useStartCount } from "../parts/useStartCount";
import { useDue, type Due } from "../parts/useDue";
import { useWords } from "../parts/useWords";
import { MainButton } from "../parts/TaskParts";
import { CountSheet } from "./CountSheet";
import { hasStock } from "./scopes";
import { useCountWords, type CountCard } from "./useCountWords";
import { inWalkingOrder } from "../parts/walk";

/** Places on a sheet when nothing is due. */
const ON_SHEET = 12;
const NAMED = 3;

/** How well the stock was counted lately, and every count of the building. */
export function CountsPage() {
  const t = useTranslations("StockCounting.counts");
  const { board, building, warehouseId, open } = useDesk();
  const mayCount = useCan("stock", "countStock");
  const at = { warehouseId, buildingId: building.id };
  const due = useDue({ counting: true });
  const running = useQuery(countRefs.open, at);
  const done = usePaged(countRefs.closed, at, 25);
  const [sheet, setSheet] = useState<readonly string[] | null>(null);
  const { byId, places } = board.stock;
  const print = () => {
    const codes = (due?.longest ?? []).flatMap(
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
            <IconButton
              label={t("print")}
              className="flex-none!"
              onClick={print}
              disabled={due === undefined}
            >
              <Printer aria-hidden="true" />
            </IconButton>
          ) : null}
          {mayCount ? (
            <MainButton onClick={() => open({ at: "countStart" })}>
              {t("start")}
            </MainButton>
          ) : null}
        </>
      }
    >
      {due ? (
        <Freshness due={due} mayCount={mayCount} />
      ) : (
        <LedgerPanelStatus state={{ kind: "LOADING" }} />
      )}
      <DataGate outcome={running}>
        {(value) =>
          value?.items.length ? (
            <Group
              quiet
              title={t("running")}
              items={value.items as readonly CountCard[]}
              keyOf={(count) => count.id}
            >
              {(count) => <RunningRow count={count} mayCount={mayCount} />}
            </Group>
          ) : null
        }
      </DataGate>
      <PagedFold
        title={t("done")}
        icon={ClipboardCheck}
        paged={done}
        keyOf={(count) => count.id}
        empty={t("none")}
      >
        {(count) => <DoneRow count={count} />}
      </PagedFold>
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

/** How much was counted lately, and one press to count what waited longest. */
function Freshness({
  due,
  mayCount,
}: {
  readonly due: Due;
  readonly mayCount: boolean;
}) {
  const t = useTranslations("StockCounting.counts");
  const { board, show } = useDesk();
  const count = useStartCount();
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
  const said = t("fresh", {
    fresh,
    spots: due.inUse,
    days: board.rules.countEveryDays,
  });
  return (
    <div className="flex min-h-11 items-center gap-3">
      <span
        role="meter"
        title={said}
        aria-label={said}
        aria-valuemin={0}
        aria-valuemax={due.inUse}
        aria-valuenow={fresh}
      >
        <Ring share={fresh / due.inUse} className="size-11">
          {`${Math.floor((fresh / due.inUse) * 100)}%`}
        </Ring>
      </span>
      <p className="min-w-0 flex-1 text-sm leading-5 font-semibold">
        {t("dueSpots", { count: due.due.length })}
        {first.length ? (
          <span className="block truncate text-xs leading-4 font-normal text-muted">
            {t("due", { first: first.join(", ") })}
          </span>
        ) : null}
      </p>
      {codes.length ? (
        <IconButton
          variant="ghost"
          label={t("light")}
          aria-pressed={on}
          className={on ? "bg-selected text-link" : "text-muted"}
          onClick={() => {
            setLit(!on);
            if (!on) show(codes);
          }}
        >
          <Lightbulb aria-hidden="true" />
        </IconButton>
      ) : null}
      {mayCount && due.longest.length ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          pending={count.busy}
          aria-label={t("countDueSaid", { count: due.longest.length })}
          onClick={() =>
            count.startDue(due.longest.map(({ placeId }) => placeId))
          }
        >
          {t("countDue", { count: due.longest.length })}
        </Button>
      ) : null}
    </div>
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
  const { name, result, progress } = useCountWords();
  const { open } = useDesk();
  const { id, status, counted, places, by } = count;
  const waits = status === "REVIEW";
  return (
    <ListRow
      arrow={false}
      leading={
        waits ? (
          <RowIcon icon={ClipboardCheck} tone="warning" said={t("waits")} />
        ) : (
          <Ring share={places ? counted / places : 0}>
            {`${counted}/${places}`}
          </Ring>
        )
      }
      title={name(count.scope)}
      facts={
        <span className="inline-flex max-w-full items-center gap-1.5">
          <Person
            name={by.name}
            said={t(waits ? "countedBy" : "startedBy", { name: by.name })}
          />
          {waits
            ? result(count.missing ?? 0, count.found ?? 0)
            : progress(count)}
        </span>
      }
      status={
        waits ? (
          <span aria-hidden="true" className="text-xs text-warning">
            {t("waits")}
          </span>
        ) : null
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
      arrow={false}
      title={name(count.scope)}
      facts={words.line(
        endedAt !== undefined && words.moment(endedAt),
        words.spots(count.places),
        result(count.missing ?? 0, count.found ?? 0),
      )}
      value={
        <Person
          name={approvedBy?.name ?? by.name}
          said={
            !approvedBy
              ? t("countedBy", { name: by.name })
              : approvedBy.id === by.id
                ? t("ownCount", { name: by.name })
                : t("bothBy", { name: by.name, other: approvedBy.name })
          }
        />
      }
      onOpen={() => open({ at: "countReview", id: count.id })}
    />
  );
}
