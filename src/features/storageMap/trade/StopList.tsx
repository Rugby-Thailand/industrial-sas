"use client";

import { Footprints } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { RowList } from "@/components/ui/ListRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { useDesk } from "../desk/DeskContext";
import { Chip, ChipGroup } from "../parts/Chips";
import { useWords } from "../parts/useWords";
import type { Stop, Walk } from "./useWalk";

/** "84 m", with the whole sentence for who wants it. */
function WalkFacts({ walk }: { readonly walk: Walk<unknown> }) {
  const t = useTranslations("StockTrade.walk");
  const { route, floors } = walk;
  if (route.legs.length === 0) return null;
  const metres = Math.max(1, Math.round(route.metres));
  const said = t("stopsAndWay", { count: route.stops.length, metres, floors });
  return (
    <span title={said} className="inline-flex items-center gap-1">
      <Footprints aria-hidden="true" className="size-3.5" />
      <span aria-hidden="true">{t("metres", { metres })}</span>
      <span className="sr-only">{said}</span>
    </span>
  );
}

const useNowhere = () => {
  const t = useTranslations("StockTrade.walk");
  const map = useTranslations("StockMap");
  const { loading } = useDesk().board.stock;
  return loading ? map("stockLoading") : t("nowhere");
};

/** The turn of a stop, as the map draws it. */
const NUMBER =
  "grid shrink-0 place-items-center rounded-full bg-link text-[0.6875rem] leading-none font-semibold text-surface tabular-nums";

/** What to fetch, stop by stop in walking order. To read, not to tick. */
export function StopList<
  Item extends {
    readonly id: string;
    readonly place: string;
    readonly code: string;
    readonly pieces: number;
    readonly onPallet: number;
    readonly part: boolean;
  },
>({ walk }: { readonly walk: Walk<Item> }) {
  const t = useTranslations("StockTrade.walk");
  const { show } = useDesk();
  const words = useWords();
  const nowhere = useNowhere();
  return (
    <ChipGroup
      title={t("title")}
      meta={<WalkFacts walk={walk} />}
      items={walk.stops.map((stop, i) => ({ stop, i }))}
      keyOf={({ stop }) => stop.code}
      first={18}
    >
      {({ stop: { code, items }, i }) => {
        const part = items.find((item) => item.part);
        return (
          <Chip
            name={code || nowhere}
            mark={
              <span
                aria-hidden="true"
                data-visual=""
                className={`${NUMBER} size-[1.125rem]`}
              >
                {i + 1}
              </span>
            }
            figure={
              items.length > 1
                ? `×${items.length}`
                : part &&
                  `${words.number(part.pieces)}/${words.number(part.onPallet)}`
            }
            said={
              code
                ? t("pallets", {
                    spot: code,
                    pallets: items.map((item) => item.code).join(", "),
                  })
                : items.map((item) => item.code).join(", ")
            }
            {...(code && { onOpen: () => show([code]) })}
          />
        );
      }}
    </ChipGroup>
  );
}

/** The same stops with a row for every pallet, for loading. */
export function StopRows<Item extends { readonly id: string }>({
  walk,
  children,
}: {
  readonly walk: Walk<Item>;
  /** One `TickRow`, with the turn of its stop and its spot in front. */
  readonly children: (
    item: Item,
    turn: ReactNode,
    spot: ReactNode,
  ) => ReactNode;
}) {
  const t = useTranslations("StockTrade.walk");
  const id = useId();
  const { show } = useDesk();
  const nowhere = useNowhere();
  /** The floor is said once, where it begins. */
  const spotOf = ({ code, floor }: Stop<Item>, i: number) =>
    code === "" ? (
      nowhere
    ) : (
      <>
        {code}
        {floor !== null && floor !== walk.stops[i - 1]?.floor ? (
          <span className="font-normal text-muted">{` · ${floor}`}</span>
        ) : null}
      </>
    );
  return (
    <section aria-labelledby={id} className="space-y-1.5">
      <SectionHeader
        id={id}
        level={3}
        title={t("title")}
        meta={<WalkFacts walk={walk} />}
      />
      <RowList>
        {walk.stops.flatMap((stop, i) =>
          stop.items.map((item) =>
            children(
              item,
              stop.code ? (
                <button
                  type="button"
                  aria-label={t("showSpot", { spot: stop.code })}
                  title={t("showSpot", { spot: stop.code })}
                  onClick={() => show([stop.code])}
                  className="-my-1 grid size-11 shrink-0 cursor-pointer place-items-center rounded-md focus-ring"
                >
                  <span data-visual="" className={`${NUMBER} size-6`}>
                    {i + 1}
                  </span>
                </button>
              ) : null,
              spotOf(stop, i),
            ),
          ),
        )}
      </RowList>
    </section>
  );
}
