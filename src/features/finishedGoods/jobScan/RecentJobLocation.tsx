"use client";

import { useSyncExternalStore } from "react";
import { useQuery } from "convex/react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { QueryErrorBoundary } from "@/components/system/QueryErrorBoundary";
import { fgRefs } from "@/lib/convex/finishedGoodsApi";
import type { PickedLocation } from "./ticketDraft";

export function rememberJobLocation(
  storageKey: string,
  location: PickedLocation,
) {
  if (!location.code || !(location.locationId || location.zoneId)) return;
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify([
        location.code,
        location.locationId ?? "",
        location.zoneId ?? "",
        location.supportPositionId ?? "",
      ]),
    );
  } catch {
    // Storage is optional. Explicit search and scanning still work.
  }
}

function readPreference(storageKey: string) {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

function locationIdentity(raw: string) {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      !Array.isArray(value) ||
      value.length !== 4 ||
      !value.every((part) => typeof part === "string" && part.length <= 500)
    )
      return;
    const [code, locationId, zoneId, supportPositionId] = value as [
      string,
      string,
      string,
      string,
    ];
    if (code && (locationId || zoneId))
      return { code, locationId, zoneId, supportPositionId };
  } catch {
    // Older or malformed preferences cannot provide a destination.
  }
}

export function RecentJobLocation({
  storageKey,
  ...props
}: {
  storageKey: string;
  warehouseId: string;
  onPick: (location: PickedLocation) => void;
  onChange: () => void;
}) {
  const raw = useSyncExternalStore(
    subscribe,
    () => readPreference(storageKey),
    () => null,
  );
  const identity = raw ? locationIdentity(raw) : undefined;
  if (!identity) return null;
  return (
    <QueryErrorBoundary resetKey={`${storageKey}:${raw}`} fallback={() => null}>
      <VerifiedJobLocation identity={identity} {...props} />
    </QueryErrorBoundary>
  );
}

function VerifiedJobLocation({
  identity,
  warehouseId,
  onPick,
  onChange,
}: {
  identity: NonNullable<ReturnType<typeof locationIdentity>>;
  warehouseId: string;
  onPick: (location: PickedLocation) => void;
  onChange: () => void;
}) {
  const t = useTranslations("JobScan");
  const result = useQuery(fgRefs.resolveJobScanLocation, {
    warehouseId,
    code:
      identity.locationId && !identity.zoneId
        ? `ISAS:LOCATION:1:${identity.locationId}`
        : identity.code,
  });
  const current =
    result?.ok && result.value.ok ? result.value.location : undefined;
  if (
    !current ||
    (current.locationId ?? "") !== identity.locationId ||
    (current.zoneId ?? "") !== identity.zoneId ||
    (current.supportPositionId ?? "") !== identity.supportPositionId
  )
    return null;

  return (
    <div
      role="group"
      aria-label={t("lastLocation")}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border px-3 py-1"
    >
      <p className="min-w-0 flex-1 basis-24 text-sm wrap-anywhere">
        <span className="block text-xs text-muted">{t("lastLocation")}</span>
        <span className="font-mono font-semibold">{current.code}</span>
        {current.buildingName && (
          <span className="text-muted"> · {current.buildingName}</span>
        )}
      </p>
      <div className="flex min-w-0 flex-wrap gap-1">
        <Button
          type="button"
          className="min-h-11"
          onClick={() => onPick({ ...current, text: current.code })}
        >
          {t("useLastLocation")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="min-h-11"
          onClick={onChange}
        >
          {t("change")}
        </Button>
      </div>
    </div>
  );
}
