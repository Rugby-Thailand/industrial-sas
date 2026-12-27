"use client";

import {
  CircleCheck,
  MapPin,
  Pencil,
  ScanLine,
  Truck,
  Undo2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useConnectionStall } from "@/components/system/connectionStall";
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
import { Link } from "@/i18n/navigation";
import { useQuery } from "@/lib/convex/react";
import {
  historyRefs,
  moveRefs,
  palletRefs,
  problemRefs,
  storingRefs,
  type StorePage,
} from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { mapPalletPath } from "@/lib/storageMapPaths";
import { Aim } from "./Aim";
import { CustomerSign } from "./CustomerSign";
import { KeptAsk } from "./kept/KeptAsk";
import { KeptLines } from "./kept/KeptLines";
import { learn } from "./kept/memory";
import { StoreBlind } from "./kept/StoreBlind";
import { isSame, useKeptStoring, type Known } from "./kept/useKeptStoring";
import { useKeptTexts } from "./kept/useKeptTexts";
import { PackHeader } from "./PackHeader";
import { PrintStickerButton } from "./PrintStickerButton";
import { StoreBuilding, WaitsElsewhere } from "./StoreBuilding";
import { StoreCount } from "./StoreCount";
import { FloorRows, RowSpots } from "./StoreSpot";
import { useDayWords } from "./useDayWords";
import { useStoreScan } from "./useStoreScan";
import { useConfirmedCount } from "./useRecount";
import { useStoreSuggestion } from "./useStoreSuggestion";

type Spot = { readonly id: string; readonly code: string };
/** Away this long, the phone asks for the spot again. */
const AWAY_MS = 60_000;

interface Props {
  readonly warehouseId: string;
  readonly palletId: string;
  /** The building this phone works in. */
  readonly buildingId: string | undefined;
  readonly onBuilding: (buildingId: string) => void;
  /** The spot on the screen, from the address. */
  readonly spot: string | null;
  readonly onSpot: (id: string | null) => void;
  /** To another pallet, in place of this one. */
  readonly onOpen: (palletId: string, spot?: string | null) => void;
  /** To one of which only the number was typed, without a signal. */
  readonly onCode: (code: string) => void;
  /** Its new spot was scanned while it was being sent to the old one. */
  readonly late: Known | undefined;
  readonly onLate: (pallet?: Known) => void;
}

/** One pallet: where it goes, and what to do when that is not possible. */
export function StorePalletView(props: Props) {
  const { warehouseId, palletId, buildingId, spot } = props;
  const t = useTranslations("PalletsFloor.store");
  const answer = useQuery(storingRefs.spotFor, {
    warehouseId,
    palletId,
    ...(buildingId === undefined ? {} : { buildingId }),
    ...(spot === null ? {} : { spot }),
  });
  const suggestion = useStoreSuggestion({
    warehouseId,
    palletId,
    ...(buildingId === undefined ? {} : { buildingId }),
  });
  // The page stays as it was while another spot is being looked up.
  const [last, setLast] = useState<StorePage>();
  const live = answer?.ok ? answer.value : undefined;
  if (live && live !== last) setLast(live);
  const page = live ?? last;
  const noSignal = useConnectionStall() !== null;
  if (answer && !answer.ok)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: answer.requestId }}
        />
      </>
    );
  if (!page && noSignal)
    return (
      <StoreBlind
        warehouseId={warehouseId}
        pallet={{ id: palletId }}
        spot={spot}
        onOpen={props.onOpen}
        onCode={props.onCode}
        late={props.late}
        onLate={props.onLate}
      />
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
      {...props}
      page={page}
      /** An older answer is never written to or acted on. */
      stale={live === undefined}
      suggestion={suggestion}
    />
  );
}

function Pallet({
  warehouseId,
  page,
  stale,
  suggestion,
  spot,
  onSpot,
  onOpen,
  onCode,
  onBuilding,
  late,
  onLate,
}: Omit<Props, "palletId" | "buildingId"> & {
  readonly page: StorePage;
  readonly stale: boolean;
  readonly suggestion: ReturnType<typeof useStoreSuggestion>;
}) {
  const t = useTranslations("PalletsFloor.store");
  const { errorText, reasonText } = useStockTexts();
  const { short } = useDayWords();
  const mayStore = useCan("stock", "movePallets");
  const mayCount = useCan("stock", "handleGoods");
  const keptText = useTranslations("PalletsFloor.kept");
  const { spotOf, whyNot } = useKeptTexts();
  // Without a signal, where a pallet stands is kept on this phone: see `kept/`.
  const keeping = useKeptStoring(warehouseId);
  const { outbox } = keeping;
  const { noSignal } = outbox;
  const put = useStockCommand(palletRefs.putAway, outbox.journal("putAway"));
  const confirm = useStockCommand(
    palletRefs.confirm,
    outbox.journal("confirm"),
  );
  const undo = useStockCommand(historyRefs.undo);
  const move = useStockCommand(moveRefs.moveNow);
  const report = useStockCommand(problemRefs.report);
  const sending = put.busy || confirm.busy;
  const busy = sending || undo.busy || move.busy || report.busy;
  const { pallet, rules, building, waiting } = page;
  /** What waits on this phone for this pallet. */
  const held = pallet ? keeping.of(pallet) : undefined;
  const goesOut = held !== undefined && !held.stopped;
  useEffect(() => {
    learn([page.pallet, page.pallet?.place, page.spot, page.waiting.next]);
  }, [page]);

  const { counted, outdated, confirm: setCounted } = useConfirmedCount(pallet);
  const [changed, setChanged] = useState(false);
  const [counting, setCounting] = useState(false);
  const countStep = useWorkflowStep("count", "store-count", counting, () =>
    setCounting(false),
  );
  /** A label of another spot than the one on the screen. */
  const [other, setOther] = useState<Known>();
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
  /** Spots somebody passed over. */
  const [passed, setPassed] = useState<readonly string[]>([]);
  /** A spot that somebody else was faster at, or that closed. */
  const [gone, setGone] = useState<{ spot: string; say: string }>();
  /** The spot on the screen is the only one there is. */
  const [only, setOnly] = useState<string>();
  /** The spot that was asked for, when it is of another building. */
  const [elsewhere, setElsewhere] = useState<string>();
  const [said, setSaid] = useState<string>();
  const camera = useRef<DialogCompletionHandle>(null);
  const [looking, setLooking] = useState(false);

  const waits = pallet?.state === "waits";
  const kept = pallet?.state === "kept";
  const storing = rules.store !== "off";
  const named = page.spot ?? null;
  const shown: Spot | null = kept
    ? (pallet.place ?? null)
    : waits && named?.id === spot
      ? named
      : // Still on the way: what was asked for, or what was on the screen.
        stale
        ? named
        : null;
  const refusal = waits && shown && named ? named.refused : null;
  const blocked = Boolean(refusal);
  const why = (at: Spot, { code, values }: NonNullable<typeof refusal>) =>
    code === "PLACE_FULL"
      ? t("fullNow", { spot: at.code })
      : errorText(code, values);

  /** Puts the best spot on the screen. Without one, the last stays. */
  const offer = (skip: readonly string[], not?: string) =>
    suggestion
      .ask({
        ...(skip.length ? { skip: [...skip] } : {}),
        ...(not === undefined ? {} : { not }),
      })
      .then((found) => {
        if (!found) return;
        if (found.spot) onSpot(found.spot.id);
        else setOnly(not);
      });
  /** Somebody chose this one: nothing said about the last one holds. */
  const choose = (id: string) => {
    setGone(undefined);
    setElsewhere(undefined);
    put.clear();
    onSpot(id);
  };
  const skipFrom = (id: string) => {
    const all = [...passed, id];
    setPassed(all);
    setGone(undefined);
    put.clear();
    void offer(all, id);
  };

  if (!stale && waits && page.elsewhere && spot && elsewhere !== spot)
    setElsewhere(spot);
  // One that filled up, or closed, is said so, once.
  const closed =
    !stale && waits && storing && !page.elsewhere && named?.id === spot
      ? (named?.refused ?? undefined)
      : undefined;
  const [seen, setSeen] = useState<string>();
  const closedSpot = closed ? named!.id : undefined;
  if (seen !== closedSpot) {
    setSeen(closedSpot);
    if (closed)
      setGone({
        spot: named!.id,
        say:
          closed.code === "PLACE_FULL"
            ? t("takenNow", { spot: named!.code })
            : why(named!, closed),
      });
  }

  // A spot is asked for when none is named, when the named one cannot take the
  // pallet, or is not in this building. The one on the screen is in the
  // address, so it does not change under somebody who is walking to it.
  const wanting = useRef<string>(undefined);
  useEffect(() => {
    if (stale || !waits || !storing) return;
    if (spot === null) {
      if (wanting.current === "") return;
      wanting.current = "";
      void offer(passed);
    } else if (page.elsewhere) {
      if (wanting.current === spot) return;
      wanting.current = spot;
      void offer(passed);
    } else if (named?.id === spot && named.refused) {
      if (wanting.current === spot || page.pallet === null) return;
      wanting.current = spot;
      // The one that was already known to come next, else asked for now.
      const ready = [suggestion.found?.spot, suggestion.found?.next].find(
        (one) => one && one.id !== spot && !passed.includes(one.id),
      );
      if (ready && spot === suggestion.found?.spot?.id) onSpot(ready.id);
      else void offer(passed, spot);
    } else wanting.current = undefined;
  });

  // Where the rows are, for a spot that nobody suggested.
  const floorId = page.row?.floorId;
  const plan = floorId === undefined ? undefined : suggestion.plans[floorId];
  const planned = useRef<string>(undefined);
  const spotCode = page.spot?.id ?? pallet?.place?.id;
  useEffect(() => {
    // The ranking brings the plan with it, so it is waited for.
    if (stale || !floorId || !spotCode || plan || planned.current === floorId)
      return;
    planned.current = floorId;
    suggestion.planFor(spotCode);
  });

  // Back after a while: what was best may be taken, and a full hall emptied.
  const back = useRef<() => void>(undefined);
  useEffect(() => {
    back.current = () => {
      if (!waits || !storing) return;
      setOnly(undefined);
      if (!shown || blocked) void offer(passed, spot ?? undefined);
      else void suggestion.ask({ not: shown.id, skip: [...passed] });
    };
  });
  useEffect(() => {
    let left: number | undefined;
    const seen = () => {
      if (document.visibilityState === "hidden") left = Date.now();
      else if (left !== undefined && Date.now() - left > AWAY_MS) {
        left = undefined;
        back.current?.();
      }
    };
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, []);

  const mustCount =
    pallet !== null &&
    (waits || kept) &&
    mayStore &&
    pallet.uncounted &&
    // A number that somebody confirmed is asked again when it is another now.
    (rules.count === "must" || outdated) &&
    counted === undefined;
  const mustScan = rules.label === "must";
  // A question is over when the page shows something else in its place: with
  // it, its step leaves the address. Else the scanner would wait for an answer
  // that nobody is asked for.
  const mayAsk =
    !goesOut && (waits || kept) && storing && !(mustCount && !mayCount);
  if (counting && !mayAsk) setCounting(false);
  if (other && !(mayAsk && shown && !mustCount)) setOther(undefined);
  if (asking && !(mayAsk && shown && building && !mustCount)) setAsking(false);
  /** Questions that a scan must not answer for somebody. */
  const ignores = other !== undefined || asking || counting;

  /** A spot of which only the number was read has no ID yet. */
  const store = (at: Known, scanned?: "SCAN") => {
    if (!pallet || busy) return;
    const keeps = outbox.on || at.id === undefined;
    if (!keeps && !building) return;
    setSaid(undefined);
    onLate(undefined);
    const stays = kept && at.id === pallet.place?.id;
    if (keeps || !building || at.id === undefined) {
      setSaid(
        keeping.keep(
          stays ? "confirm" : "putAway",
          pallet,
          at,
          {
            ...(building ? { buildingId: building.id } : {}),
            ...(scanned ? { scanned } : {}),
          },
          counted,
        ),
      );
      return;
    }
    const content = {
      warehouseId,
      buildingId: building.id,
      palletIds: [pallet.id],
      ...(scanned ? { scanned } : {}),
      ...(counted === undefined ? {} : { counted }),
    };
    if (stays) confirm.run(content, () => {});
    else
      put.run(
        { ...content, locationId: at.id, how: "PLACE" as const },
        () => {},
      );
  };

  /** The label of a spot was read before its pallet had arrived. */
  const early = useRef(false);
  /** The spot that somebody stands at, whatever happened since it was read. */
  const toSpot = (at: Known) => {
    setSaid(undefined);
    if (!pallet || !storing || !mayStore || counting || asking) return;
    if (sending || keeping.isTooLate(pallet, at)) {
      if (goesOut || !isSame(at, shown ?? {})) onLate(pallet);
      return;
    }
    // It waits, so the label says where.
    if (goesOut) return store(at, "SCAN");
    if (pallet.state === "stored") {
      if (!building || busy || !(early.current || isSame(late, pallet))) return;
      if (isSame(at, pallet.place ?? {})) return onLate(undefined);
      if (noSignal || at.id === undefined)
        return setSaid(keptText("needsSignal"));
      return move.run(
        {
          warehouseId,
          buildingId: building.id,
          palletIds: [pallet.id],
          locationId: at.id,
          scanned: "SCAN",
        },
        () => onLate(undefined),
      );
    }
    if (!(waits || kept) || mustCount) return;
    // With no spot that would do, the label says where as well.
    if (!shown || blocked)
      return noSignal || at.id === undefined
        ? store(at, "SCAN")
        : choose(at.id);
    if (isSame({ ...at, code: at.code?.toUpperCase() }, shown))
      return store(shown, "SCAN");
    // Nobody could be asked whether the last spot would do.
    if (noSignal && held) return store(at, "SCAN");
    setOther(at);
    wrongStep.enter();
  };
  const scan = useStoreScan(
    warehouseId,
    (found) => {
      if (found.kind === "place") return toSpot(found);
      setSaid(undefined);
      if (pallet && found.id !== pallet.id) onOpen(found.id);
    },
    setSaid,
    noSignal,
    (text) =>
      keeping.read(text, {
        digits: false,
        onPallet: ({ id, code }) => {
          setSaid(undefined);
          if (id === pallet?.id || code === pallet?.code) return;
          if (id !== undefined) onOpen(id);
          else if (code !== undefined) onCode(code);
        },
        onSpot: toSpot,
        onUnknown: setSaid,
      }),
  );
  const read = (code: string) => {
    // Somebody who is asked something looks at the screen first.
    if (ignores || busy) return;
    early.current = goesOut;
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
      <StoreBuilding page={page} disabled={busy} onChoose={onBuilding} />
      {pallet?.job ? (
        <CustomerSign customer={pallet.job.customer} size={32} />
      ) : null}
      {pallet && !ignores ? (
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

  const next =
    waiting.next && !keeping.of(waiting.next) ? waiting.next : undefined;
  const nextButton = (primary: boolean) =>
    next ? (
      <Button
        variant={primary ? "default" : "ghost"}
        className={primary ? "h-14 w-full text-lg" : undefined}
        onClick={() => onOpen(next.id)}
      >
        {t("next", { pallet: next.code })}
      </Button>
    ) : null;
  /** `told`: another pallet that is asked about below. */
  const linesOf = (told?: string) => (
    <KeptLines
      outbox={outbox}
      loading={false}
      here={held?.id}
      told={told}
      onAnswer={({ content }) =>
        onOpen(content.palletIds![0]!, content.locationId)
      }
    />
  );
  const left = (
    <>
      <p className="text-center text-sm text-muted">
        {waiting.more
          ? t("waitsMore", { count: waiting.count })
          : t("waits", { count: waiting.count })}
      </p>
      <WaitsElsewhere
        waiting={waiting}
        label={(code, count) => t("waitsIn", { building: code, count })}
        onChoose={onBuilding}
      />
    </>
  );
  /** Its new spot was scanned too late: until it is there, and from then on. */
  const tooLate =
    goesOut || sending
      ? keptText("onItsWay", {
          pallet: pallet?.code ?? "",
          spot: goesOut ? spotOf(held) : (shown?.code ?? keptText("aSpot")),
        })
      : pallet?.state === "stored"
        ? keptText("scanAgain", {
            pallet: pallet.code,
            spot: pallet.place?.code ?? keptText("aSpot"),
          })
        : undefined;
  const problem =
    said ??
    put.failure?.message ??
    confirm.failure?.message ??
    undo.failure?.message ??
    move.failure?.message ??
    report.failure?.message ??
    (isSame(late, pallet ?? {}) ? tooLate : undefined) ??
    (held && whyNot(held)) ??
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
      {linesOf(held ? undefined : keeping.asks?.id)}
      <StickyActionBar placement="responsive">
        <ErrorNotice message={problem} />
        {held ? null : <KeptAsk storing={keeping} onLook={onOpen} />}
        {nextButton(true)}
      </StickyActionBar>
    </>
  );

  if (!pallet) return done(t("notFound"));
  // It stands there, and the server does not know it yet.
  if (goesOut)
    return (
      <>
        {header}
        <div className="grid gap-4">
          <Aim code={spotOf(held)} />
          {linesOf()}
        </div>
        <StickyActionBar placement="responsive">
          <ErrorNotice message={problem} />
          {nextButton(true) ?? (
            <Button
              className="h-14 w-full text-lg"
              onClick={() => setLooking(true)}
            >
              <ScanLine aria-hidden="true" />
              {keptText("nextPallet")}
            </Button>
          )}
        </StickyActionBar>
      </>
    );
  if (pallet.state === "stored") {
    const undoId = pallet.stored?.historyId;
    return done(
      undoId ? t("stored") : t("standsIn", { pallet: pallet.code }),
      <>
        {undoId ? (
          <CircleCheck aria-hidden="true" className="size-16 text-success" />
        ) : null}
        <Aim code={pallet.place?.code ?? "?"} />
        {plan && page.row ? <FloorRows map={plan} row={page.row.name} /> : null}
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
            disabled={noSignal}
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

  // Who may not count cannot go on where counting is a must.
  if (mustCount && !mayCount) return done(t("mustCount"), hold ?? undefined);
  if (mustCount || counting)
    return (
      <>
        {header}
        {hold}
        <StoreCount
          warehouseId={warehouseId}
          pallet={pallet}
          outdated={outdated}
          onCounted={(pieces, didChange) => {
            setCounted(pieces);
            if (didChange) setChanged(true);
            if (counting) countStep.back();
          }}
        />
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
          <Aim code={other.code ?? keptText("aSpot")} />
        </div>
        <StickyActionBar placement="responsive">
          <div className="grid gap-2">
            <Button
              className="h-14 w-full text-lg"
              onClick={() =>
                // Once the question is out of the address: Back would take the
                // mark of the write instead, and leave the question there. The
                // scanned label is read, so it can be stored there.
                wrongStep.complete(() => {
                  if (other.id) choose(other.id);
                  store(other, "SCAN");
                })
              }
            >
              {t("wrong.useScanned", {
                spot: other.code ?? keptText("aSpot"),
              })}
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
                    skipFrom(shown.id);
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

  // No spot can be offered: why, and the label of one is the way on.
  const none =
    refusal?.code === "PALLET_NOT_MEASURED"
      ? "NOT_MEASURED"
      : waits && !shown && spot === null
        ? (suggestion.found?.none ?? null)
        : null;
  const stuck = blocked && only === shown?.id;
  const seeking = waits && !shown && !none && !suggestion.failed;
  const primary = "h-14 w-full text-lg";
  const scanButton = (
    <Button
      className={primary}
      disabled={busy}
      onClick={() => setLooking(true)}
    >
      <ScanLine aria-hidden="true" />
      {t("scanLabel")}
    </Button>
  );

  return (
    <>
      {header}
      <div className="grid gap-3">
        {hold}
        {stuck && shown && refusal ? (
          <p role="alert" className="text-center font-semibold text-warning">
            {why(shown, refusal)} {t("noOther")}
          </p>
        ) : blocked && shown && refusal && gone?.spot === shown.id ? (
          <p role="alert" className="text-center font-semibold text-warning">
            {why(shown, refusal)}
          </p>
        ) : gone && gone.spot !== shown?.id ? (
          <p role="alert" className="text-center font-semibold text-warning">
            {gone.say}
          </p>
        ) : only !== undefined && only === shown?.id ? (
          <p role="alert" className="text-center font-semibold text-warning">
            {t("noOther")}
          </p>
        ) : null}
        {elsewhere || page.elsewhere ? (
          <p className="text-center text-sm text-warning">{t("elsewhere")}</p>
        ) : null}
        {none === "NOT_MEASURED" ? (
          <div className="grid justify-items-center gap-2 text-center">
            <p className="text-lg">{t("notMeasured")}</p>
            <Button asChild variant="ghost">
              <Link href={mapPalletPath(pallet.id)}>{t("measure")}</Link>
            </Button>
          </div>
        ) : shown ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Aim code={shown.code} />
                {kept ? (
                  <p className="text-sm text-muted">{t("kept")}</p>
                ) : null}
              </div>
              {plan && page.row ? (
                <FloorRows map={plan} row={page.row.name} />
              ) : null}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {mayCount &&
              mayStore &&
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
                disabled={busy || kept || noSignal}
                onChoose={choose}
              />
            ) : null}
            {waits && !stuck ? (
              <div className="flex flex-wrap justify-between gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || stale || noSignal}
                  onClick={() => skipFrom(shown.id)}
                >
                  <MapPin aria-hidden="true" />
                  {t("another")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || noSignal}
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
        ) : none ? (
          <div className="grid justify-items-center gap-2 text-center">
            <p className="text-lg">
              {none === "FULL"
                ? t("full", { building: building?.code ?? "" })
                : t("search")}
            </p>
            <Button asChild variant="ghost">
              <Link href={mapPalletPath(pallet.id)}>{t("map")}</Link>
            </Button>
          </div>
        ) : noSignal ? (
          <p className="text-center text-lg">{keptText("scanSpot")}</p>
        ) : suggestion.failed ? (
          <div className="grid justify-items-center gap-2 text-center">
            <p role="alert">{t("notAsked")}</p>
            <Button variant="ghost" onClick={() => void offer(passed)}>
              {t("again")}
            </Button>
          </div>
        ) : (
          <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
        )}
        {linesOf()}
      </div>
      <StickyActionBar placement="responsive">
        <ErrorNotice message={problem} />
        <div className="grid gap-2">
          <div className="flex justify-between gap-2 empty:hidden">
            {shown && !stuck && !mustScan && mayStore ? (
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
          ) : stuck || (!shown && (noSignal || !seeking)) ? (
            <>
              {none === "NOT_MEASURED" ? null : scanButton}
              {nextButton(none === "NOT_MEASURED")}
            </>
          ) : (
            <Button
              className={primary}
              pending={put.busy || confirm.busy}
              disabled={busy || stale || blocked || !shown}
              onClick={() =>
                shown && (mustScan ? setLooking(true) : store(shown))
              }
            >
              {mustScan ? <ScanLine aria-hidden="true" /> : null}
              {t(mustScan ? "scanLabel" : "here")}
            </Button>
          )}
        </div>
      </StickyActionBar>
    </>
  );
}
