"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { TickRow } from "../parts/TickRow";
import { useWords } from "../parts/useWords";
import { SpaceMeter } from "./Meter";
import { spotFacts, totalsOf } from "./stockRows";
import { useRights } from "./useRights";
import { useSay } from "./useSay";
import { groupBy } from "./waiting";
import { StockLoading } from "./StockLoading";

/** Several spots at once: what is in them, and one step for all of them. */
export function SpotsPage() {
  const t = useTranslations("StockWork.spots");
  const { board, chosen, setChosen, open, now } = useDesk();
  const words = useWords();
  const say = useSay();
  const rights = useRights();
  const { places } = board.stock;
  const rows = useMemo(
    () =>
      places
        .filter(({ place }) => chosen.has(place.id))
        .map((state) => spotFacts(state, now)),
    [places, chosen, now],
  );
  const areas = useMemo(
    () => [...groupBy(places, ({ place }) => place.group)],
    [places],
  );
  const totals = totalsOf(rows);
  const change = (ids: readonly string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids)
      if (on) next.add(id);
      else next.delete(id);
    setChosen(next);
  };
  const count = rows.length;
  const { loading } = board.stock;
  return (
    <PanelPage
      title={count ? t("count", { count }) : t("title")}
      parent={{ at: "stock", tab: "spots" }}
      facts={
        count && !loading
          ? words.line(
              t("usedOf", { used: totals.used, room: totals.room }),
              t("inUse", { count: totals.inUse }),
            )
          : undefined
      }
      side={
        count ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setChosen(new Set())}
          >
            {t("clear")}
          </Button>
        ) : null
      }
      foot={
        count ? (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ at: "labels", tab: "spots" })}
            >
              {t("labels")}
            </Button>
            {rights.count ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => open({ at: "countStart" })}
              >
                {t("countThem")}
              </Button>
            ) : null}
            {rights.places ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => open({ at: "limits" })}
              >
                {t("settings")}
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {count ? null : <p className="text-sm text-muted">{t("how")}</p>}
      {loading ? <StockLoading /> : null}
      <Group
        title={t("chosen")}
        items={loading ? [] : rows}
        keyOf={({ state }) => state.place.id}
        first={30}
      >
        {(row) => {
          const { place, seats, settings } = row.state;
          return (
            <ListRow
              title={place.code}
              facts={
                settings.closed === undefined
                  ? seats.length
                    ? say.goods(seats.map(({ pallet }) => pallet))
                    : t("empty")
                  : t("closed", { reason: settings.closed })
              }
              value={t("ofRoom", { used: row.used, room: row.room })}
              status={
                <SpaceMeter
                  used={row.used}
                  room={row.room}
                  fullPercent={board.rules.fullPercent}
                  className="w-16"
                />
              }
              actions={
                <IconButton
                  variant="ghost"
                  label={t("remove", { spot: place.code })}
                  onClick={() => change([place.id], false)}
                >
                  <X aria-hidden="true" />
                </IconButton>
              }
            />
          );
        }}
      </Group>
      <Group
        title={t("areas")}
        items={areas}
        keyOf={([name]) => name}
        first={12}
      >
        {([name, states]) => {
          const ids = states.map(({ place }) => place.id);
          return (
            <TickRow
              title={name || t("otherArea")}
              facts={words.spots(ids.length)}
              checked={ids.every((id) => chosen.has(id))}
              onCheckedChange={(on) => change(ids, on)}
            />
          );
        }}
      </Group>
    </PanelPage>
  );
}
