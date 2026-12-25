"use client";

import { Settings2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { StatStrip } from "@/components/ui/StatStrip";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useCan } from "@/hooks/useCan";
import type { ProductPage as Product } from "@/lib/convex/stockApi";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Group } from "../parts/Group";
import { useGo } from "../parts/useGo";
import { useList } from "../parts/useList";
import { usePalletWords } from "../parts/usePalletWords";
import { useWords } from "../parts/useWords";
import { bringHere } from "../parts/address";
import { Meter } from "../parts/Meter";
import { PRODUCTS } from "./records";
import { SpotList } from "./SpotList";
import { useSpots } from "./useSpots";

/** Longer than this nobody plans; the figure would only look exact. */
const LONG = 730;
/** A product in this building: what can leave, what comes, how long it lasts. */
export function ProductPage({ page }: { readonly page: Product }) {
  const t = useTranslations("StockGoods.product");
  const words = useWords();
  const list = useList();
  const { building, open } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const mayAdd = useCan("stock", "handleGoods");
  const maySet = useCan("stock", "changePlaces");
  const { product, here, coming, lastsDays, usePerDay, onTheWay } = page;
  const id = product.productId;
  const amount = (pieces: number) => words.pieces(pieces, id);
  const spots = useSpots(id);
  const kept = [
    here.booked.pallets > 0 && t("booked", { count: here.booked.pallets }),
    here.onHold.pallets > 0 && t("onHold", { count: here.onHold.pallets }),
    here.expired.pallets > 0 && t("expired", { count: here.expired.pallets }),
    onTheWay.pallets > 0 && t("onTheWay", { count: onTheWay.pallets }),
  ].filter((text) => text !== false);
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
          },
        ]}
      />
      <div className="space-y-1.5">
        <Minimum page={page} maySet={maySet} />
        {kept.length ? <p className="text-sm">{list(kept)}</p> : null}
        <p className="text-xs leading-4 text-muted">
          {usePerDay < 0.5
            ? t("hardlyUsed")
            : t("use", { amount: amount(Math.round(usePerDay)) })}
        </p>
      </div>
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
  return (
    <div className="space-y-1.5">
      <div className="flex min-h-9 items-center justify-between gap-2 [--button-height:2.25rem]">
        <p className="min-w-0 text-sm">
          {minimum
            ? t("ofLeast", {
                here: words.number(here.pieces),
                least: words.pieces(least, product.productId),
              })
            : t("noMinimum")}
        </p>
        {maySet ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t(minimum ? "changeMinimum" : "setMinimum")}
            onClick={() => open({ at: "minimum", id: product.productId })}
          >
            {t(minimum ? "change" : "setMinimum")}
          </Button>
        ) : null}
      </div>
      {minimum ? <Meter share={least ? here.pieces / least : 1} /> : null}
      {minimum && short > 0 ? (
        <p className="text-sm text-warning">
          {t(wanted > 0 ? "short" : "shortButComing", {
            amount: words.pieces(short, product.productId),
          })}
        </p>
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
    <Group title={t("lots")} items={lots} keyOf={({ code }) => code}>
      {({ id, code, expiresOn, pallets, pieces }) => {
        const left = expiresOn === null ? null : words.daysTo(expiresOn);
        return (
          <ListRow
            title={code || t("noLot")}
            facts={words.line(
              words.pallets(pallets),
              words.pieces(pieces, productId),
              expiresOn !== null &&
                t("bestBefore", { day: words.day(expiresOn) }),
            )}
            status={
              left === null ? (
                dated && (
                  <StatusBadge compact tone="warning" label={t("noDate")} />
                )
              ) : left > board.rules.expirySoonDays ? null : (
                <StatusBadge
                  compact
                  tone={left < 0 ? "danger" : "warning"}
                  label={
                    left < 0 ? t("isExpired") : t("expiresIn", { days: left })
                  }
                />
              )
            }
            {...(id !== null
              ? { onOpen: () => open({ at: "lot", id }) }
              : mayApprove
                ? { onOpen: () => void go.lot(productId, code) }
                : {})}
          />
        );
      }}
    </Group>
  );
}
