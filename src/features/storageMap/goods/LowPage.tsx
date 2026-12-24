"use client";

import { useTranslations } from "next-intl";
import { DataGate } from "@/components/system/DataGate";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListRow } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { useCan } from "@/hooks/useCan";
import type { RefValue } from "@/lib/convex/clientRef";
import { useQuery } from "@/lib/convex/react";
import { deliveryRefs, stockProductRefs } from "@/lib/convex/stockApi";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { Group } from "../parts/Group";
import { TaskFailure } from "../parts/TaskFoot";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { Meter } from "../parts/Meter";

type Low = NonNullable<RefValue<typeof stockProductRefs.low>>["items"][number];

/** Products one change may ask for. */
const MOST_AT_ONCE = 60;

/** Everything below its minimum here, and one press to ask for all of it. */
export function LowPage() {
  const t = useTranslations("StockGoods.low");
  const { warehouseId, building } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const outcome = useQuery(stockProductRefs.low, {
    warehouseId,
    buildingId: building.id,
  });
  const task = useStockTask(deliveryRefs.askAll);
  const items = (outcome?.ok && outcome.value?.items) || [];
  const wanted = items
    .filter((item) => item.wanted.pieces > 0)
    .slice(0, MOST_AT_ONCE);
  return (
    <PanelPage
      title={t("title")}
      facts={building.name}
      parent={HOME}
      foot={
        mayPlan && wanted.length ? (
          <Button
            type="button"
            pending={task.busy}
            onClick={() =>
              task.act(
                {
                  warehouseId,
                  buildingId: building.id,
                  productIds: wanted.map(({ product }) => product.productId),
                },
                t("asked", { count: wanted.length }),
              )
            }
          >
            {t("askAll", { count: wanted.length })}
          </Button>
        ) : null
      }
    >
      <DataGate outcome={outcome}>
        {(value) =>
          value?.items.length ? (
            <>
              <p className="text-sm text-muted">{t("help")}</p>
              <Group
                title={t("products")}
                items={value.items}
                keyOf={({ product }) => product.productId}
                first={30}
              >
                {(item) => <LowRow item={item} />}
              </Group>
              {value.more ? <Notice title={t("more")} /> : null}
            </>
          ) : (
            <EmptyState title={t("none")} body={t("noneHelp")} />
          )
        }
      </DataGate>
      <TaskFailure task={task} />
    </PanelPage>
  );
}

function LowRow({ item }: { readonly item: Low }) {
  const t = useTranslations("StockGoods.low");
  const words = useWords();
  const { open } = useDesk();
  const mayPlan = useCan("stock", "planWork");
  const { product, least, here, coming, wanted, supplierName } = item;
  return (
    <ListRow
      title={product.name}
      facts={words.line(
        t("ofLeast", {
          here: words.number(here),
          least: words.pieces(least, product.productId),
        }),
        coming > 0 && t("coming", { amount: words.number(coming) }),
        supplierName,
      )}
      onOpen={() => open({ at: "product", id: product.productId })}
      actions={
        mayPlan && wanted.pieces > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t("orderOf", { product: product.name })}
            onClick={() => open({ at: "order", id: product.productId })}
          >
            {t("order")}
          </Button>
        ) : null
      }
    >
      <Meter share={least ? here / least : 1} className="mt-1.5" />
      <span className="mt-1 block text-xs leading-4 text-muted">
        {wanted.pieces > 0
          ? wanted.pallets === null
            ? t("wanted", {
                amount: words.pieces(wanted.pieces, product.productId),
              })
            : t("wantedPallets", {
                amount: words.pieces(wanted.pieces, product.productId),
                count: wanted.pallets,
              })
          : t("enough")}
      </span>
    </ListRow>
  );
}
