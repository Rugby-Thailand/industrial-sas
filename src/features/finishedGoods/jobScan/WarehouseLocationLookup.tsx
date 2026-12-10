"use client";

import { useRef } from "react";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { useStorageLookupText } from "../scopedText";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  type DialogCompletionHandle,
} from "@/components/ui/dialog";
import { useCan } from "@/hooks/useCan";
import { LocationPicker } from "./LocationPicker";
import type { PickedLocation } from "./ticketDraft";

export type WarehouseLocationSelection = PickedLocation & {
  locationId: string;
  code: string;
};

export function WarehouseLocationLookup({
  warehouseId,
  label,
  onPick,
  triggerId,
}: {
  readonly warehouseId: string;
  readonly label: string;
  /** Lets clearing the picked location return focus to this trigger. */
  readonly triggerId?: string | undefined;
  readonly onPick: (location: WarehouseLocationSelection) => void;
}) {
  const t = useStorageLookupText();
  const canReadImage = useCan("finishedGoodsLayoutOperations", "update");
  const completion = useRef<DialogCompletionHandle>(null);

  return (
    <Dialog completionRef={completion}>
      <DialogTrigger asChild>
        <Button
          id={triggerId}
          variant="outline"
          type="button"
          className="shrink-0"
        >
          <ScanIcon aria-hidden="true" className="size-4" />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            {t("locationLookupDescription")}
          </DialogDescription>
        </DialogHeader>
        <LocationPicker
          warehouseId={warehouseId}
          allowUnmapped={false}
          allowRegistration={false}
          canReadImage={canReadImage}
          presentation="compact"
          onPick={(location) => {
            if (!location.locationId || !location.code) return;
            const selected = {
              ...location,
              locationId: location.locationId,
              code: location.code,
            };
            completion.current?.completeOwned?.(() => onPick(selected));
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
