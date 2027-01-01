"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { useQuery_experimental } from "@/lib/convex/react";
import {
  ORDER_STEP_PERMISSION,
  type OrderRights,
} from "../../../../convex/model/sales/orders";
import {
  StepGate,
  usePersonOf,
  useRoundedNow,
  useStepRights,
} from "../salesAccess";
import { orderRefs } from "./orderApi";

export const useOrderRights = (): OrderRights | null =>
  useStepRights(ORDER_STEP_PERMISSION);

/** Orders are for people with one of their steps; the Cost maker has none. */
export function OrderGate({
  children,
}: {
  readonly children: (rights: OrderRights) => ReactNode;
}) {
  const t = useTranslations("SalesOrders");
  return (
    <StepGate
      rights={useOrderRights()}
      title={t("title")}
      loading={t("loading")}
      noAccess={{ title: t("noAccessTitle"), body: t("noAccessBody") }}
    >
      {children}
    </StepGate>
  );
}

/** Who has each step of an order, for "Ask Krit". */
export function useOrderPeople() {
  const t = useTranslations("SalesOrders.roles");
  const at = useRoundedNow();
  const answer = useQuery_experimental({
    query: orderRefs.people,
    args: { at },
  });
  return usePersonOf(
    answer.status === "success" && answer.data.ok ? answer.data.value : [],
    t,
  );
}
export type OrderPeople = ReturnType<typeof useOrderPeople>;
