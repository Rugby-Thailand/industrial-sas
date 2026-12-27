"use client";

import {
  CircleCheck,
  MapPin,
  Pencil,
  ScanLine,
  Truck,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { ErrorNotice } from "@/components/ui/Notice";
import { IconButton } from "@/components/ui/IconButton";
import { ScanIcon } from "@/components/ui/ScanIcon";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import type { DialogCompletionHandle } from "@/components/ui/dialog";
import { CodeCameraDialog } from "@/features/finishedGoods";
import {
  ScanField,
  useScannerKeys,
  useStockCommand,
  useStockTexts,
} from "@/features/storageKit";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useQuery } from "@/lib/convex/react";
import {
  historyRefs,
  palletRefs,
  problemRefs,
  storingRefs,
  type StorePage,
} from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { mapPalletPath } from "@/lib/storageMapPaths";
import { CustomerSign } from "./CustomerSign";
import { PackHeader } from "./PackHeader";
import { PrintStickerButton } from "./PrintStickerButton";
import { StoreCount } from "./StoreCount";
import { FloorRows, RowSpots } from "./StoreSpot";
import { useDayWords } from "./useDayWords";
import { useStoreScan } from "./useStoreScan";

type Spot = { readonly id: string; readonly code: string };
/** Why a spot cannot take the pallet, as the codes of the refusals. */
const ROOM_CODES: Readonly<Record<string, string>> = {
  CLOSED: "PLACE_CLOSED",
  COUNTING: "PLACE_BEING_COUNTED",
  STAGING_ONLY: "PLACE_FOR_BOOKED",
  CONDITION: "PLACE_CONDITION",
  NOT_MEASURED: "PALLET_NOT_MEASURED",
  TOO_SMALL: "PLACE_TOO_SMALL",
  PALLET_TOO_WIDE: "PALLET_TOO_WIDE",
  PALLET_TOO_HIGH: "PALLET_TOO_HIGH",
  FULL: "PLACE_FULL",
};

interface Props {
  readonly warehouseId: string;
  readonly palletId: string;
  /** The spot on the screen, from the address. */
  readonly spot: string | null;
  readonly onSpot: (id: string | null) => void;
  /** To another pallet, in place of this one. */
  readonly onOpen: (palletId: string) => void;
}

/** One pallet: where it goes, and what to do when that is not possible. */
export function StorePalletView({
  warehouseId,
  palletId,
  spot,
  onSpot,
  onOpen,
}: Props) {
  const t = useTranslations("PalletsFloor.store");
  const [skip, setSkip] = useState<readonly string[]>([]);
  const answer = useQuery(storingRefs.spotFor, {
    warehouseId,
    palletId,
    ...(spot === null ? {} : { spot }),
    ...(skip.length ? { skip: [...skip] } : {}),
  });
  // The page stays as it was while another spot is being looked up.
  const [last, setLast] = useState<StorePage>();
  const live = answer?.ok ? answer.value : undefined;
  if (live && live !== last) setLast(live);
  const page = live ?? last;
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
  return (
    <Pallet
      warehouseId={warehouseId}
      page={page}
      /** An older answer is never written to or acted on. */
      stale={live === undefined}
      spot={spot}
      onSpot={onSpot}
      onOpen={onOpen}
      onSkip={(id) => {
        setSkip((all) => [...all, id]);
        onSpot(null);
      }}
    />
  );
}

function Pallet({
  warehouseId,
  page,
  stale,
  spot,
  onSpot,
  onOpen,
  onSkip,
}: Omit<Props, "palletId"> & {
  readonly page: StorePage;
  readonly stale: boolean;
  readonly onSkip: (id: string) => void;
}) {
  const t = useTranslations("PalletsFloor.store");
  const { errorText, reasonText } = useStockTexts();
  const { short } = useDayWords();
  const mayStore = useCan("stock", "movePallets");
  const mayCount = useCan("stock", "handleGoods");
  const put = useStockCommand(palletRefs.putAway);
  const confirm = useStockCommand(palletRefs.confirm);
  const undo = useStockCommand(historyRefs.undo);
  const report = useStockCommand(problemRefs.report);
  const busy = put.busy || confirm.busy || undo.busy || report.busy;
  const { pallet, rules, building, waiting } = page;

  const [counted, setCounted] = useState<number>();
  const [changed, setChanged] = useState(false);
  const [counting, setCounting] = useState(false);
  const countStep = useWorkflowStep("count", "store-count", counting, () =>
    setCounting(false),
  );
  /** A label of another spot than the one on the screen. */
  const [other, setOther] = useState<Spot>();
  const wrongStep = useWorkflowStep(
    "label",
    "store-label",
    other !== undefined,
    () => setOther(undefined),
  );
  const [asking, setAsking] = useState(false);
  const askStep = useWorkflowStep("taken", "store-taken", asking, () =>
    setAsking(false),
  );
  /** A spot that somebody else was faster at. */
  const [gone, setGone] = useState<{ spot: string; say: string }>();
  const [said, setSaid] = useState<string>();
  const camera = useRef<DialogCompletionHandle>(null);
  const [looking, setLooking] = useState(false);

  const offered = page.spot ?? null;
  const next = page.next ?? null;
  const waits = pallet?.state === "waits";
  const kept = pallet?.state === "kept";
  const storing = rules.store !== "off";

  // One that filled up, or closed, is replaced at once and said so.
  const moved =
    !stale && waits && offered?.refused && next
      ? { from: offered, next }
      : null;
  if (moved && gone?.spot !== moved.from.id)
    setGone({
      spot: moved.from.id,
      say:
        moved.from.refused === "FULL"
          ? t("takenNow", { spot: moved.from.code })
          : errorText(ROOM_CODES[moved.from.refused!] ?? "UNKNOWN", {
              place: moved.from.code,
              pallet: pallet!.code,
              reason: "",
              needs: "",
              has: "",
              height: 0,
              level: 0,
            }),
    });

  // The spot on the screen is written down, so it does not change under
  // somebody who is walking to it.
  const aim = moved ? moved.next : offered;
  useEffect(() => {
    if (!stale && waits && aim && spot !== aim.id) onSpot(aim.id);
  });

  const shown: Spot | null = kept ? (pallet.place ?? null) : offered;
  const needsCount =
    pallet !== null &&
    (waits || kept) &&
    pallet.uncounted &&
    rules.count === "must" &&
    counted === undefined;
  const mustScan = rules.label === "must";
  const blocked = !kept && Boolean(offered?.refused);

  const store = (at: Spot, scanned?: "SCAN") => {
    if (!pallet || !building || busy) return;
    setSaid(undefined);
    const content = {
      warehouseId,
      buildingId: building.id,
      palletIds: [pallet.id],
      ...(scanned ? { scanned } : {}),
      ...(counted === undefined ? {} : { counted }),
    };
    if (kept && at.id === pallet.place?.id) confirm.run(content, () => {});
    else
      put.run(
        { ...content, locationId: at.id, how: "PLACE" as const },
        () => {},
      );
  };

  const scan = useStoreScan(
    warehouseId,
    (found) => {
      setSaid(undefined);
      if (!pallet) return;
      if (found.kind === "pallet") {
        if (found.id !== pallet.id) onOpen(found.id);
        return;
      }
      if (!(waits || kept) || !storing || !mayStore || needsCount) return;
      if (found.id === shown?.id) return store(shown, "SCAN");
      setOther({ id: found.id, code: found.code });
      wrongStep.enter();
    },
    setSaid,
  );
  const read = (code: string) => {
    // Somebody who is asked something looks at the screen first.
    if (other || asking || counting || busy) return;
    scan(code);
  };
  useScannerKeys(read);

  const header = (
    <PackHeader
      title={pallet?.code ?? t("title")}
      meta={
        pallet ? (
          <span>
            {pallet.job
              ? `${pallet.job.customer.name} · ${t("leaves", { day: short(pallet.job.deliveryOn) })}`
              : pallet.product.name}
          </span>
        ) : undefined
      }
    >
      {pallet?.job ? (
        <CustomerSign customer={pallet.job.customer} size={32} />
      ) : null}
      {pallet ? (
        <>
          <IconButton label={t("camera")} onClick={() => setLooking(true)}>
            <ScanIcon aria-hidden="true" />
          </IconButton>
          <CodeCameraDialog
            label={t("camera")}
            hint={t("cameraHint")}
            completionRef={camera}
            open={looking}
            onOpenChange={setLooking}
            onCode={read}
          />
        </>
      ) : null}
    </PackHeader>
  );

  const nextButton = (primary: boolean) =>
    waiting.next ? (
      <Button
        variant={primary ? "default" : "ghost"}
        className={primary ? "h-14 w-full text-lg" : undefined}
        onClick={() => onOpen(waiting.next!.id)}
      >
        {t("next", { pallet: waiting.next.code })}
      </Button>
    ) : null;
  const left = (
    <p className="text-center text-sm text-muted">
      {waiting.more
        ? t("waitsMore", { count: waiting.count })
        : t("waits", { count: waiting.count })}
    </p>
  );
  const problem =
    said ??
    put.failure?.message ??
    confirm.failure?.message ??
    undo.failure?.message ??
    report.failure?.message ??
    null;

  /** Nothing to store: what is so, and the next pallet that waits. */
  const done = (title: string, more?: ReactNode) => (
    <>
      {header}
      <div className="grid justify-items-center gap-3 text-center">
        <p className="text-xl font-semibold">{title}</p>
        {more}
        {left}
      </div>
      <StickyActionBar placement="responsive">
        <ErrorNotice message={problem} />
        {nextButton(true)}
      </StickyActionBar>
    </>
  );

  if (!pallet) return done(t("notFound"));
  if (pallet.state === "stored") {
    const undoId = pallet.stored?.historyId;
    return done(
      undoId ? t("stored") : t("standsIn", { pallet: pallet.code }),
      <>
        {undoId ? (
          <CircleCheck aria-hidden="true" className="size-16 text-success" />
        ) : null}
        <Aim code={pallet.place?.code ?? "?"} />
        {page.map && page.row ? (
          <FloorRows map={page.map} row={page.row.name} />
        ) : null}
        {changed ? (
          <>
            <p className="text-sm">{t("newSticker")}</p>
            <PrintStickerButton
              warehouseId={warehouseId}
              palletId={pallet.id}
            />
          </>
        ) : null}
        {undoId && mayStore ? (
          <Button
            variant="ghost"
            pending={undo.busy}
            onClick={() =>
              undo.run({ warehouseId, historyId: undoId }, () => {})
            }
          >
            <Undo2 aria-hidden="true" />
            {t("undo")}
          </Button>
        ) : null}
      </>,
    );
  }
  if (pallet.state === "loading")
    return done(
      t("loaded", { pallet: pallet.code }),
      <Button asChild variant="ghost">
        <Link href={ROUTES.palletLoading}>
          <Truck aria-hidden="true" />
          {t("toTruck")}
        </Link>
      </Button>,
    );
  if (pallet.state === "travelling")
    return done(t("travelling", { pallet: pallet.code }));
  if (pallet.state !== "waits" && pallet.state !== "kept")
    return done(t("gone", { pallet: pallet.code }));
  if (!storing)
    return done(
      t("off"),
      <Button asChild variant="ghost">
        <Link href={ROUTES.palletLoading}>
          <Truck aria-hidden="true" />
          {t("toTruck")}
        </Link>
      </Button>,
    );

  const hold = pallet.hold ? (
    <p className="rounded-lg border border-warning bg-warning-surface px-3 py-2 text-sm">
      {t("hold", { reason: reasonText(pallet.hold) })}
    </p>
  ) : null;

  if (needsCount || counting)
    return (
      <>
        {header}
        {hold}
        <StoreCount
          warehouseId={warehouseId}
          pallet={pallet}
          onCounted={(pieces, didChange) => {
            setCounted(pieces);
            if (didChange) setChanged(true);
            if (counting) countStep.back();
          }}
        />
        {needsCount && !mayCount ? (
          <p className="text-center text-sm text-muted">{t("mayNot")}</p>
        ) : null}
      </>
    );

  if (other && shown)
    return (
      <>
        {header}
        <div className="grid justify-items-center gap-4 text-center">
          <p className="text-lg font-semibold">{t("wrong.title")}</p>
          <p className="text-sm text-success">{t("wrong.here")}</p>
          <Aim code={shown.code} />
          <p className="text-sm text-warning">{t("wrong.scanned")}</p>
          <Aim code={other.code} />
        </div>
        <StickyActionBar placement="responsive">
          <div className="grid gap-2">
            <Button
              className="h-14 w-full text-lg"
              onClick={() => {
                // The scanned label is read, so it can be stored there.
                wrongStep.back();
                onSpot(other.id);
                store(other, "SCAN");
              }}
            >
              {t("wrong.useScanned", { spot: other.code })}
            </Button>
            <Button variant="ghost" onClick={wrongStep.back}>
              {t(mustScan ? "wrong.again" : "wrong.keep", {
                spot: shown.code,
              })}
            </Button>
          </div>
        </StickyActionBar>
      </>
    );

  if (asking && shown && building)
    return (
      <>
        {header}
        <p className="text-center text-xl font-semibold">
          {t("takenAsk", { spot: shown.code })}
        </p>
        <StickyActionBar placement="responsive">
          <ErrorNotice message={report.failure?.message ?? null} />
          <Button
            className="h-14 w-full text-lg"
            pending={report.busy}
            onClick={() =>
              report.run(
                {
                  warehouseId,
                  buildingId: building.id,
                  locationId: shown.id,
                  reason: "WRONG_SPOT",
                },
                () => {
                  report.complete(() => {
                    askStep.back();
                    onSkip(shown.id);
                  });
                },
              )
            }
          >
            {t("takenReport")}
          </Button>
        </StickyActionBar>
      </>
    );

  return (
    <>
      {header}
      <div className="grid gap-3">
        {hold}
        {gone ? (
          <p role="alert" className="text-center font-semibold text-warning">
            {gone.say}
          </p>
        ) : null}
        {page.elsewhere ? (
          <p className="text-center text-sm text-warning">{t("elsewhere")}</p>
        ) : null}
        {shown ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Aim code={shown.code} />
                {kept ? (
                  <p className="text-sm text-muted">{t("kept")}</p>
                ) : null}
              </div>
              {page.map && page.row ? (
                <FloorRows map={page.map} row={page.row.name} />
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {mayCount &&
              waits &&
              rules.count !== "off" &&
              pallet.uncounted ? (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("change")}
                  disabled={busy}
                  onClick={() => {
                    setCounting(true);
                    countStep.enter();
                  }}
                >
                  {t("pieces", {
                    pieces: pallet.pieces,
                    unit: pallet.product.unit,
                  })}
                  <Pencil aria-hidden="true" />
                </Button>
              ) : (
                <p className="text-sm">
                  {t("pieces", {
                    pieces: pallet.pieces,
                    unit: pallet.product.unit,
                  })}
                </p>
              )}
              {changed ? (
                <PrintStickerButton
                  warehouseId={warehouseId}
                  palletId={pallet.id}
                />
              ) : null}
            </div>
            {page.row ? (
              <RowSpots
                row={page.row}
                current={shown.id}
                disabled={busy || kept}
                onChoose={(id) => {
                  setGone(undefined);
                  put.clear();
                  onSpot(id);
                }}
              />
            ) : null}
            {waits ? (
              <div className="flex flex-wrap justify-between gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || !next}
                  onClick={() => {
                    setGone(undefined);
                    put.clear();
                    onSkip(shown.id);
                  }}
                >
                  <MapPin aria-hidden="true" />
                  {t("another")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setAsking(true);
                    askStep.enter();
                  }}
                >
                  {t("taken")}
                </Button>
              </div>
            ) : null}
            {mustScan && mayStore ? (
              <div className="max-w-72">
                <ScanField
                  label={t("label")}
                  hint={t("cameraHint")}
                  disabled={busy}
                  onCode={read}
                />
              </div>
            ) : null}
          </>
        ) : page.none === "NOT_MEASURED" ? (
          <div className="grid justify-items-center gap-2 text-center">
            <p className="text-lg">{t("notMeasured")}</p>
            <Button asChild variant="ghost">
              <Link href={mapPalletPath(pallet.id)}>{t("measure")}</Link>
            </Button>
          </div>
        ) : (
          <div className="grid justify-items-center gap-2 text-center">
            <p className="text-lg">
              {t("full", { building: building?.code ?? "" })}
            </p>
            <Button asChild variant="ghost">
              <Link href={mapPalletPath(pallet.id)}>{t("map")}</Link>
            </Button>
          </div>
        )}
      </div>
      <StickyActionBar placement="responsive">
        <ErrorNotice message={problem} />
        <div className="grid gap-2">
          <div className="flex justify-between gap-2 empty:hidden">
            {shown && mustScan === false && mayStore ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setLooking(true)}
              >
                <ScanLine aria-hidden="true" />
                {t("scanLabel")}
              </Button>
            ) : (
              <span />
            )}
            {rules.store === "skip" && !pallet.hold ? (
              <Button asChild variant="ghost" size="sm">
                <Link href={ROUTES.palletLoading}>
                  <Truck aria-hidden="true" />
                  {t("toTruck")}
                </Link>
              </Button>
            ) : null}
          </div>
          {!mayStore ? (
            <p className="text-center text-sm text-muted">{t("mayNot")}</p>
          ) : shown ? (
            <Button
              className="h-14 w-full text-lg"
              pending={put.busy || confirm.busy}
              disabled={busy || stale || blocked}
              onClick={() => (mustScan ? setLooking(true) : store(shown))}
            >
              {mustScan ? <ScanLine aria-hidden="true" /> : null}
              {t(mustScan ? "scanLabel" : "here")}
            </Button>
          ) : (
            nextButton(true)
          )}
        </div>
      </StickyActionBar>
    </>
  );
}

/** The spot in letters that are read from a step away. */
function Aim({ code }: { readonly code: string }) {
  return (
    <p className="flex items-center gap-1 text-[clamp(1.75rem,9vw,2.75rem)] leading-tight font-bold tracking-tight wrap-anywhere tabular-nums">
      <MapPin aria-hidden="true" className="size-7 shrink-0" />
      {code}
    </p>
  );
}
