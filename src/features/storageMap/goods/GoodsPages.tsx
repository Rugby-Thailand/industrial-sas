"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useEffectiveGrants } from "@/components/providers/EffectiveGrantsContext";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { EmptyState } from "@/components/ui/EmptyState";
import type { FeatureAction } from "../../../../convex/model/authorization/featureRegistry";
import { useCan } from "@/hooks/useCan";
import { PanelPage } from "../desk/PanelPage";
import type { DeskPage, GoodsPage } from "../desk/pages";
import { DeliveryPage } from "./DeliveryPage";
import { ExpectPage } from "./ExpectPage";
import { ExpiredPage } from "./ExpiredPage";
import { KeptPage } from "./KeptPage";
import { LotEditPage } from "./LotEditPage";
import { LotPage } from "./LotPage";
import { LowPage } from "./LowPage";
import { MinimumPage } from "./MinimumPage";
import { COMING_IN } from "../parts/address";
import { LOTS, PRODUCTS, WithDelivery, WithLot, WithProduct } from "./records";
import { OrderPage } from "./OrderPage";
import { ProductPage } from "./ProductPage";
import { ProductSettings } from "./ProductSettings";
import { ReceivePage } from "./ReceivePage";

type Page = DeskPage & { readonly at: GoodsPage };

/** What comes in, products and lots. */
export function GoodsPages({ page }: { readonly page: Page }) {
  const t = useTranslations("StockGoods");
  const { at, id, tab } = page;
  switch (at) {
    case "delivery":
      return (
        <WithDelivery id={id} title={t("titles.delivery")}>
          {(delivery) => (
            <DeliveryPage delivery={delivery} closes={tab === "close"} />
          )}
        </WithDelivery>
      );
    case "expect":
      return (
        <MayDo right="planWork" parent={COMING_IN}>
          {id === undefined ? (
            <ExpectPage productId={tab} />
          ) : (
            <WithDelivery id={id} title={t("titles.delivery")}>
              {(delivery) => <ExpectPage live={delivery} />}
            </WithDelivery>
          )}
        </MayDo>
      );
    case "receive":
      return (
        <MayDo right="handleGoods" parent={COMING_IN}>
          <WithDelivery id={id} title={t("titles.receive")}>
            {(delivery) => <ReceivePage live={delivery} />}
          </WithDelivery>
        </MayDo>
      );
    case "kept":
      return (
        <MayDo right="approveStock" parent={COMING_IN}>
          <KeptPage id={id} />
        </MayDo>
      );
    case "order":
      return (
        <MayDo right="planWork" parent={PRODUCTS}>
          <WithProduct id={id} title={t("titles.product")}>
            {(product) => <OrderPage live={product} />}
          </WithProduct>
        </MayDo>
      );
    case "low":
      return <LowPage />;
    case "product":
      return (
        <WithProduct id={id} title={t("titles.product")}>
          {(product) => <ProductPage page={product} />}
        </WithProduct>
      );
    case "productSettings":
      return (
        <MayDo right="changePlaces" parent={PRODUCTS}>
          <WithProduct id={id} title={t("titles.product")}>
            {(product) => <ProductSettings live={product} />}
          </WithProduct>
        </MayDo>
      );
    case "minimum":
      return (
        <MayDo right="changePlaces" parent={PRODUCTS}>
          <WithProduct id={id} title={t("titles.product")}>
            {(product) => <MinimumPage live={product} />}
          </WithProduct>
        </MayDo>
      );
    case "lot":
      return (
        <WithLot id={id} title={t("titles.lot")}>
          {(lot) => <LotPage live={lot} />}
        </WithLot>
      );
    case "lotEdit":
      return (
        <MayDo right="approveStock" parent={LOTS}>
          <WithLot id={id} title={t("titles.lot")}>
            {(lot) => <LotEditPage live={lot} />}
          </WithLot>
        </MayDo>
      );
    case "expired":
      return <ExpiredPage />;
  }
}

/** A page that changes something, for somebody who may only look. */
function MayDo({
  right,
  parent,
  children,
}: {
  readonly right: FeatureAction<"stock">;
  readonly parent: DeskPage;
  readonly children: ReactNode;
}) {
  const t = useTranslations("StockGoods");
  const ready = useEffectiveGrants()?.ready === true;
  const may = useCan("stock", right);
  if (may) return children;
  return (
    <PanelPage title={t("title")} parent={parent}>
      {ready ? (
        <EmptyState title={t("notAllowed")} body={t("askAdmin")} />
      ) : (
        <LedgerPanelStatus state={{ kind: "LOADING" }} />
      )}
    </PanelPage>
  );
}
