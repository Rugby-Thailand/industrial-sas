"use client";

import { useFormatter, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { TruckSize } from "../../../convex/model/stock/trucks";
import { useTruckWords } from "./useTruckWords";

/** How full the truck is. The weight only where the app knows one. */
export function TruckMeters({
  size,
  pallets,
  weight,
}: {
  readonly size: TruckSize;
  /** That go, or that are on already. */
  readonly pallets: number;
  readonly weight: { readonly kg: number; readonly atLeast: boolean } | null;
}) {
  const t = useTranslations("PalletsFloor.plan");
  const format = useFormatter();
  const { tonnes } = useTruckWords();
  return (
    <div className="flex gap-4">
      <Meter
        name={t("pallets")}
        value={`${format.number(pallets)} / ${format.number(size.pallets)}`}
        part={pallets / size.pallets}
      />
      {weight ? (
        <Meter
          name={t("weight")}
          value={
            (weight.atLeast ? `${t("atLeast")} ` : "") +
            t("tonnes", {
              tonnes:
                size.kg === undefined
                  ? tonnes(weight.kg)
                  : `${tonnes(weight.kg)} / ${tonnes(size.kg)}`,
            })
          }
          part={size.kg === undefined ? null : weight.kg / size.kg}
        />
      ) : null}
    </div>
  );
}

function Meter({
  name,
  value,
  part,
}: {
  readonly name: string;
  readonly value: string;
  /** 1 is full. Null: there is no limit to show. */
  readonly part: number | null;
}) {
  const over = part !== null && part > 1;
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-xs leading-5 text-muted">{name}</span>
        <span
          className={cn(
            "text-sm font-semibold tabular-nums",
            over && "text-danger",
          )}
        >
          {value}
        </span>
      </div>
      {part === null ? null : (
        <div
          aria-hidden="true"
          className="h-1 overflow-hidden rounded-full bg-border"
        >
          <div
            className={cn("h-full", over ? "bg-danger" : "bg-link")}
            style={{ width: `${Math.min(1, part) * 100}%` }}
          />
        </div>
      )}
    </div>
  );
}
