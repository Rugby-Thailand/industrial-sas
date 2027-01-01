"use client";

import {
  ArrowRightLeft,
  CircleAlert,
  MapPin,
  PackageX,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { Link, useRouter } from "@/i18n/navigation";
import { useConvex, useQuery } from "@/lib/convex/react";
import { ListRow, RowList } from "@/components/ui/ListRow";
import { ErrorNotice } from "@/components/ui/Notice";
import { floorRefs, loadRefs, type FloorSeen } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { guardedNavigate, navigateBack } from "@/lib/navigationGuard";
import {
  mapPalletPath,
  palletLoadPath,
  palletMachinePath,
  oldSheetsPath,
  palletStorePath,
} from "@/lib/storageMapPaths";
import type { NextChoice } from "../../../convex/model/stock/nextSigns";
import { clearCode, useStockCommand } from "@/features/storageKit";
import { CustomerSign } from "./CustomerSign";
import { handOver } from "./handOver";
import { loadMemory } from "./loadMemory";
import { NextButton, NextMark, useSignName } from "./NextSign";
import { MoreJobs } from "./SharedPallet";
import { Stop } from "./Stop";
import { useDayWords } from "./useDayWords";
import { useDeviceChoice } from "./useDeviceChoice";
import { useMoment } from "./useMoment";

type Pallet = Extract<FloorSeen, { kind: "pallet" }>;

/** More of a code than this says nothing on a phone. */
const MAX_SAID = 40;
const cut = (code: string) =>
  code.length > MAX_SAID ? `${code.slice(0, MAX_SAID)}…` : code;
/** The questions of the server that the loading page asks. */
const ASKED_THERE = [
  "SAME_COLOUR",
  "OTHER_DAY",
  "PALLET_ON_HOLD",
  "PALLET_NOT_FINISHED",
  ...["PLAN_FIRST", "ON_A_PLAN", "NOT_THIS_TRUCK", "JOB_IS_ON", "TOO_EARLY"],
];

/** What the code on the screen is, and the one thing that comes next. */
export function FloorAnswer({
  warehouseId,
  code,
  scanned,
  field,
  onPick,
}: {
  readonly warehouseId: string;
  readonly code: string;
  /** It was read or typed here, not only linked. */
  readonly scanned: boolean;
  /** To type a number where the code was not a pallet. */
  readonly field: ReactNode;
  /** One of several that end in the same number. */
  readonly onPick: (code: string) => void;
}) {
  const t = useTranslations("PalletsFloor.today");
  const mayPack = useCan("stock", "handleGoods");
  const mayTake = useCan("scanRecords", "update");
  const answer = useQuery(floorRefs.seen, { warehouseId, code });
  if (!answer)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  if (!answer.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: answer.requestId }}
      />
    );
  const seen = answer.value;
  if (seen.kind === "pallet")
    return (
      <SeenPallet warehouseId={warehouseId} pallet={seen} scanned={scanned} />
    );
  if (seen.kind === "choose")
    return (
      <div className="grid gap-2">
        <h2 className="text-center text-lg font-semibold">{t("choose")}</h2>
        <RowList flush>
          {seen.items.map((item) => (
            <ListRow
              key={item.id}
              onOpen={() => onPick(item.code)}
              className="min-h-14"
              title={<span className="tabular-nums">{item.code}</span>}
              facts={
                <span className="text-sm">
                  {[item.job?.customer.name, item.product.name]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              }
            />
          ))}
        </RowList>
      </div>
    );
  if (seen.kind === "elsewhere")
    return (
      <Said
        icon={MapPin}
        title={seen.code}
        text={t("elsewhere", { warehouse: seen.warehouse.name })}
        note={
          seen.building
            ? t("building", { building: seen.building.name })
            : undefined
        }
      >
        <Button asChild className="h-14 text-lg">
          <Link
            href={mapPalletPath(seen.id, seen.warehouse.id, seen.building?.id)}
          >
            {t("openThere")}
          </Link>
        </Button>
      </Said>
    );
  if (seen.kind === "sheet" && seen.onPaper && mayPack && mayTake)
    return (
      <Said
        icon={CircleAlert}
        text={t("sheetOnPaper", { number: seen.number })}
      >
        <Button asChild className="h-14 text-lg">
          <Link href={oldSheetsPath(seen.number)}>{t("toPallets")}</Link>
        </Button>
      </Said>
    );
  return (
    <Said
      icon={CircleAlert}
      text={
        seen.kind === "shelf"
          ? t("shelf", { place: seen.place })
          : seen.kind === "product"
            ? t("product", { name: seen.name })
            : seen.kind === "sheet"
              ? t("sheet", { number: seen.number })
              : t("unknown", { code: cut(clearCode(code)) })
      }
    >
      {field}
    </Said>
  );
}

function Said({
  icon: Icon,
  title,
  text,
  note,
  children,
}: {
  readonly icon: LucideIcon;
  readonly title?: string;
  readonly text: string;
  readonly note?: string | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <div className="grid justify-items-center gap-3 py-4 text-center">
      <Icon aria-hidden="true" className="size-14 text-muted" />
      {title ? (
        <p className="text-2xl font-bold tabular-nums">{title}</p>
      ) : null}
      <p role="status" className="text-lg wrap-anywhere">
        {text}
      </p>
      {note ? <p className="text-muted">{note}</p> : null}
      <div className="grid w-full max-w-72 gap-2 text-left">{children}</div>
    </div>
  );
}

function SeenPallet({
  warehouseId,
  pallet,
  scanned,
}: {
  readonly warehouseId: string;
  readonly pallet: Pallet;
  readonly scanned: boolean;
}) {
  const t = useTranslations("PalletsFloor.today");
  const tJobs = useTranslations("PalletsFloor.jobs");
  const format = useFormatter();
  const router = useRouter();
  const convex = useConvex();
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const moment = useMoment(today ?? "");
  const { full } = useDayWords();
  const mayLoad = useCan("stock", "handleGoods");
  const mayRelease = useCan("stock", "approveStock");
  const put = useStockCommand(loadRefs.put);
  const [choice, remember] = useDeviceChoice(loadMemory, warehouseId);
  /** Asking which truck this device fills. */
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** Where to go once the put is answered: leaving earlier would ask. */
  const [then, setThen] = useState<string>();
  const left = useRef(false);
  useEffect(() => {
    if (then === undefined || put.busy || left.current) return;
    left.current = true;
    guardedNavigate(() => router.push(then));
  }, [then, put.busy, router]);
  const { code, job, building, product } = pallet;
  const mapPath = mapPalletPath(pallet.id, undefined, building?.id);
  const go = (path: string) => guardedNavigate(() => router.push(path));

  if (pallet.next === "hold") {
    const { reason, at, by } = pallet.hold;
    const { truck } = pallet;
    return (
      <Stop
        pallet={{
          code,
          reason,
          product,
          customer: job?.customer ?? null,
          no: job?.no ?? null,
          more: job?.more,
        }}
        by={
          at === null
            ? undefined
            : by
              ? t("heldBy", { name: by, when: moment(at) })
              : moment(at)
        }
        action={truck ? t("openTruck") : t("ok")}
        onPutBack={() =>
          truck
            ? go(palletLoadPath(truck.id))
            : navigateBack(router, ROUTES.palletFloor)
        }
        also={
          mayRelease ? (
            <Link href={mapPath} className="mt-2 text-sm underline">
              {t("map")}
            </Link>
          ) : null
        }
      />
    );
  }

  /**
   * The put is sent here, once. What the server asks first, or stops, is asked
   * on the loading page.
   */
  async function putOnTruck() {
    if (!building || today === undefined) return;
    setProblem(undefined);
    let truckId: string | undefined;
    // The truck this device fills, if it is still being filled, and here.
    if (choice.truckId !== null) {
      setAsking(true);
      const open = await convex
        .query(loadRefs.open, { warehouseId, today })
        .catch(() => null);
      setAsking(false);
      if (!open?.ok) return setProblem(t("notAsked"));
      truckId = open.value.filling.find(
        (one) => one.id === choice.truckId && one.building.id === building.id,
      )?.id;
    }
    const buildingId = building.id;
    const hand = () =>
      handOver(warehouseId, {
        palletId: pallet.id,
        scanned: scanned ? pallet.code : undefined,
      });
    put.run(
      {
        warehouseId,
        buildingId,
        ...(truckId === undefined ? {} : { shipmentId: truckId }),
        palletIds: [pallet.id],
        ...(scanned ? { scanned: true } : {}),
      },
      ({ documentId, left = 0 }) => {
        remember({ buildingId, truckId: documentId });
        // It did not fit: the loading page says why.
        if (left) hand();
        setThen(palletLoadPath(documentId));
      },
      ({ code: refusal }) => {
        if (!ASKED_THERE.includes(refusal)) return;
        remember({ buildingId, truckId: truckId ?? null });
        hand();
        setThen(ROUTES.palletLoading);
      },
    );
  }

  const putButton = mayLoad ? (
    <>
      <Button
        className="h-14 text-lg"
        pending={asking || put.busy}
        onClick={() => void putOnTruck()}
      >
        <Truck aria-hidden="true" className="size-5" />
        {t("putOn")}
      </Button>
      {(problem ?? put.failure) ? (
        <ErrorNotice message={problem ?? put.failure!.message} />
      ) : null}
    </>
  ) : null;
  const onMap = (label: string, main = false) => (
    <Button
      asChild
      variant={main ? "default" : "ghost"}
      className={main ? "h-14 text-lg" : undefined}
    >
      <Link href={mapPath}>
        {main ? null : <MapPin aria-hidden="true" />}
        {label}
      </Link>
    </Button>
  );

  let says: ReactNode = null;
  let next: ReactNode = onMap(t("map"));
  if (pallet.next === "stored") {
    says = (
      <p className="text-4xl font-bold wrap-anywhere tabular-nums">
        {pallet.place}
      </p>
    );
    next = (
      <>
        {putButton}
        {onMap(t("map"))}
      </>
    );
  } else if (pallet.next === "store") {
    says = (
      <Status>
        {pallet.place ? t("keptAt", { place: pallet.place }) : t("waiting")}
      </Status>
    );
    next = pallet.storing ? (
      <Button asChild className="h-14 text-lg">
        <Link href={palletStorePath({ palletId: pallet.id })}>
          {t("storeIt")}
        </Link>
      </Button>
    ) : (
      // Nothing is stored here, so it goes on the truck as it waits.
      <>
        {putButton}
        {onMap(t("map"))}
      </>
    );
  } else if (pallet.next === "machine") {
    says = (
      <Status>
        {pallet.stored
          ? pallet.place
          : pallet.place
            ? t("keptAt", { place: pallet.place })
            : t("waiting")}
      </Status>
    );
    next = (
      <>
        <Button asChild className="h-14 text-lg">
          <Link href={palletMachinePath(pallet.id)}>{t("atMachine")}</Link>
        </Button>
        {pallet.storing && !pallet.stored ? (
          <Button asChild variant="ghost">
            <Link href={palletStorePath({ palletId: pallet.id })}>
              {t("storeIt")}
            </Link>
          </Button>
        ) : null}
        {onMap(t("map"))}
      </>
    );
  } else if (pallet.next === "truck") {
    says = <Status>{t("onTruck", { truck: pallet.truck.number })}</Status>;
    next = (
      <Button asChild className="h-14 text-lg">
        <Link href={palletLoadPath(pallet.truck.id)}>{t("openTruck")}</Link>
      </Button>
    );
  } else if (pallet.next === "planned")
    says = <Status>{t("onPlan", { truck: pallet.truck.number })}</Status>;
  else if (pallet.next === "left") {
    const { at, truck, to, name, arrived } = pallet.left;
    const who = to?.name ?? name ?? job?.customer.name;
    says = (
      <div className="grid justify-items-center gap-1">
        <Status>{t("left")}</Status>
        {at === null ? null : <p>{t("leftAt", { when: moment(at) })}</p>}
        {truck ? <p>{t("truck", { truck })}</p> : null}
        {who ? <p>{t("for", { name: who })}</p> : null}
        {arrived ? (
          <p className="font-medium">
            {t("arrived", {
              pieces: format.number(arrived.pieces),
              when: moment(arrived.at),
            })}
            {arrived.missing ? (
              <span className="text-danger">
                {" "}
                · {t("notArrived", { pieces: format.number(arrived.missing) })}
              </span>
            ) : null}
          </p>
        ) : null}
      </div>
    );
  } else if (pallet.next === "travelling")
    says = (
      <Status icon={ArrowRightLeft}>
        {pallet.to ? t("travelTo", { building: pallet.to }) : t("travelling")}
      </Status>
    );
  else says = <Status icon={PackageX}>{t(pallet.next)}</Status>;

  return (
    <div className="grid gap-4 py-2 text-center">
      <div className="grid justify-items-center gap-1">
        <p className="text-2xl font-bold tabular-nums">{code}</p>
        {job ? (
          <p className="inline-flex items-center gap-2 text-lg font-semibold">
            <CustomerSign customer={job.customer} size={24} />
            {job.customer.name}
          </p>
        ) : null}
        <p className="wrap-anywhere text-muted">{product.name}</p>
      </div>
      {pallet.sign ? (
        <SeenSign
          sign={pallet.sign}
          onChange={
            mayLoad && ["store", "stored"].includes(pallet.next)
              ? () => go(palletMachinePath(pallet.id))
              : undefined
          }
        />
      ) : null}
      {says}
      <div className="grid justify-items-center gap-0.5 text-sm text-muted">
        {building ? <p>{t("building", { building: building.name })}</p> : null}
        {pallet.pieces > 0 ? (
          <p>
            {format.number(pallet.pieces)} {product.unit || t("unit")}
          </p>
        ) : null}
        {job ? (
          <>
            <p>
              {t("job", { job: job.number, no: job.no })}
              <MoreJobs count={job.more} />
            </p>
            <p>
              {job.deliveryOn === null
                ? [
                    tJobs("keptFor", { name: job.customer.name }),
                    tJobs("noDay"),
                  ].join(" · ")
                : t("leaves", { day: full(job.deliveryOn) })}
            </p>
          </>
        ) : null}
      </div>
      <div className="mx-auto grid w-full max-w-72 gap-2">{next}</div>
    </div>
  );
}

/** Its sign, and while it is in the warehouse the way to change it. */
function SeenSign({
  sign,
  onChange,
}: {
  readonly sign: NextChoice;
  readonly onChange: (() => void) | undefined;
}) {
  const name = useSignName();
  return (
    <div className="grid justify-items-center">
      {onChange ? (
        <NextButton next={sign} onOpen={onChange} />
      ) : (
        <p className="inline-flex items-center gap-2 font-semibold">
          <NextMark next={sign} size={32} />
          {name(sign)}
        </p>
      )}
    </div>
  );
}

function Status({
  icon: Icon,
  children,
}: {
  readonly icon?: LucideIcon;
  readonly children: ReactNode;
}) {
  return (
    <p className="inline-flex items-center justify-center gap-2 text-xl font-semibold">
      {Icon ? <Icon aria-hidden="true" className="size-6" /> : null}
      {children}
    </p>
  );
}
