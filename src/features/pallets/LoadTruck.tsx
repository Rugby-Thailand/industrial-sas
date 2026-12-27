"use client";

import { Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice } from "@/components/ui/Notice";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { CodeCameraDialog } from "@/features/finishedGoods";
import { ScanField, useScannerKeys } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useQuery } from "@/lib/convex/react";
import {
  loadRefs,
  type LoadPage,
  type LoadPallet,
} from "@/lib/convex/stockApi";
import { LeftScreen } from "./LeftScreen";
import { countsOf, LoadRow } from "./LoadRows";
import { LoadQuestion } from "./LoadQuestion";
import { PackHeader } from "./PackHeader";
import { Stop } from "./Stop";
import { TakePart } from "./TakePart";
import { useInAddress } from "./useInAddress";
import { useLoading } from "./useLoading";

interface LoadTruckProps {
  readonly warehouseId: string;
  readonly buildingId: string;
  /** Null: the first pallet that is put on opens a truck. */
  readonly truckId: string | null;
  readonly today: string;
  readonly onOpened: (truckId: string) => void;
  /** Whether this truck is still being filled, so the device keeps it. */
  readonly onStatus: (filling: boolean) => void;
  /** To the other trucks, where the next one starts too. */
  readonly onOther: () => void;
  readonly above?: ReactNode;
  readonly below?: ReactNode;
}

/** One truck, filled in any order, until somebody taps that it leaves. */
export function LoadTruck(props: LoadTruckProps) {
  const { warehouseId, buildingId, truckId, today, onOther, onStatus } = props;
  const t = useTranslations("PalletsFloor.load");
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
  if (live && live !== last) setLast(live);
  const waits = live === undefined && opened?.truckId === truckId;
  const page = live ?? (waits ? last : undefined);

  const status = live?.load?.status;
  useEffect(() => {
    if (live && truckId !== null) onStatus(status === "LOADING");
  }, [live, status, truckId, onStatus]);
  if (answer && !answer.ok)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: answer.requestId }}
        />
      </>
    );
  if (!page)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  if (truckId !== null && page.load?.status === "SENT")
    return (
      <LeftScreen
        warehouseId={warehouseId}
        truckId={truckId}
        today={today}
        onNext={onOther}
      />
    );
  return (
    <Filling
      {...props}
      page={page}
      opened={waits ? opened?.palletIds : undefined}
      onOpened={(id, palletIds) => {
        setOpened({ truckId: id, palletIds: new Set(palletIds) });
        props.onOpened(id);
      }}
    />
  );
}

function Filling({
  warehouseId,
  truckId,
  page,
  opened,
  onOpened,
  onStatus,
  onOther,
  above,
  below,
}: Omit<LoadTruckProps, "onOpened"> & {
  readonly page: LoadPage;
  /** Put on, but not in `page` yet. */
  readonly opened: ReadonlySet<string> | undefined;
  readonly onOpened: (truckId: string, palletIds: readonly string[]) => void;
}) {
  const t = useTranslations("PalletsFloor.load");
  const mayLoad = useCan("stock", "handleGoods");
  const [camera, setCamera] = useState(false);
  const loading = useLoading({
    warehouseId,
    buildingId: page.building.id,
    truckId,
    onOpened,
    onLeft: () => onStatus(false),
  });
  const { stage, said, wanted, tap, scan, answer } = loading;
  const [stopped] = page.stopped;
  /** The stopped pallet that somebody tried to take off here. */
  const [tried, setTried] = useState<string>();
  useScannerKeys((code) => {
    // Nothing goes on before the stopped pallet is off.
    if (mayLoad && !stopped) scan(code);
  });

  // Scanned on the start screen of the floor: it goes on as if scanned here.
  const [handed, setHanded] = useInAddress("scan");
  const taken = useRef<string>(undefined);
  useEffect(() => {
    if (handed === null || taken.current === handed || !mayLoad || stopped)
      return;
    taken.current = handed;
    setHanded(null);
    scan(handed);
  });

  // Shown at once; the server's answer puts it right.
  const rows = page.rows.map((row) => ({
    ...row,
    pallets: row.pallets.map((pallet) => {
      const on = wanted.get(pallet.id) ?? (opened?.has(pallet.id) || undefined);
      return on === undefined ||
        (pallet.state !== "on" && pallet.state !== "free")
        ? pallet
        : { ...pallet, state: on ? ("on" as const) : ("free" as const) };
    }),
  }));
  const pallets = new Map<string, LoadPallet>(
    rows.flatMap((row) =>
      row.pallets.map((pallet) => [pallet.id, pallet] as const),
    ),
  );
  const onIt = [...pallets.values()].filter(({ state }) => state === "on");
  // "off": nothing here scans, and nothing asks for it.
  const scans = page.scan !== "off";
  const mustScan = page.scan === "must";
  const toScan = mustScan ? onIt.filter(({ scanned }) => !scanned).length : 0;
  const filling = page.load?.status === "LOADING" || onIt.length > 0;

  const leave = (at: number) => {
    const half = rows.filter((row) => {
      const { on, free } = countsOf(row);
      return row.customer !== null && on > 0 && free.length > 0;
    });
    tap(
      "leave",
      at,
      half.length
        ? {
            do: "show",
            stage: { ask: "half", rows: half.map(({ key }) => key), also: [] },
          }
        : { do: "leave" },
    );
  };

  const part = stage?.ask === "part" ? pallets.get(stage.palletId) : undefined;
  if (part)
    return (
      <>
        <PackHeader title={t("partTitle")} meta={part.code} />
        <TakePart
          pallet={part}
          ready={loading.ready}
          onLoad={(pieces) =>
            answer({ do: "put", palletIds: [part.id], pieces })
          }
        />
      </>
    );
  const held = stage?.ask === "stop" ? stage : undefined;
  if (held ?? stopped)
    return (
      <>
        <PackHeader title={t("title")} />
        {held ? (
          <Stop
            pallet={held.pallet}
            reason={held.reason}
            ready={loading.ready}
            onPutBack={() => answer()}
          />
        ) : (
          <Stop
            key={stopped!.id}
            pallet={stopped!.code}
            reason={stopped!.reason}
            busy={wanted.has(stopped!.id)}
            problem={tried === stopped!.id && said?.bad ? said.text : undefined}
            onPutBack={(at) => {
              setTried(stopped!.id);
              tap(stopped!.id, at, { do: "off", palletIds: [stopped!.id] });
            }}
          />
        )}
      </>
    );
  return (
    <>
      <PackHeader title={t("title")} meta={t(mustScan ? "scan" : "tap")}>
        {filling ? (
          <IconButton label={t("otherTrucks")} onClick={onOther}>
            <Truck aria-hidden="true" />
          </IconButton>
        ) : null}
        {mayLoad && scans ? (
          <>
            <IconButton label={t("camera")} onClick={() => setCamera(true)}>
              <ScanIcon aria-hidden="true" />
            </IconButton>
            <CodeCameraDialog
              label={t("camera")}
              hint={t("cameraHint")}
              keepOpen
              said={said?.text}
              completionRef={loading.camera}
              open={camera}
              onOpenChange={setCamera}
              onCode={scan}
            />
          </>
        ) : null}
      </PackHeader>
      {filling ? null : above}
      {rows.length ? (
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <LoadRow
              key={row.key}
              row={row}
              mayLoad={mayLoad && stage === null}
              scans={mustScan}
              onRow={(at) => {
                const { on, free } = countsOf(row);
                const all = row.pallets.map(({ id }) => id);
                if (free.length || !on)
                  tap(row.key, at, {
                    do: "put",
                    palletIds: free.length ? free : all,
                  });
                else
                  tap(row.key, at, {
                    do: "off",
                    palletIds: row.pallets.flatMap(({ id, state }) =>
                      state === "on" ? [id] : [],
                    ),
                  });
              }}
              onPallet={({ id, state }, at) =>
                tap(
                  id,
                  at,
                  state === "on"
                    ? { do: "show", stage: { ask: "pallet", palletId: id } }
                    : { do: "put", palletIds: [id] },
                )
              }
            />
          ))}
        </ul>
      ) : (
        <EmptyState title={t("nothing")} />
      )}
      {page.more ? <p className="text-sm text-muted">{t("more")}</p> : null}
      {mayLoad && scans ? (
        <div className="max-w-72">
          <ScanField
            label={t("number")}
            hint={t("cameraHint")}
            disabled={stage !== null}
            onCode={scan}
          />
        </div>
      ) : null}
      {filling ? null : below}
      <StickyActionBar placement="responsive">
        {stage && stage.ask !== "part" && stage.ask !== "stop" ? (
          <LoadQuestion
            stage={stage}
            rows={rows}
            pallets={pallets}
            loading={loading}
          />
        ) : (
          <div className="grid gap-2">
            {said?.bad ? <ErrorNotice message={said.text} /> : null}
            <p role="status" className="text-sm text-success empty:hidden">
              {said && !said.bad ? said.text : null}
            </p>
            {mayLoad ? (
              <Button
                className="h-14 text-lg"
                pending={loading.leaving}
                disabled={onIt.length === 0 || toScan > 0}
                onClick={(event) => leave(event.timeStamp)}
              >
                {toScan || !onIt.length ? null : (
                  <Truck aria-hidden="true" className="size-5" />
                )}
                {onIt.length === 0
                  ? t(mustScan ? "noScan" : "none")
                  : toScan
                    ? t("toScan", { count: toScan })
                    : t("leaves", { count: onIt.length })}
              </Button>
            ) : (
              <p className="text-center text-sm text-muted">
                {t("mayNotLoad")}
              </p>
            )}
          </div>
        )}
      </StickyActionBar>
    </>
  );
}
