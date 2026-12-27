"use client";

import { Warehouse } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectControl } from "@/components/ui/SelectControl";
import type { StockBuilding } from "@/lib/convex/stockApi";

/** The building the pallets wait in. It is asked once on a device. */
export function WhereYouPack({
  buildings,
  building,
  missing,
  disabled,
  onChoose,
}: {
  readonly buildings: readonly StockBuilding[];
  readonly building: StockBuilding | undefined;
  /** Somebody tapped Full without one. */
  readonly missing: boolean;
  readonly disabled: boolean;
  readonly onChoose: (buildingId: string) => void;
}) {
  const t = useTranslations("PalletsFloor.pack");
  const [changing, setChanging] = useState(false);
  if (building && !changing)
    return (
      <Button
        variant="ghost"
        size="sm"
        className="max-w-full"
        aria-label={t("changeBuilding", { building: building.name })}
        disabled={disabled}
        onClick={() => setChanging(true)}
      >
        <Warehouse aria-hidden="true" />
        <span className="truncate">{building.name}</span>
      </Button>
    );
  return (
    <div className="w-60 max-w-full">
      <SelectControl
        size="compact"
        label={t("building")}
        value={building?.id ?? ""}
        options={buildings.map(({ id, name }) => ({ value: id, label: name }))}
        placeholder={t("chooseBuilding")}
        emptyLabel={t("chooseBuilding")}
        invalid={missing}
        disabled={disabled}
        onValueChange={(next) => {
          setChanging(false);
          onChoose(next);
        }}
      />
    </div>
  );
}
