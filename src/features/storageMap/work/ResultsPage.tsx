"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { useDebouncedSearch } from "@/hooks/useScanContinuation";
import { useQuery } from "@/lib/convex/react";
import { deliveryRefs, paperRefs, shipmentRefs } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { useDeskSearch } from "../desk/DeskSearch";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage } from "../desk/pages";
import { clearCode } from "@/features/storageKit";
import { Group } from "../parts/Group";
import { PalletRow } from "../parts/PalletRow";
import { useWords } from "../parts/useWords";
import { spotFacts } from "./stockRows";
import { useGo } from "../parts/useGo";
import { useSay } from "./useSay";
import { groupBy } from "../parts/groupBy";

/** Everything the search box finds, in this building first. */
export function ResultsPage() {
  const t = useTranslations("StockWork.results");
  const { board, open, query, buildings, now } = useDesk();
  const { hits, elsewhere, goThere } = useDeskSearch();
  const words = useWords();
  const say = useSay();
  const go = useGo();
  const text = clearCode(query).toLowerCase();
  const papers = usePapers(text);
  const { stock, unplaced } = board;
  /** Pallets without a spot are not on the map, but people look for them. */
  const loose = useMemo(
    () =>
      text === ""
        ? []
        : [...unplaced.waiting, ...unplaced.missing].filter(({ code, lot }) =>
            [code, lot].some((value) => value.toLowerCase().includes(text)),
          ),
    [unplaced, text],
  );
  const wanted = useMemo(
    () => new Set(hits?.products.map(({ id }) => id)),
    [hits],
  );
  const spotsOf = useMemo(
    () =>
      groupBy(
        [...stock.pallets.values()].filter(({ pallet }) =>
          wanted.has(pallet.productId),
        ),
        ({ pallet }) => pallet.productId,
      ),
    [stock, wanted],
  );
  const waitingOf = useMemo(
    () => groupBy(hits?.waiting ?? [], ({ productId }) => productId),
    [hits],
  );
  if (!hits)
    return (
      <PanelPage title={t("title")}>
        <EmptyState compact title={t("start")} body={t("hint")} />
      </PanelPage>
    );
  const pallets = [...hits.pallets.map(({ pallet }) => pallet), ...loose];
  const found =
    hits.products.length +
      hits.places.length +
      pallets.length +
      hits.lots.length +
      papers.items.length >
    0;
  const building =
    elsewhere && buildings.find(({ id }) => id === elsewhere.buildingId);
  return (
    <PanelPage title={t("title")}>
      {elsewhere ? (
        <Notice
          title={
            building
              ? t("isIn", { code: elsewhere.code, building: building.name })
              : t("notOnMap", { code: elsewhere.code })
          }
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => goThere(elsewhere)}
            >
              {building ? t("goThere") : t("open")}
            </Button>
          }
        />
      ) : null}
      {found || elsewhere ? null : elsewhere === undefined ||
        papers.loading ||
        stock.loading ||
        board.productsLoading ||
        board.unplacedLoading ? (
        <p role="status" className="text-sm text-muted">
          {t("looking")}
        </p>
      ) : (
        <EmptyState
          title={t("nothing", { text: query.trim() })}
          body={t("hint")}
        />
      )}
      <Group title={t("products")} items={hits.products} keyOf={({ id }) => id}>
        {({ id, name, sku }) => {
          const placed = spotsOf.get(id) ?? [];
          const waiting = waitingOf.get(id)?.length ?? 0;
          const count = placed.length + waiting;
          const unknown = stock.loading || board.unplacedLoading;
          return (
            <ListRow
              title={name}
              facts={words.line(
                sku,
                placed.length > 0 &&
                  words.spots(new Set(placed.map(({ at }) => at)).size),
                waiting > 0 && t("waiting", { count: waiting }),
                count === 0 && !unknown && t("noStock"),
              )}
              value={count ? words.pallets(count) : null}
              onOpen={() => open({ at: "product", id })}
            />
          );
        }}
      </Group>
      <Group
        title={t("spots")}
        items={hits.places}
        keyOf={({ place }) => place.id}
      >
        {(state) => {
          const { used, room } = spotFacts(state, now);
          return (
            <ListRow
              title={state.place.code}
              facts={
                state.seats.length
                  ? say.goods(state.seats.map((s) => s.pallet))
                  : t("empty")
              }
              value={t("usedOf", { used, room })}
              onOpen={() => go.spot(state.place.id)}
            />
          );
        }}
      </Group>
      <Group title={t("pallets")} items={pallets} keyOf={({ id }) => id}>
        {(pallet) => <PalletRow pallet={pallet} product place />}
      </Group>
      <Group
        title={t("papers")}
        items={papers.items}
        keyOf={({ page }) => `${page.at}/${page.id}`}
      >
        {({ page, name, facts }) => (
          <ListRow title={name} facts={facts} onOpen={() => open(page)} />
        )}
      </Group>
      {papers.more && (papers.items.length > 0 || !found) ? (
        <p className="text-xs text-muted">{t("morePapers")}</p>
      ) : null}
      <Group
        title={t("lots")}
        items={hits.lots}
        keyOf={({ productId, lot }) => `${productId}|${lot}`}
      >
        {({ productId, lot, pallets: count }) => (
          <ListRow
            title={lot}
            facts={words.product(productId)}
            value={words.pallets(count)}
            onOpen={() => void go.lot(productId, lot)}
          />
        )}
      </Group>
    </PanelPage>
  );
}

interface Paper {
  readonly page: DeskPage;
  readonly name: string;
  readonly facts: string;
}

/** Shipments and deliveries, also finished ones, by name, number or note. */
function usePapers(text: string) {
  const t = useTranslations("StockWork.results");
  const { warehouseId, building, today } = useDesk();
  const words = useWords();
  const at = { warehouseId, buildingId: building.id, today };
  const asked = useDebouncedSearch(text);
  const skip = text === "";
  const shipments = useQuery(shipmentRefs.list, skip ? "skip" : at);
  const deliveries = useQuery(deliveryRefs.list, skip ? "skip" : at);
  const finished = useQuery(
    paperRefs.find,
    asked === "" || skip
      ? "skip"
      : { warehouseId, buildingId: building.id, text: asked },
  );
  const has = (...values: readonly (string | null | undefined)[]) =>
    values.some((value) => value?.toLowerCase().includes(text));
  const items: Paper[] = [
    ...((shipments?.ok && shipments.value?.items) || [])
      .filter(({ number, reference, to }) => has(number, reference, to?.name))
      .map(({ id, number, reference, to, leavesOn }) => ({
        page: { at: "shipment", id } as const,
        name: to?.name ?? number,
        facts: words.line(
          t("shipment", { day: words.day(leavesOn) }),
          reference ?? number,
        ),
      })),
    ...((deliveries?.ok && deliveries.value?.items) || [])
      .filter(({ number, reference, supplierName }) =>
        has(number, reference, supplierName),
      )
      .map(({ id, number, reference, supplierName, expectedOn }) => ({
        page: { at: "delivery", id } as const,
        name: supplierName || number,
        facts: words.line(
          t("delivery", { day: words.day(expectedOn) }),
          reference ?? number,
        ),
      })),
    ...((finished?.ok && finished.value?.items) || []).map(
      ({ kind, id, name, paper, at: when }) => ({
        page: { at: kind === "sent" ? "sent" : "delivery", id } as const,
        name,
        facts: words.line(t(kind, { when: words.moment(when) }), paper),
      }),
    ),
  ];
  return {
    // A delivery that came in part is among the open ones and the finished.
    items: skip
      ? []
      : items.filter(
          ({ page }, at) =>
            items.findIndex((other) => other.page.id === page.id) === at,
        ),
    /** Older papers that were not looked through. */
    more: !skip && finished?.ok === true && finished.value?.more === true,
    loading:
      !skip &&
      [shipments, deliveries, finished].some((answer) => answer === undefined),
  };
}
