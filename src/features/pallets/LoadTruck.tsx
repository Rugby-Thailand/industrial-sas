"use client";

import { Forklift, Pencil, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { CodeCameraDialog } from "@/features/finishedGoods";
import { ScanField, useScannerKeys } from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useWake } from "@/hooks/useWake";
import { Link } from "@/i18n/navigation";
import type { DriverCodes } from "@/lib/convex/driverApi";
import { useQuery } from "@/lib/convex/react";
import {
  loadRefs,
  type LoadCustomer,
  type LoadPage,
  type LoadPallet,
} from "@/lib/convex/stockApi";
import {
  palletFetchPath,
  palletMachinePath,
  palletPlanPath,
} from "@/lib/storageMapPaths";
import { DriverCodeButton } from "./door/DriverCodeButton";
import { DriverNotes } from "./door/DriverNotes";
import { useDriverCodes } from "./door/useDriverCodes";
import { KeptLines } from "./kept/KeptLines";
import { learn } from "./kept/memory";
import { nameOfLabel } from "./kept/useKeptTexts";
import { useOutbox } from "./kept/useOutbox";
import { LeftScreen } from "./LeftScreen";
import { comingOf, countsOf, LoadRow } from "./LoadRows";
import { takeHanded } from "./handOver";
import { LoadQuestion } from "./LoadQuestion";
import { OldSteps } from "./OldSteps";
import { PackHeader } from "./PackHeader";
import { drawPlan, PlanOnTruck, usePlanHead } from "./PlanOnTruck";
import { PlanStop } from "./PlanStop";
import { Stop } from "./Stop";
import { TakePart } from "./TakePart";
import { TruckPicture, type TruckDrawing } from "./TruckPicture";
import { placesOf, type Places } from "./truckPlaces";
import { useLoading, type Stage } from "./useLoading";

interface LoadTruckProps {
  readonly warehouseId: string;
  readonly buildingId: string;
  /** Null: the first pallet that is put on opens a truck. */
  readonly truckId: string | null;
  readonly today: string;
  readonly onOpened: (truckId: string) => void;
  /** Whether this truck is still being filled, so the device keeps it. */
  readonly onStatus: (filling: boolean) => void;
  /** To the other trucks. Back returns to this one. */
  readonly onOther: () => void;
  /** A new truck in place of this one. */
  readonly onNext: () => void;
  /** Another truck that has just left. Back returns to this one. */
  readonly onShow: (truckId: string) => void;
  /** The building, while it can still be chosen. */
  readonly where?: ReactNode;
  readonly above?: ReactNode;
  readonly below?: ReactNode;
}

/** One truck, filled in any order, until somebody taps that it leaves. */
export function LoadTruck(props: LoadTruckProps) {
  const { warehouseId, buildingId, truckId, today, onNext, onStatus } = props;
  const t = useTranslations("PalletsFloor.load");
  const tPlan = useTranslations("PalletsFloor.plan");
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

  /** Its pallets go on a new one, and what is scanned next goes there too. */
  const toNewTruck = (from: string | undefined) => {
    if (from === truckId) onNext();
  };
  const status = live?.load?.status;
  const outbox = useOutbox(warehouseId);
  const codes = useDriverCodes(
    warehouseId,
    page?.building.id,
    page?.plan ? page.load?.id : undefined,
  );
  const notes = (
    <DriverNotes
      warehouseId={warehouseId}
      codes={codes}
      onLeft={props.onShow}
    />
  );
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
      <>
        <OldSteps of="load" />
        <LeftScreen
          leaving={departure === truckId ? seen : undefined}
          warehouseId={warehouseId}
          truckId={truckId}
          today={today}
          onNext={onNext}
        />
        <KeptLines outbox={outbox} loading onNewTruck={toNewTruck} />
      </>
    );
  if (page.gone)
    return (
      <>
        <OldSteps of="load" />
        <PackHeader title={t("title")} />
        {notes}
        <Notice title={t("gone")} />
        <KeptLines outbox={outbox} loading onNewTruck={toNewTruck} />
        {props.above}
        {props.below}
        <StickyActionBar placement="responsive">
          <Button className="h-14 w-full text-lg" onClick={onNext}>
            {t("newTruck")}
          </Button>
        </StickyActionBar>
      </>
    );
  if (truckId === null && page.planning === "must")
    return (
      <>
        <OldSteps of="load" />
        <PackHeader title={tPlan("choose")} />
        {notes}
        <KeptLines outbox={outbox} loading />
        {props.above}
        {props.below}
      </>
    );
  return (
    <Filling
      {...props}
      page={page}
      codes={codes}
      onNewTruck={toNewTruck}
      onClosed={setSeen}
      opened={waits ? opened?.palletIds : undefined}
      onOpened={(id, palletIds) => {
        setOpened({ truckId: id, palletIds: new Set(palletIds) });
        props.onOpened(id);
      }}
    />
  );
}

/** Trucks of so many pallets. It is only drawn anew when it is full. */
const SIZES = [8, 14] as const;

/** A truck without a plan: every pallet stands where it was put. */
function drawLoose(
  places: Places,
  rows: readonly LoadCustomer[],
): TruckDrawing {
  const colours = new Map<string, number | null>(
    rows.flatMap(({ customer, pallets }) =>
      pallets.map(({ id }) => [id, customer?.colour ?? null] as const),
    ),
  );
  return {
    pallets: SIZES.find((size) => size >= places.length) ?? places.length,
    numbered: false,
    // The last stop stands at the cab.
    stops: places
      .map((id) => ({
        customer: { colour: colours.get(id ?? "") ?? null },
        pallets: 1,
        ...(id === null ? { on: 0 } : { on: 1, ids: [id] }),
      }))
      .reverse(),
  };
}

/**
 * Whether nobody has to answer this any more: another phone took away what it
 * is about.
 */
function isOver(stage: Stage, rows: LoadPage["rows"]) {
  if (
    stage.ask === "stop" ||
    stage.ask === "plan" ||
    stage.ask === "kept" ||
    stage.ask === "anyway"
  )
    return false;
  if (stage.ask === "half") {
    const row = rows.find(({ key }) => key === stage.rows[0]);
    if (!row) return true;
    const { on, free } = countsOf(row);
    return row.stop === undefined
      ? on === 0 || free.length === 0
      : free.length + comingOf(row) === 0;
  }
  return !rows.some(({ pallets }) =>
    pallets.some(({ id, state }) => id === stage.palletId && state === "on"),
  );
}

/** The scan on this phone that a question is about. */
function keptOf(stage: Stage) {
  if (stage.ask === "kept") return stage.id;
  if (stage.ask === "anyway" || stage.ask === "plan") return stage.put.kept;
  return stage.ask === "stop" ? stage.kept : undefined;
}

/** Whose pallet it is and what is on it. A refusal only names it. */
function listed(rows: LoadPage["rows"], code: string) {
  for (const { customer, pallets } of rows)
    for (const { code: one, no, product, shares } of pallets)
      if (one === code)
        return { customer, no, product, more: shares.length - 1 };
  return {};
}

function Filling({
  warehouseId,
  truckId,
  today,
  page,
  codes,
  opened,
  onOpened,
  onStatus,
  onOther,
  onShow,
  onNewTruck,
  onClosed,
  where,
  above,
  below,
}: Omit<LoadTruckProps, "onOpened"> & {
  readonly onNewTruck: (from: string | undefined) => void;
  /** This page is over, such as when the truck left: how it looked. */
  readonly onClosed: (truck: TruckDrawing) => void;
  readonly page: LoadPage;
  readonly codes: DriverCodes | undefined;
  /** Put on, but not in `page` yet. */
  readonly opened: ReadonlySet<string> | undefined;
  readonly onOpened: (truckId: string, palletIds: readonly string[]) => void;
}) {
  const t = useTranslations("PalletsFloor.load");
  const tPlan = useTranslations("PalletsFloor.plan");
  const keptText = useTranslations("PalletsFloor.kept");
  const mayLoad = useCan("stock", "handleGoods");
  const mayPlan = useCan("stock", "planWork");
  const id = useId();
  const { plan } = page;
  /** A code opens a planned truck, or the next one before anything is on it. */
  const planned = plan ? (page.load?.id ?? null) : null;
  const opensByCode = plan ? planned !== null : page.load === null;
  const planHead = usePlanHead(plan, today);
  const title = planHead?.title ?? t("title");
  const [scanning, setScanning] = useState(false);
  const [stopped] = page.stopped;
  const loading = useLoading({
    warehouseId,
    buildingId: page.building.id,
    truckId,
    pallets: page.rows.flatMap((row) => row.pallets),
    stopped: stopped !== undefined,
    onOpened,
    onLeft: () => onStatus(false),
  });
  const { stage, said, wanted, tap, scan, answer, kept } = loading;
  // A kept scan is shown by its number, also when nobody can be asked for it.
  useEffect(() => {
    learn(page.rows.flatMap((row) => row.pallets));
  }, [page.rows]);
  // "off": nothing here scans, and nothing asks for it. A customer can want
  // every pallet scanned although the others do not.
  const scans = page.scan !== "off" || page.rows.some((row) => row.scans);
  /** The stopped pallet that somebody tried to take off here. */
  const [tried, setTried] = useState<string>();
  // What "Put it on the truck" on the floor's start page could not finish: it
  // is put here, so that the question or the stop is asked here.
  useEffect(() => {
    if (!mayLoad) return;
    const handed = takeHanded(warehouseId);
    if (!handed || stopped) return;
    const { palletId, scanned } = handed;
    tap(palletId, performance.now(), {
      do: "put",
      palletIds: [palletId],
      ...(scanned === undefined ? {} : { scanned }),
    });
  });
  useScannerKeys((code) => {
    // Nothing goes on before the stopped pallet is off.
    if (mayLoad && scans && !stopped) scan(code);
  });

  const [stood, setStood] = useState<Places>([]);
  // Shown at once; the server's answer puts it right.
  const rows = page.rows.map((row) => ({
    ...row,
    pallets: row.pallets.map((pallet) => {
      const isOpened = opened?.has(pallet.id) || undefined;
      const on = wanted.get(pallet.id) ?? isOpened;
      // The truck it opened is another one until the page is of that truck.
      const stays =
        on &&
        pallet.state === "other" &&
        (isOpened || stood.includes(pallet.id));
      return on === undefined ||
        (pallet.state !== "on" && pallet.state !== "free" && !stays)
        ? pallet
        : {
            ...pallet,
            state: on ? ("on" as const) : ("free" as const),
            scanned: pallet.scanned || (on && kept.scanned.has(pallet.id)),
          };
    }),
  }));
  const pallets = new Map<string, LoadPallet>(
    rows.flatMap((row) =>
      row.pallets.map((pallet) => [pallet.id, pallet] as const),
    ),
  );
  const keptId = stage ? keptOf(stage) : undefined;
  const over =
    stage !== null &&
    // The stop is on the screen, so nobody could answer what is behind it.
    ((!!stopped && stage.ask !== "stop" && stage.ask !== "plan") ||
      (keptId === undefined
        ? // Before its truck is read, its pallets seem to be on another one.
          !opened &&
          !kept.opening &&
          !("palletId" in stage && wanted.get(stage.palletId)) &&
          isOver(stage, rows)
        : !kept.byId(keptId)?.stopped));
  const { close } = loading;
  useEffect(() => {
    if (over) close();
  });
  const onIt = [...pallets.values()].filter(({ state }) => state === "on");
  // Switched off while the camera is open: it closes, and stays closed.
  if (scanning && !scans) setScanning(false);
  const mustScan = page.scan === "must";
  const toScan = rows
    .filter((row) => row.scans)
    .flatMap((row) => row.pallets)
    .filter(({ state, scanned }) => state === "on" && !scanned).length;
  const going = onIt.length + kept.unseen;
  const filling = page.load?.status === "LOADING" || going > 0 || plan !== null;
  const places = placesOf(stood, [
    ...onIt.map((pallet) => pallet.id),
    // Those of which this phone only knows the number.
    ...Array.from({ length: kept.unseen }, (_, i) => `unseen ${i}`),
  ]);
  if (places !== stood) setStood(places);
  const truck = plan ? drawPlan(plan, rows, places) : drawLoose(places, rows);
  const drawn = useRef(truck);
  useLayoutEffect(() => {
    drawn.current = truck;
  });
  useLayoutEffect(() => () => onClosed(drawn.current), [onClosed]);
  const mayLeave = going > 0 && !toScan && !kept.waits && !kept.noSignal;
  const leaves = useWake(
    mayLeave &&
      (!plan ||
        rows.every((row) => !countsOf(row).free.length && !comingOf(row))),
  );

  const leave = (at: number) => {
    const half = rows.filter((row) => {
      const { on, free } = countsOf(row);
      // With a plan also what nobody touched, and what is not here yet.
      if (plan) return free.length + comingOf(row) > 0;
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

  // In front of every view, so that it is closed in its own way before a stop.
  const camera = mayLoad ? (
    <CodeCameraDialog
      label={t("camera")}
      hint={t("cameraHint")}
      nameOf={nameOfLabel}
      keepOpen
      said={said?.text}
      completionRef={loading.camera}
      open={scanning && !stopped}
      onOpenChange={setScanning}
      onCode={scan}
    />
  ) : null;
  const held = stage?.ask === "stop" ? stage : undefined;
  /** The loader saw that it is in fact finished, and says so on its page. */
  const finished = (palletId: string) =>
    mayLoad ? (
      <Link
        href={palletMachinePath(palletId)}
        className="mt-2 inline-flex min-h-11 items-center text-sm underline"
      >
        {t("unfinished.finished")}
      </Link>
    ) : null;
  if (stage?.ask === "plan")
    return (
      <>
        {camera}
        <PackHeader title={title} />
        <PlanStop
          code={stage.code}
          values={stage.values}
          plan={plan}
          ready={loading.ready}
          onPutBack={() =>
            answer(
              ...(stage.put.kept
                ? [{ do: "drop", id: stage.put.kept } as const]
                : []),
            )
          }
          onAnyway={() =>
            answer({
              ...stage.put,
              anyway: [...(stage.put.anyway ?? []), "TOO_EARLY"],
            })
          }
        />
      </>
    );
  if (held || stopped)
    return (
      <>
        {camera}
        <PackHeader title={title} />
        {held ? (
          <Stop
            pallet={{
              ...listed(rows, held.pallet),
              ...{ code: held.pallet, reason: held.reason },
              next: held.unfinished?.next,
            }}
            also={
              held.unfinished ? finished(held.unfinished.palletId) : undefined
            }
            ready={loading.ready}
            onPutBack={() =>
              answer(
                ...(held.kept ? [{ do: "drop", id: held.kept } as const] : []),
              )
            }
          />
        ) : null}
        {stopped && !held ? (
          <Stop
            key={stopped.id}
            pallet={stopped}
            title={stopped.off ? tPlan("offTitle") : undefined}
            also={stopped.next ? finished(stopped.id) : undefined}
            busy={wanted.has(stopped.id)}
            problem={tried === stopped.id && said?.bad ? said.text : undefined}
            onPutBack={
              mayLoad
                ? (at) => {
                    setScanning(false);
                    setTried(stopped.id);
                    tap(stopped.id, at, { do: "off", palletIds: [stopped.id] });
                  }
                : undefined
            }
          />
        ) : null}
      </>
    );
  const part = stage?.ask === "part" ? pallets.get(stage.palletId) : undefined;
  if (part && !over)
    return (
      <>
        {camera}
        <PackHeader title={t("partTitle")} meta={part.code} />
        <TakePart
          pallet={part}
          ready={loading.ready}
          onLoad={(pieces, jobId) =>
            answer({ do: "put", palletIds: [part.id], pieces, jobId })
          }
        />
      </>
    );
  const list = (some: readonly LoadCustomer[]) => (
    <ul className="divide-y divide-border">
      {some.map((row) => (
        <LoadRow
          key={row.key}
          row={row}
          mayLoad={mayLoad && stage === null}
          scans={row.scans}
          onRow={(at) => {
            const { free } = countsOf(row);
            tap(
              row.key,
              at,
              free.length
                ? { do: "put", palletIds: free }
                : {
                    do: "off",
                    palletIds: row.pallets.flatMap(({ id, state }) =>
                      state === "on" ? [id] : [],
                    ),
                  },
            );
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
  );
  // A planned truck shows its stops in the order in which they go in.
  const isLater = ({ day }: LoadCustomer) =>
    !plan && day !== null && day > today;
  const later = rows.filter(isLater);
  const due = rows.filter((row) => !isLater(row));
  return (
    <>
      {camera}
      <PackHeader
        title={title}
        meta={planHead?.meta ?? t(mustScan ? "scan" : "tap")}
      >
        {plan && mayPlan && page.load ? (
          <IconButton asChild label={tPlan("change")}>
            <Link href={palletPlanPath(page.load.id)}>
              <Pencil aria-hidden="true" />
            </Link>
          </IconButton>
        ) : null}
        {filling ? (
          <IconButton label={t("otherTrucks")} onClick={onOther}>
            <Truck aria-hidden="true" />
          </IconButton>
        ) : null}
        {mayLoad && codes?.on && opensByCode ? (
          <DriverCodeButton
            warehouseId={warehouseId}
            buildingId={page.building.id}
            truckId={planned}
            no={plan?.no ?? null}
            codes={codes.codes}
          />
        ) : null}
        {mayLoad && page.fetch ? (
          <IconButton asChild label={t("fetch")}>
            <Link
              href={palletFetchPath({
                truckId: page.load?.id,
                buildingId: page.building.id,
              })}
            >
              <Forklift aria-hidden="true" />
            </Link>
          </IconButton>
        ) : null}
        {mayLoad && scans ? (
          <IconButton label={t("camera")} onClick={() => setScanning(true)}>
            <ScanIcon aria-hidden="true" />
          </IconButton>
        ) : null}
      </PackHeader>
      <DriverNotes
        warehouseId={warehouseId}
        codes={codes}
        onLeft={onShow}
        {...(kept.waits
          ? { stays: { truckId: planned, why: keptText("leave") } }
          : {})}
      />
      {filling ? null : where}
      {filling ? null : above}
      {plan ? (
        <PlanOnTruck plan={plan} rows={rows} truck={truck} />
      ) : (
        <TruckPicture
          {...truck}
          loading
          label={t("leaves", { count: going })}
        />
      )}
      {due.length ? list(due) : null}
      {later.length ? (
        <section aria-labelledby={`${id}-later`}>
          <h2 id={`${id}-later`} className="text-sm font-medium text-muted">
            {t("later")}
          </h2>
          {list(later)}
        </section>
      ) : null}
      {rows.length || page.more ? null : <EmptyState title={t("nothing")} />}
      {page.more ? <p className="text-sm text-muted">{t("more")}</p> : null}
      {mayLoad && scans ? (
        <div className="max-w-72 pb-3">
          <ScanField
            label={t("number")}
            disabled={stage !== null}
            onCode={scan}
          />
        </div>
      ) : null}
      {filling ? null : below}
      <KeptLines
        outbox={kept.outbox}
        loading
        onAnswer={loading.askKept}
        onNewTruck={onNewTruck}
        told={keptId}
      />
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
            {mayLoad && filling && (kept.waits || kept.noSignal) ? (
              <p id={`${id}-waits`} className="text-sm text-muted">
                {keptText(kept.waits ? "leave" : "leaveSignal")}
              </p>
            ) : null}
            {mayLoad ? (
              <Button
                ref={leaves}
                className="h-14 text-lg"
                pending={loading.leaving}
                disabled={!mayLeave}
                onClick={(event) => leave(event.timeStamp)}
              >
                {toScan || !going ? null : (
                  <Truck aria-hidden="true" className="size-5" />
                )}
                {going === 0
                  ? t(mustScan ? "noScan" : "none")
                  : toScan
                    ? t("toScan", { count: toScan })
                    : t("leaves", { count: going })}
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
