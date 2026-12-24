"use client";

import { useTranslations } from "next-intl";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { ListRow } from "@/components/ui/ListRow";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useDesk } from "../desk/DeskContext";
import { Group } from "../parts/Group";
import { usePalletWords } from "../parts/usePalletWords";
import { useWords } from "../parts/useWords";
import { useSpotsLit, type Spot } from "./useSpots";

const NONE: readonly Spot[] = [];

/** Where it stands, lit on the map, with what somebody has to know. */
export function SpotList({
  title,
  empty,
  legend,
  spots,
  lots = false,
}: {
  readonly title: string;
  readonly empty: string;
  readonly legend: string;
  readonly spots: readonly Spot[];
  /** Names the lots on each spot. */
  readonly lots?: boolean;
}) {
  const t = useTranslations("StockGoods.spots");
  const words = useWords();
  const { markOf } = usePalletWords();
  const { board, open } = useDesk();
  // Pallets arrive in parts: some of the spots are no answer yet.
  const { loading } = board.stock;
  useSpotsLit(loading ? NONE : spots, legend);
  if (loading) return <LedgerPanelStatus state={{ kind: "LOADING" }} />;
  if (!spots.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <Group title={title} items={spots} keyOf={({ id }) => id}>
      {({ id, code, pallets, pieces, leaves }) => {
        const [first] = pallets;
        const names = [...new Set(pallets.flatMap(({ lot }) => lot || []))];
        const mark = pallets
          .map((pallet) => markOf(pallet, board.stock.pallets.get(pallet.id)))
          .find((one) => one !== null);
        return (
          <ListRow
            title={code}
            facts={words.line(
              words.pallets(pallets.length),
              first && words.pieces(pieces, first.productId),
              lots &&
                names.length > 0 &&
                t("lots", {
                  count: names.length,
                  lot: names[0]!,
                }),
            )}
            status={
              mark ? (
                <StatusBadge compact tone={mark.tone} label={mark.label} />
              ) : leaves ? null : (
                <StatusBadge compact tone="muted" label={t("stays")} />
              )
            }
            onOpen={() => open({ at: "spot", id })}
          />
        );
      }}
    </Group>
  );
}
