"use client";

import { Warehouse } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectControl } from "@/components/ui/SelectControl";
import type { StockBuilding } from "@/lib/convex/stockApi";

type Named = Pick<StockBuilding, "id" | "name">;

/** The building somebody works in. It is asked once on a device. */
export function WhereYouPack({
  use = "pack",
  buildings,
  building,
  missing = false,
  disabled = false,
  onChoose,
}: {
  readonly use?: "pack" | "load" | "store";
  readonly buildings: readonly Named[];
  readonly building: Named | undefined;
  /** Somebody went on without one. */
  readonly missing?: boolean;
  readonly disabled?: boolean;
  readonly onChoose: (buildingId: string) => void;
}) {
  const t = useTranslations(`PalletsFloor.${use}`);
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
    <div className={use === "load" ? "w-full sm:w-60" : "w-60 max-w-full"}>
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
