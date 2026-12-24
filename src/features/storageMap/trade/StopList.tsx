"use client";

import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { useDesk } from "../desk/DeskContext";
import { useWords } from "../parts/useWords";
import type { Stop, Walk } from "./useWalk";

/** "5 stops, about 120 m between them". Nothing for a single stop. */
function WalkFacts({ walk }: { readonly walk: Walk<unknown> }) {
  const t = useTranslations("StockTrade.walk");
  const { route, floors } = walk;
  const count = route.stops.length;
  if (count < 2) return null;
  return (
    <p className="text-xs leading-4 text-muted">
      {route.legs.length
        ? t("stopsAndWay", {
            count,
            metres: Math.max(1, Math.round(route.metres)),
            floors,
          })
        : t("stops", { count })}
    </p>
  );
}

function ShowButton({ code }: { readonly code: string }) {
  const t = useTranslations("StockTrade.walk");
  const { show } = useDesk();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={t("showSpot", { spot: code })}
      onClick={() => show([code])}
    >
      {t("show")}
    </Button>
  );
}

const useStopName = (walk: Walk<unknown>) => {
  const t = useTranslations("StockTrade.walk");
  const map = useTranslations("StockMap");
  const words = useWords();
  const { loading } = useDesk().board.stock;
  const several = walk.stops.length > 1;
  return ({ code, floor }: Stop<unknown>, i: number) =>
    code === ""
      ? loading
        ? map("stockLoading")
        : t("nowhere")
      : words.line(several ? `${i + 1}. ${code}` : code, floor);
};

/** What to fetch, stop by stop in walking order. To read, not to tick. */
export function StopList<
  Item extends {
    readonly id: string;
    readonly place: string;
    readonly code: string;
    readonly pieces: number;
    readonly onPallet: number;
    readonly part: boolean;
    readonly product: { readonly productId: string; readonly name: string };
  },
>({ walk }: { readonly walk: Walk<Item> }) {
  const t = useTranslations("StockTrade.walk");
  const id = useId();
  const words = useWords();
  const nameOf = useStopName(walk);
  if (walk.stops.length === 0) return null;
  const pallet = ({ code, part, pieces, onPallet, product }: Item) =>
    part
      ? t("part", {
          pallet: code,
          pieces: words.number(pieces),
          all: words.pieces(onPallet, product.productId),
        })
      : code;
  return (
    <section aria-labelledby={id} className="space-y-1.5">
      <SectionHeader id={id} level={3} title={t("title")} />
      <WalkFacts walk={walk} />
      <RowList>
        {walk.stops.map((stop, i) => (
          <ListRow
            key={stop.code}
            title={nameOf(stop, i)}
            facts={stop.items.map(pallet).join(", ")}
            actions={stop.code ? <ShowButton code={stop.code} /> : null}
          />
        ))}
      </RowList>
    </section>
  );
}

/** The same stops with a row for every pallet, for loading. */
export function StopRows<Item extends { readonly id: string }>({
  walk,
  children,
}: {
  readonly walk: Walk<Item>;
  /** One `TickRow`. */
  readonly children: (item: Item) => ReactNode;
}) {
  const t = useTranslations("StockTrade.walk");
  const id = useId();
  const nameOf = useStopName(walk);
  return (
    <section aria-labelledby={id} className="space-y-1.5">
      <SectionHeader id={id} level={3} title={t("title")} />
      <WalkFacts walk={walk} />
      <ol className="space-y-2">
        {walk.stops.map((stop, i) => (
          <li key={stop.code}>
            <div className="flex min-h-8 items-center justify-between gap-2">
              <h4 className="min-w-0 text-sm leading-5 font-semibold wrap-anywhere tabular-nums">
                {nameOf(stop, i)}
              </h4>
              {stop.code ? <ShowButton code={stop.code} /> : null}
            </div>
            <RowList>{stop.items.map(children)}</RowList>
          </li>
        ))}
      </ol>
    </section>
  );
}
