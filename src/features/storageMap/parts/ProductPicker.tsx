"use client";

import type { ComponentProps } from "react";
import { ProductPicker as Picker } from "@/features/storageKit";
import { useDesk } from "../desk/DeskContext";

/** Finds one product of the warehouse the map is open for. */
export function ProductPicker(
  props: Omit<ComponentProps<typeof Picker>, "products" | "loading">,
) {
  const { products, productsLoading } = useDesk().board;
  return <Picker products={products} loading={productsLoading} {...props} />;
}
