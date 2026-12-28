"use client";

import { MapPin, Printer, Smartphone } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SelectControl } from "@/components/ui/SelectControl";
import type { Bay } from "../../../convex/model/stock/prints";
import { PRINT_HERE, type BayChoice } from "./printChoice";

/**
 * Which bay this device is at and where its stickers print, kept on the
 * device. A warehouse that names no bays is not asked.
 */
export function BayChooser({
  bays,
  choice,
  station,
  disabled,
  onChoose,
}: {
  readonly bays: readonly Bay[];
  readonly choice: BayChoice;
  /** Where the stickers go; null: they print on this device. */
  readonly station: Bay | null;
  readonly disabled: boolean;
  readonly onChoose: (change: Partial<BayChoice>) => void;
}) {
  const t = useTranslations("PalletsFloor.bay");
  const [open, setOpen] = useState(false);
  const bay = bays.find(({ id }) => id === choice.bayId);
  if (!bays.length) return null;
  const options = bays.map(({ id, name }) => ({ value: id, label: name }));
  if (!open) {
    const Where = station ? Printer : Smartphone;
    const printsAt = station ? station.name : t("here");
    return (
      <Button
        variant="ghost"
        size="sm"
        className="max-w-full"
        aria-label={t("change", {
          bay: bay?.name ?? t("none"),
          printer: printsAt,
        })}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <span className="truncate">{bay?.name ?? t("choose")}</span>
        <Where aria-hidden="true" />
        <span className="truncate">{printsAt}</span>
      </Button>
    );
  }
  return (
    <div className="grid w-64 max-w-full gap-2">
      <div className="flex items-center gap-2 *:last:min-w-0 *:last:flex-1">
        <MapPin
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <div>
          <SelectControl
            size="compact"
            label={t("at")}
            value={bay?.id ?? ""}
            options={options}
            placeholder={t("choose")}
            emptyLabel={t("choose")}
            disabled={disabled}
            onValueChange={(bayId) =>
              // A new bay prints at its own station again.
              onChoose({ bayId, printAt: null })
            }
          />
        </div>
      </div>
      <div className="flex items-center gap-2 *:last:min-w-0 *:last:flex-1">
        <Printer
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <div>
          <SelectControl
            size="compact"
            label={t("printAt")}
            value={station?.id ?? PRINT_HERE}
            options={[{ value: PRINT_HERE, label: t("here") }, ...options]}
            placeholder={t("here")}
            emptyLabel={t("here")}
            disabled={disabled}
            onValueChange={(printAt) => onChoose({ printAt })}
          />
        </div>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="justify-self-center"
        onClick={() => setOpen(false)}
      >
        {t("done")}
      </Button>
    </div>
  );
}
