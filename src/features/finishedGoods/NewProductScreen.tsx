"use client";

import { QueryGate } from "@/components/system/QueryGate";
import { ProductForm } from "./ProductForm";
import { useCan } from "@/hooks/useCan";
import {
  Heading,
  Loading,
  ViewOnlyNotice,
  useDraftKey,
  useFGCrumb,
  useFGText,
} from "./shared";

export function NewProductScreen() {
  const draftScope = useDraftKey("fg-product");
  if (!draftScope) return <Loading />;
  return (
    <QueryGate scope="WAREHOUSE">
      {(warehouseId) => (
        <NewProductWarehouseView
          draftScope={draftScope}
          warehouseId={warehouseId}
        />
      )}
    </QueryGate>
  );
}

function NewProductWarehouseView({
  draftScope,
  warehouseId,
}: {
  draftScope: string;
  warehouseId: string;
}) {
  const canManage = useCan("finishedGoodsLayoutOperations", "update");
  const { t } = useFGText();
  const fgCrumb = useFGCrumb();
  return canManage ? (
    <ProductForm
      key={`${draftScope}:${warehouseId}`}
      draftScope={draftScope}
      warehouseId={warehouseId}
    />
  ) : (
    <>
      <Heading title={t("copy.create-finished-good")} breadcrumbs={[fgCrumb]} />
      <ViewOnlyNotice />
    </>
  );
}
