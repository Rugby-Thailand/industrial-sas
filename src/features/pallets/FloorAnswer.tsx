"use client";

import {
  CircleAlert,
  MapPin,
  PackageX,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { Link, useRouter } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import { floorRefs, type FloorSeen } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { guardedNavigate, navigateBack } from "@/lib/navigationGuard";
import {
  mapPalletPath,
  palletLoadPath,
  palletLoadScanPath,
} from "@/lib/storageMapPaths";
import { clearCode } from "@/features/storageKit";
import { CustomerSign } from "./CustomerSign";
import { loadMemory } from "./loadMemory";
import { Stop } from "./Stop";
import { useTrucks } from "./TruckRows";
import { useDayWords } from "./useDayWords";
import { useDeviceChoice } from "./useDeviceChoice";
import { useMoment } from "./useMoment";

type Pallet = Extract<FloorSeen, { kind: "pallet" }>;

/** What the code on the screen is, and the one thing that comes next. */
export function FloorAnswer({
  warehouseId,
  code,
  field,
}: {
  readonly warehouseId: string;
  readonly code: string;
  /** To type a number where the code was not a pallet. */
  readonly field: ReactNode;
}) {
  const t = useTranslations("PalletsFloor.today");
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
    return <SeenPallet warehouseId={warehouseId} pallet={seen} />;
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
          <Link href={mapPalletPath(seen.id, seen.warehouse.id)}>
            {t("openThere")}
          </Link>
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
              : t("unknown", { code: clearCode(code) })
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
}: {
  readonly warehouseId: string;
  readonly pallet: Pallet;
}) {
  const t = useTranslations("PalletsFloor.today");
  const format = useFormatter();
  const router = useRouter();
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone) ?? "";
  const moment = useMoment(today);
  const { full } = useDayWords();
  const mayLoad = useCan("stock", "handleGoods");
  const trucks = useTrucks(warehouseId, today || undefined);
  const [choice, remember] = useDeviceChoice(loadMemory, warehouseId);
  const { code, job, building, product } = pallet;

  if (pallet.next === "hold") {
    const { reason, at, by } = pallet.hold;
    return (
      <Stop
        pallet={{
          ...{ code, reason, product },
          ...{ customer: job?.customer, no: job?.no },
        }}
        by={
          at === null
            ? undefined
            : t("heldBy", { name: by ?? "", when: moment(at) })
        }
        onPutBack={() => navigateBack(router, ROUTES.palletFloor)}
      />
    );
  }

  // The loading page shows the building this device chose last.
  const putOnTruck = () => {
    if (building) {
      const filled = trucks?.filling.find(({ id }) => id === choice.truckId);
      remember({
        buildingId: building.id,
        ...(filled && filled.building.id !== building.id
          ? { truckId: null }
          : {}),
      });
    }
    guardedNavigate(() => router.push(palletLoadScanPath(code)));
  };
  const onMap = (label: string, main = false) => (
    <Button
      asChild
      variant={main ? "default" : "ghost"}
      className={main ? "h-14 text-lg" : undefined}
    >
      <Link href={mapPalletPath(pallet.id)}>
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
        {mayLoad ? (
          <Button className="h-14 text-lg" onClick={putOnTruck}>
            <Truck aria-hidden="true" className="size-5" />
            {t("putOn")}
          </Button>
        ) : null}
        {onMap(t("map"))}
      </>
    );
  } else if (pallet.next === "store") {
    says = <Status>{t("waiting")}</Status>;
    next = onMap(t("storeIt"), true);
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
    const { at, truck, to, name } = pallet.left;
    const who = to?.name ?? name ?? job?.customer.name;
    says = (
      <div className="grid justify-items-center gap-1">
        <Status>{t("left")}</Status>
        {at === null ? null : <p>{t("leftAt", { when: moment(at) })}</p>}
        {truck ? <p>{t("truck", { truck })}</p> : null}
        {who ? <p>{t("for", { name: who })}</p> : null}
      </div>
    );
  } else {
    says = <Status icon={PackageX}>{t(pallet.next)}</Status>;
  }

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
      {says}
      <div className="grid justify-items-center gap-0.5 text-sm text-muted">
        {building ? <p>{t("building", { building: building.name })}</p> : null}
        <p>{t("pieces", { pieces: format.number(pallet.pieces) })}</p>
        {job ? (
          <>
            <p>{t("job", { job: job.number, no: job.no })}</p>
            <p>{t("leaves", { day: full(job.deliveryOn) })}</p>
          </>
        ) : null}
      </div>
      <div className="mx-auto grid w-full max-w-72 gap-2">{next}</div>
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
