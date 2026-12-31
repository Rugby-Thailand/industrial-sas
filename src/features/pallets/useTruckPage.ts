"use client";

import { useState } from "react";
import { useQuery } from "@/lib/convex/react";
import { loadRefs, type LoadPage } from "@/lib/convex/stockApi";
import type { TruckDrawing } from "./TruckPicture";

/**
 * What the server says about one truck. The page stays as it was while its
 * first pallet gives it a number, and while it drives off.
 */
export function useTruckPage({
  warehouseId,
  buildingId,
  truckId,
  today,
}: {
  readonly warehouseId: string;
  readonly buildingId: string;
  readonly truckId: string | null;
  readonly today: string;
}) {
  const answer = useQuery(loadRefs.screen, {
    warehouseId,
    buildingId,
    today,
    ...(truckId === null ? {} : { shipmentId: truckId }),
  });
  // The first pallet gives the truck its number. Until that truck is read,
  // the page stays as it was, with that pallet on it.
  const [opened, setOpened] = useState<{
    readonly truckId: string;
    readonly palletIds: ReadonlySet<string>;
  }>();
  const [last, setLast] = useState<LoadPage>();
  const live = answer?.ok ? (answer.value ?? undefined) : undefined;
  const [departure, setDeparture] = useState<string>();
  /** The truck as it was seen here last: it drives off as it stood. */
  const [seen, setSeen] = useState<TruckDrawing>();
  if (live && live !== last) {
    setLast(live);
    if (live.load?.status === "LOADING") setDeparture(undefined);
    else if (
      live.load?.status === "SENT" &&
      last?.load?.status === "LOADING" &&
      last.load.id === live.load.id
    )
      setDeparture(live.load.id);
  }
  // The address follows a moment later, and then the truck itself. Somebody
  // can go on to a new truck before that: nothing is on that one yet.
  const [address, setAddress] = useState(truckId);
  if (address !== truckId) setAddress(truckId);
  if (
    opened &&
    (truckId === opened.truckId
      ? live !== undefined
      : address === opened.truckId)
  )
    setOpened(undefined);
  const waits =
    opened !== undefined && (truckId === null || opened.truckId === truckId);
  const page = live ?? (waits ? last : undefined);

  return {
    answer,
    live,
    page,
    /** Put on, but not in `page` yet. */
    opened: waits ? opened?.palletIds : undefined,
    open: (id: string, palletIds: readonly string[]) =>
      setOpened({ truckId: id, palletIds: new Set(palletIds) }),
    /** It left while somebody looked at it: how it stood then. */
    leaving: departure === truckId ? seen : undefined,
    setSeen,
  };
}
