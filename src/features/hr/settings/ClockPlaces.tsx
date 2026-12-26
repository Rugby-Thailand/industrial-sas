"use client";

import { Camera, Lock, LocateFixed, Plus, QrCode } from "lucide-react";
import { useRef, useState } from "react";

import AnimatedToggle from "@/components/ui/animated-toggle";
import { Button } from "@/components/ui/button";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { Segmented } from "@/components/ui/Segmented";
import { StatusIcon } from "@/components/ui/StatusIcon";
import { hrRefs } from "@/lib/convex/hrApi";
import { useMutation, useQuery } from "@/lib/convex/react";
import { cn } from "@/lib/utils";

import { useHrError } from "../HrShared";
import { Loaded } from "./Loaded";
import { PlaceCode } from "./PlaceCode";
import { PlaceEditor } from "./PlaceEditor";
import { PlacePicture } from "./PlacePicture";
import type { PlaceRow } from "./places";
import { SaveBar } from "./SaveBar";
import { usePosition } from "./usePosition";
import { useSettingsWords } from "./useSettingsWords";
import { useVersionedDraft } from "./useVersionedDraft";
import { Workplaces } from "./Workplaces";

const SELFIE = ["OFF", "OPTIONAL", "REQUIRED"] as const;

interface Places {
  readonly ok: true;
  readonly qrAvailable: boolean;
  readonly settings: {
    readonly placeRequired: boolean;
    readonly selfie: (typeof SELFIE)[number];
    readonly version: number;
  };
  readonly items: readonly PlaceRow[];
}

/** Where people clock in, and what they show when they do. */
export function ClockPlaces() {
  return (
    <Workplaces surface="clock-places">
      {(siteId) => <SitePlaces siteId={siteId} />}
    </Workplaces>
  );
}

function SitePlaces({ siteId }: { readonly siteId: string }) {
  const outcome = useQuery(hrRefs.clockPlaces, { warehouseId: siteId });
  return (
    <Loaded<Places> outcome={outcome}>
      {(value) => (
        <>
          <PlaceTiles siteId={siteId} {...value} />
          <ClockRules siteId={siteId} {...value} />
        </>
      )}
    </Loaded>
  );
}

function PlaceTiles({
  siteId,
  items,
  qrAvailable,
  settings,
}: Places & { readonly siteId: string }) {
  const { t, distance } = useSettingsWords();
  const position = usePosition();
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  // Forward opens the place this history entry belonged to.
  const last = useRef<{ id: string | null }>({ id: null });
  const [code, setCode] = useState<PlaceRow | null>(null);
  const open = (id: string | null, here = false) => {
    if (here) position.find();
    else position.reset();
    last.current = { id };
    setEditing({ id });
  };
  const row = items.find((item) => item.id === editing?.id);
  const on = items.filter((item) => item.status === "ACTIVE");
  return (
    <section aria-label={t("row.places")} className="space-y-2">
      {items.length === 0 ? (
        <>
          <PlacePicture />
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p className="flex items-center gap-1.5 text-sm leading-6 text-text">
              <StatusIcon plain tone="warning" />
              {t("value.noPlace")}
            </p>
            <Button type="button" onClick={() => open(null, true)}>
              <LocateFixed aria-hidden="true" />
              {t("places.here")}
            </Button>
          </div>
        </>
      ) : (
        <ul
          className={cn(
            "grid gap-x-3 gap-y-4",
            items.length === 1
              ? "sm:grid-cols-2"
              : "grid-cols-2 sm:grid-cols-3",
          )}
        >
          {items.map((item) => {
            const off = item.status === "INACTIVE";
            return (
              <li key={item.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => open(item.id)}
                  className="block w-full cursor-pointer rounded-md text-left focus-ring"
                >
                  <PlacePicture
                    qr={item.method === "QR"}
                    radius={item.radiusMeters}
                    off={off}
                  />
                  <span className="mt-1.5 block text-sm leading-6 font-semibold wrap-anywhere text-text">
                    {item.name}
                  </span>
                  <span className="block text-xs leading-5 text-muted">
                    {[
                      ...(off ? [t("places.off")] : []),
                      item.radiusMeters === undefined
                        ? t("places.QR")
                        : t("places.reach", {
                            distance: distance(item.radiusMeters),
                          }),
                    ].join(" · ")}
                  </span>
                </button>
                {item.method === "QR" && !off ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="-ml-2 px-2"
                    aria-label={t("places.codeOf", { name: item.name })}
                    onClick={() => setCode(item)}
                  >
                    <QrCode aria-hidden="true" />
                    {t("places.showCode")}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Button
        type="button"
        variant="ghost"
        className="-ml-2 px-2"
        onClick={() => open(null)}
      >
        <Plus aria-hidden="true" />
        {t("places.add")}
      </Button>
      <PlaceEditor
        open={editing !== null}
        onOpenChange={(next) => setEditing(next ? last.current : null)}
        siteId={siteId}
        row={row}
        position={position}
        qrAvailable={qrAvailable}
        last={
          settings.placeRequired && on.length === 1 && on[0]!.id === row?.id
        }
      />
      <PlaceCode place={code} onClose={() => setCode(null)} />
    </section>
  );
}

/** What every place of the workplace asks for. */
function ClockRules({
  siteId,
  items,
  settings: { version, ...saved },
}: Places & { readonly siteId: string }) {
  const { t } = useSettingsWords();
  const message = useHrError();
  const save = useMutation(hrRefs.saveClockSettings);
  const { draft, dirty, write, change, submit, retry } = useVersionedDraft({
    intent: `clock-settings:${siteId}`,
    saved,
    version,
    stale: "CLOCK_SETTINGS_STALE",
  });
  // Nobody could clock in, so this is said before it is saved.
  const stranded =
    draft.placeRequired && !items.some((item) => item.status === "ACTIVE");
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!stranded)
          submit((requestId, expectedVersion) =>
            save({
              requestId,
              warehouseId: siteId,
              expectedVersion,
              ...draft,
            } as never),
          );
      }}
    >
      <RowList flush className="border-t border-border">
        <ListRow
          leading={
            <Lock aria-hidden="true" className="size-5 shrink-0 text-muted" />
          }
          title={<span className="font-normal">{t("places.only")}</span>}
          actions={
            <AnimatedToggle
              checked={draft.placeRequired}
              disabled={write.locked}
              label={t("places.only")}
              onChange={(placeRequired) => change({ ...draft, placeRequired })}
            />
          }
        />
        <ListRow
          leading={
            <Camera aria-hidden="true" className="size-5 shrink-0 text-muted" />
          }
          title={<span className="font-normal">{t("places.selfie")}</span>}
          actions={
            <Segmented
              label={t("places.selfie")}
              value={draft.selfie}
              disabled={write.locked}
              options={SELFIE.map((value) => ({
                value,
                label: t(`places.selfieRule.${value}`),
              }))}
              onValueChange={(selfie) => change({ ...draft, selfie })}
            />
          }
        />
      </RowList>
      <SaveBar
        state={write.state}
        onRetry={retry}
        problem={
          stranded
            ? message("CLOCK_NO_PLACE")
            : dirty
              ? undefined
              : t("unchanged")
        }
        locked={write.locked}
      />
    </form>
  );
}
