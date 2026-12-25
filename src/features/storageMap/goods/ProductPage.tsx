"use client";

import { Pencil, Settings2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { StatStrip } from "@/components/ui/StatStrip";
import { useCan } from "@/hooks/useCan";
import type { ProductPage as Product } from "@/lib/convex/stockApi";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Chip, ChipGroup, Mark } from "../parts/Chips";
import { Group } from "../parts/Group";
import { useGo } from "../parts/useGo";
import { usePalletWords } from "../parts/usePalletWords";
import { useWords } from "../parts/useWords";
import { bringHere } from "../parts/address";
import { Meter } from "../parts/Meter";
import { PRODUCTS } from "./records";
import { SpotList } from "./SpotList";
import { StockSplit } from "./StockSplit";
import { useSpots } from "./useSpots";

/** Longer than this nobody plans; the figure would only look exact. */
const LONG = 730;
/** A product in this building: what can leave, what comes, how long it lasts. */
export function ProductPage({ page }: { readonly page: Product }) {
  const t = useTranslations("StockGoods.product");
  const words = useWords();
  const { building, open } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const mayAdd = useCan("stock", "handleGoods");
  const maySet = useCan("stock", "changePlaces");
  const { product, here, coming, lastsDays, usePerDay, onTheWay } = page;
  const id = product.productId;
  const amount = (pieces: number) => words.pieces(pieces, id);
  const spots = useSpots(id);
  return (
    <PanelPage
      title={product.name}
      facts={words.line(
        product.sku,
        t("inStock", { amount: amount(here.pieces) }),
      )}
      side={
        maySet ? (
          <IconButton
            variant="ghost"
            label={t("settings")}
            className="text-muted"
            onClick={() => open({ at: "productSettings", id })}
          >
            <Settings2 aria-hidden="true" />
          </IconButton>
        ) : null
      }
      parent={PRODUCTS}
      foot={
        <>
          {mayPlan ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ at: "order", id })}
            >
              {t("order")}
            </Button>
          ) : null}
          {mayAdd ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ at: "addPallets", id })}
            >
              {t("add")}
            </Button>
          ) : null}
          {mayPlan ? (
            <Button
              type="button"
              disabled={here.free.pallets === 0}
              onClick={() => open({ at: "ship", tab: id })}
            >
              {t("ship")}
            </Button>
          ) : null}
        </>
      }
    >
      <StatStrip
        label={t("figures")}
        items={[
          {
            id: "free",
            label: t("free"),
            value: words.number(here.free.pieces),
            hint: product.unit,
          },
          {
            id: "coming",
            label: t("coming"),
            value: words.number(coming),
            hint: product.unit,
          },
          {
            id: "lasts",
            label: t("lasts"),
            value:
              lastsDays === null
                ? t("lastsUnknown")
                : lastsDays >= LONG
                  ? t("lastsLong")
                  : words.days(lastsDays),
            ...(usePerDay < 0.5
              ? {}
              : {
                  hint: t("perDay", {
                    amount: words.number(Math.round(usePerDay)),
                  }),
                }),
          },
        ]}
      />
      <StockSplit
        parts={[
          { key: "free", pallets: here.free.pallets },
          { key: "booked", pallets: here.booked.pallets },
          { key: "onHold", pallets: here.onHold.pallets },
          { key: "expired", pallets: here.expired.pallets },
          { key: "onTheWay", pallets: onTheWay.pallets },
        ]}
      />
      <Minimum page={page} maySet={maySet} />
      <Waiting productId={id} />
      <SpotList
        title={t("spots")}
        empty={t("noSpots")}
        legend={t("lit", { product: product.name })}
        spots={spots}
        lots
      />
      <Shipments page={page} />
      <Lots page={page} />
      <Group
        title={t("others")}
        items={page.buildings.filter((other) => other.id !== building.id)}
        keyOf={(other) => other.id}
      >
        {(other) => (
          <ListRow
            title={other.name}
            facts={words.line(
              words.pallets(other.pallets),
              amount(other.pieces),
              t("canLeave", { count: other.free.pallets }),
            )}
            actions={
              mayPlan && other.free.pallets > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t("bringFrom", { building: other.name })}
                  onClick={() =>
                    open(bringHere(id, building.id), { buildingId: other.id })
                  }
                >
                  {t("bring")}
                </Button>
              ) : null
            }
          />
        )}
      </Group>
      {page.more ? <Notice title={t("more")} /> : null}
    </PanelPage>
  );
}

function Minimum({
  page: { product, minimum, here, wanted },
  maySet,
}: {
  readonly page: Product;
  readonly maySet: boolean;
}) {
  const t = useTranslations("StockGoods.product");
  const words = useWords();
  const { open } = useDesk();
  const least = minimum?.least ?? 0;
  const short = least - here.pieces;
  if (!minimum)
    return maySet ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-3 dense:-ml-2"
        onClick={() => open({ at: "minimum", id: product.productId })}
      >
        {t("setMinimum")}
      </Button>
    ) : null;
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex flex-wrap justify-between gap-x-3 text-xs leading-4 text-muted tabular-nums">
          <span>
            {`${words.number(here.pieces)} / ${words.pieces(least, product.productId)}`}
          </span>
          {short > 0 ? (
            <span className="font-semibold text-warning">
              {t(wanted > 0 ? "short" : "shortButComing", {
                amount: words.number(short),
              })}
            </span>
          ) : null}
        </p>
        <Meter share={least ? here.pieces / least : 1} />
      </div>
      {maySet ? (
        <IconButton
          variant="ghost"
          label={t("changeMinimum")}
          className="-mr-2 text-muted"
          onClick={() => open({ at: "minimum", id: product.productId })}
        >
          <Pencil aria-hidden="true" />
        </IconButton>
      ) : null}
    </div>
  );
}

/** Pallets that wait for a spot, and the ones nobody has measured. */
function Waiting({ productId }: { readonly productId: string }) {
  const t = useTranslations("StockGoods.product");
  const { board, open, setPicked } = useDesk();
  const { factsOf } = usePalletWords();
  const mayMove = useCan("stock", "movePallets");
  const waiting = board.unplaced.waiting.filter(
    (pallet) => pallet.productId === productId,
  );
  const measured = (pallet: BoardPallet) => pallet.h !== null;
  const next = (at: "put" | "size", pallets: readonly BoardPallet[]) => {
    setPicked(new Set(pallets.map(({ id }) => id)));
    open({ at });
  };
  const list = (
    at: "put" | "size",
    title: string,
    action: string,
    pallets: readonly BoardPallet[],
  ) => (
    <Group
      title={title}
      items={pallets}
      keyOf={({ id }) => id}
      first={4}
      actions={
        mayMove && pallets.length ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => next(at, pallets)}
          >
            {action}
          </Button>
        ) : null
      }
    >
      {(pallet) => (
        <ListRow
          title={pallet.code}
          facts={factsOf(pallet)}
          onOpen={() => open({ at: "pallet", id: pallet.id })}
        />
      )}
    </Group>
  );
  return (
    <>
      {list("put", t("waiting"), t("chooseSpot"), waiting.filter(measured))}
      {list(
        "size",
        t("notMeasured"),
        t("addSize"),
        waiting.filter((pallet) => !measured(pallet)),
      )}
    </>
  );
}

function Shipments({ page }: { readonly page: Product }) {
  const t = useTranslations("StockGoods.product");
  const words = useWords();
  const { open } = useDesk();
  return (
    <Group title={t("shipments")} items={page.shipments} keyOf={({ id }) => id}>
      {({ id, number, to, leavesOn, line, pallets }) => (
        <ListRow
          title={to?.name ?? number}
          facts={words.line(
            t("leaves", { day: words.day(leavesOn) }),
            line &&
              t("asksFor", {
                amount:
                  line.unit === "PALLETS"
                    ? words.pallets(line.quantity)
                    : words.pieces(line.quantity, page.product.productId),
              }),
          )}
          value={t("bookedHere", { count: pallets })}
          onOpen={() => open({ at: "shipment", id })}
        />
      )}
    </Group>
  );
}

function Lots({ page }: { readonly page: Product }) {
  const t = useTranslations("StockGoods.product");
  const words = useWords();
  const { board, open } = useDesk();
  const go = useGo();
  const mayApprove = useCan("stock", "approveStock");
  const { productId } = page.product;
  const dated = page.settings.shelfLifeDays !== null;
  const lots = page.lots
    // Goods without a lot are only listed where they should have one.
    .filter(({ code }) => code !== "" || dated)
    .sort((a, b) => {
      const [x, y] = [a.expiresOn ?? "9999", b.expiresOn ?? "9999"];
      return x < y ? -1 : x > y ? 1 : a.since - b.since;
    });
  return (
    <ChipGroup title={t("lots")} items={lots} keyOf={({ code }) => code}>
      {({ id, code, expiresOn, pallets, pieces }) => {
        const left = expiresOn === null ? null : words.daysTo(expiresOn);
        const mark =
          left === null
            ? dated && ({ tone: "warning", label: t("noDate") } as const)
            : left <= board.rules.expirySoonDays &&
              ({
                tone: left < 0 ? "danger" : "warning",
                label:
                  left < 0 ? t("isExpired") : t("expiresIn", { days: left }),
              } as const);
        return (
          <Chip
            name={code || t("noLot")}
            figure={words.line(
              `×${pallets}`,
              left !== null && left >= 0 && words.daysShort(left),
            )}
            mark={mark ? <Mark tone={mark.tone} /> : null}
            said={words.line(
              words.pallets(pallets),
              words.pieces(pieces, productId),
              expiresOn !== null &&
                t("bestBefore", { day: words.day(expiresOn) }),
              mark && mark.label,
            )}
            {...(id !== null
              ? { onOpen: () => open({ at: "lot", id }) }
              : mayApprove
                ? { onOpen: () => void go.lot(productId, code) }
                : {})}
          />
        );
      }}
    </ChipGroup>
  );
}
