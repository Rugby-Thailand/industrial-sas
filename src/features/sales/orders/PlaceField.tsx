"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Input } from "@/components/ui/input";
import { SelectControl } from "@/components/ui/SelectControl";
import { useQuery_experimental } from "@/lib/convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ORDER_LIMITS as LIMITS } from "../../../../convex/model/sales/orders";
import { LOW_FIELD } from "../parts";
import { orderRefs, type OrderPlace } from "./orderApi";

export function usePlaces(customerId: Id<"customers">): readonly OrderPlace[] {
  const answer = useQuery_experimental({
    query: orderRefs.places,
    args: { customerId },
  });
  return answer.status === "success" && answer.data.ok ? answer.data.value : [];
}

export interface Where {
  readonly place: string;
  readonly siteId?: Id<"customerSites"> | undefined;
}
const TYPED = "typed";

/**
 * Where it goes: one of the customer's places, or words of somebody's own.
 * A customer without a place in the app has only the words.
 */
export function PlaceField({
  places,
  value: { place, siteId },
  label,
  onChange,
}: {
  readonly places: readonly OrderPlace[];
  readonly value: Where;
  readonly label: string;
  readonly onChange: (where: Where) => void;
}) {
  const t = useTranslations("SalesOrders.place");
  const [types, setTypes] = useState(false);
  const chosen = places.find((one) => one.siteId === siteId);
  // A place that was chosen before stays, also when it is not in use now.
  const gone = siteId !== undefined && !chosen;
  const value = siteId ?? (types || place !== "" ? TYPED : "");
  const words = (
    <Input
      aria-label={label}
      placeholder={t("words")}
      maxLength={LIMITS.place}
      className={LOW_FIELD}
      value={place}
      onChange={(event) => onChange({ place: event.target.value })}
    />
  );
  if (places.length === 0 && !gone) return words;
  return (
    <div className="grid min-w-0 gap-1.5">
      <SelectControl
        label={label}
        placeholder={t("none")}
        emptyLabel={t("none")}
        size="compact"
        className="min-h-9"
        value={value}
        options={[
          { value: "", label: t("none") },
          ...places.map((one) => ({ value: one.siteId, label: one.name })),
          ...(gone ? [{ value: siteId, label: place || t("gone") }] : []),
          { value: TYPED, label: t("other") },
        ]}
        onValueChange={(next) => {
          setTypes(next === TYPED);
          const site = places.find((one) => one.siteId === next);
          if (site) onChange({ place: site.name, siteId: site.siteId });
          else if (next !== siteId) onChange({ place: "" });
        }}
      />
      {value === TYPED ? words : null}
    </div>
  );
}
