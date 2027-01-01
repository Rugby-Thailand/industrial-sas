"use client";

import { CircleCheck, ScanLine, Truck, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useConnectionStall } from "@/components/system/connectionStall";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { usePendingGuard } from "@/components/providers/draftGuard";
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
  palletRefs,
  problemRefs,
  storingRefs,
  type StorePage,
} from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { mapPalletPath } from "@/lib/storageMapPaths";
import { Aim } from "./Aim";
import { CustomerSign } from "./CustomerSign";
import { FloorPicture, useSpotOnFloor } from "./FloorPicture";
import { KeptAsk } from "./kept/KeptAsk";
import { KeptLines } from "./kept/KeptLines";
import { learn } from "./kept/memory";
import { StoreBlind } from "./kept/StoreBlind";
import { isSame, useKeptStoring, type Known } from "./kept/useKeptStoring";
import { useKeptTexts } from "./kept/useKeptTexts";
import { OtherLabel } from "./OtherLabel";
import { PackHeader } from "./PackHeader";
import { paintOf } from "./paintOf";
import { PrintStickerButton } from "./PrintStickerButton";
import { usePoleHeight } from "./PoleHeight";
import { StoreBuilding, WaitsElsewhere } from "./StoreBuilding";
import { StoreCount } from "./StoreCount";
import { useDayWords } from "./useDayWords";
import type { Corrections } from "./useCorrections";
import { useStoreScan } from "./useStoreScan";
import { useConfirmedCount } from "./useRecount";
import { SpotToGo } from "./SpotToGo";
import { TakenSpot } from "./TakenSpot";
import { useStoreSpot } from "./useStoreSpot";
import { useStoreSuggestion } from "./useStoreSuggestion";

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
  readonly corrections: Corrections;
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
        corrections={props.corrections}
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
  corrections,
}: Omit<Props, "palletId" | "buildingId"> & {
  readonly page: StorePage;
  readonly stale: boolean;
  readonly suggestion: ReturnType<typeof useStoreSuggestion>;
}) {
  const t = useTranslations("PalletsFloor.store");
  const tJobs = useTranslations("PalletsFloor.jobs");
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
  const report = useStockCommand(problemRefs.report);
  const sending = put.busy || confirm.busy;
  const { pallet, rules, building, waiting } = page;
  /** Its new spot, while it is being moved there. */
  const goesTo = pallet ? corrections.goesTo(pallet) : undefined;
  usePendingGuard(goesTo !== undefined);
  const isLate = pallet !== null && corrections.isLate(pallet);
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
  /** Where rows are kept free, one is told before it goes in the way. */
  const asksOther =
    rules.deep !== "off" &&
    !noSignal &&
    pallet !== null &&
    (other?.id ?? other?.code);
  const otherAnswer = useQuery(
    storingRefs.spotFor,
    asksOther
      ? {
          warehouseId,
          palletId: pallet.id,
          spot: asksOther,
          ...(building ? { buildingId: building.id } : {}),
        }
      : "skip",
  );
  const otherSpot = otherAnswer?.ok ? otherAnswer.value.spot : undefined;
  /** The spot that somebody says is taken. The page may go on meanwhile. */
  const [taken, setTaken] = useState<{
    readonly id: string;
    readonly code: string;
  }>();
  const asking = taken !== undefined;
  const askStep = useWorkflowStep("taken", "store-taken", asking, () =>
    setTaken(undefined),
  );
  const [said, setSaid] = useState<string>();
  const camera = useRef<DialogCompletionHandle>(null);
  const [looking, setLooking] = useState(false);

  const waits = pallet?.state === "waits";
  const kept = pallet?.state === "kept";
  const storing = rules.store !== "off";
  const mustCount =
    pallet !== null &&
    (waits || kept) &&
    mayStore &&
    pallet.uncounted &&
    // A number that somebody confirmed is asked again when it is another now.
    (rules.count === "must" || outdated) &&
    counted === undefined;
  const height = usePoleHeight({
    ...{ warehouseId, page, noSignal },
    mayStore: mayStore && storing && !goesOut && (waits || kept) && !mustCount,
    onRead: (changed) => {
      put.clear();
      place.forget();
      // Another spot may be the best one now. One that somebody scanned
      // before the first height stays, where it is high enough.
      if (changed && spot !== null) onSpot(null);
    },
  });
  const place = useStoreSpot({
    page,
    stale,
    suggestion,
    spot,
    onSpot,
    /** What was said about the last spot is over. */
    onAnother: put.clear,
    paused: height.asks,
  });
  const { shown, blocked, none, stuck, plan, choose, skipFrom } = place;
  const onFloor =
    pallet?.state === "stored"
      ? pallet.place?.code
      : stuck
        ? undefined
        : shown?.code;
  const floor = useSpotOnFloor(
    onFloor === undefined ? undefined : suggestion.ways.get(onFloor),
    onFloor,
    page.row,
  );
  /** The one that somebody stored while this page was open. */
  const [stored, setStored] = useState<string>();
  if (pallet && (waits || kept) && stored !== pallet.id) setStored(pallet.id);
  const busy =
    sending || undo.busy || goesTo !== undefined || report.busy || height.busy;

  const mustScan = rules.label === "must";
  // A question is over when the page shows something else in its place: with
  // it, its step leaves the address. Else the scanner would wait for an answer
  // that nobody is asked for.
  const mayAsk =
    !goesOut && (waits || kept) && storing && !(mustCount && !mayCount);
  if (counting && !mayAsk) setCounting(false);
  if (other && !(mayAsk && shown && !mustCount)) setOther(undefined);
  if (asking && !(mayAsk && shown && building && !mustCount))
    setTaken(undefined);
  /** Questions that a scan must not answer for somebody. */
  const ignores = other !== undefined || asking || counting || height.asks;

  /** A spot of which only the number was read has no ID yet. */
  const store = (at: Known, scanned?: "SCAN") => {
    if (!pallet || busy) return;
    const keeps = outbox.on || at.id === undefined;
    if (!keeps && !building) return;
    setSaid(undefined);
    corrections.note(pallet, false);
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
      if (goesOut || !isSame(at, shown ?? {})) corrections.note(pallet, true);
      return;
    }
    // It waits, so the label says where.
    if (goesOut) return store(at, "SCAN");
    if (pallet.state === "stored") {
      if (!building || !(early.current || goesTo || isLate)) return;
      if (!goesTo && isSame(at, pallet.place ?? {})) {
        corrections.seen(pallet);
        return corrections.note(pallet, false);
      }
      // The same label again.
      if (goesTo && isSame(at, goesTo)) return;
      const { id, code } = at;
      if (noSignal || id === undefined) return setSaid(keptText("needsSignal"));
      if (busy || corrections.busy) return setSaid(t("notAsked"));
      return corrections.move(pallet, { id, code }, building.id);
    }
    if (!(waits || kept) || mustCount || height.asks) return;
    // With no spot that would do, the label says where as well.
    if (!shown || blocked)
      return noSignal || at.id === undefined
        ? store(at, "SCAN")
        : choose(at.id);
    if (isSame({ ...at, code: at.code?.toUpperCase() }, shown)) {
      // Only just tapped: whether it stands in front of others is still asked.
      const unknown = stale && !noSignal && shown.id !== page.spot?.id;
      if (unknown && rules.deep !== "off") return setSaid(t("notAsked"));
      return store(shown, "SCAN");
    }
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
    // Somebody who is asked something looks at the screen first. An answer
    // that waits for the signal, or that the page itself hears, holds nobody.
    if (ignores || (busy && !noSignal && !goesTo)) return;
    early.current = goesOut;
    scan(code);
  };
  useScannerKeys(read);

  const header = (
    <PackHeader
      title={pallet?.code ?? t("title")}
      meta={
        pallet ? (
          <span key={pallet.id} className="scan-result inline-block">
            {pallet.job
              ? pallet.job.deliveryOn === null
                ? `${tJobs("keptFor", { name: pallet.job.customer.name })} · ${tJobs("noDay")}`
                : `${pallet.job.customer.name} · ${t("leaves", { day: short(pallet.job.deliveryOn) })}`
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
    (pallet && isSame(corrections.failure?.pallet, pallet)
      ? corrections.failure?.message
      : undefined) ??
    report.failure?.message ??
    (goesTo && noSignal
      ? keptText("moves", {
          pallet: pallet?.code ?? "",
          spot: goesTo.code ?? keptText("aSpot"),
        })
      : undefined) ??
    (isLate ? tooLate : undefined) ??
    (held && whyNot(held)) ??
    null;

  /** Nothing to store: what is so, and the next pallet that waits. */
  const done = (title: string | undefined, more?: ReactNode) => (
    <>
      {header}
      <div className="grid justify-items-center gap-3 text-center">
        {title ? <p className="text-xl font-semibold">{title}</p> : null}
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
    // The spot and the floor stay where they were, and the pallet goes there.
    return done(
      undoId ? undefined : t("standsIn", { pallet: pallet.code }),
      <>
        <div className="flex w-full items-center justify-between gap-3 text-left">
          <Aim code={pallet.place?.code ?? "?"} />
          {undoId ? (
            <CircleCheck
              aria-hidden="true"
              className="stored-tick size-11 shrink-0 text-success"
            />
          ) : null}
        </div>
        {plan && page.row ? (
          <FloorPicture
            map={plan}
            row={page.row.name}
            spot={floor}
            stands
            arrives={stored === pallet.id}
            paint={paintOf(pallet.job?.customer ?? null)}
          />
        ) : null}
        {undoId ? <p className="text-xl font-semibold">{t("stored")}</p> : null}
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

  if (height.asks)
    return (
      <>
        {header}
        {hold}
        {height.pole}
        <StickyActionBar placement="responsive">
          <ErrorNotice
            message={
              height.failure ?? (noSignal ? keptText("needsSignal") : null)
            }
          />
          {nextButton(false)}
        </StickyActionBar>
      </>
    );

  if (other && shown)
    return (
      <OtherLabel
        header={header}
        shown={shown.code}
        scanned={other.code ?? keptText("aSpot")}
        asking={Boolean(asksOther) && otherAnswer === undefined}
        blocks={otherSpot?.blocks ?? 0}
        refused={
          otherSpot?.refused
            ? errorText(otherSpot.refused.code, otherSpot.refused.values)
            : null
        }
        mustScan={mustScan}
        onUse={() =>
          // Once the question is out of the address: Back would take the mark
          // of the write instead, and leave the question there. The scanned
          // label is read, so it can be stored there.
          wrongStep.complete(() => {
            if (other.id) choose(other.id);
            store(other, "SCAN");
          })
        }
        onKeep={wrongStep.back}
      />
    );

  if (taken && shown && building)
    return (
      <TakenSpot
        header={header}
        spot={taken.code}
        problem={report.failure?.message ?? null}
        busy={report.busy}
        onReport={() => {
          // It was filled or closed since: that is known, and the page has
          // another one already.
          if (taken.id !== shown.id) return askStep.back();
          report.run(
            {
              warehouseId,
              buildingId: building.id,
              locationId: taken.id,
              reason: "WRONG_SPOT",
            },
            () => {
              report.complete(() => {
                askStep.back();
                skipFrom(taken.id);
              });
            },
          );
        }}
      />
    );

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
        {place.notice ? (
          <p role="alert" className="text-center font-semibold text-warning">
            {place.notice}
          </p>
        ) : null}
        {waits && shown && suggestion.found?.ownFull && pallet.job ? (
          <p className="text-center text-sm text-warning">
            {t("ownFull", { customer: pallet.job.customer.name })}
          </p>
        ) : null}
        {place.elsewhere ? (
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
          <SpotToGo
            page={page}
            pallet={pallet}
            place={place}
            shown={shown}
            floor={floor}
            busy={busy}
            stale={stale}
            noSignal={noSignal}
            mayCount={mayCount && mayStore}
            onCount={() => {
              setCounting(true);
              countStep.enter();
            }}
            height={height.change}
            sticker={
              changed ? (
                <PrintStickerButton
                  warehouseId={warehouseId}
                  palletId={pallet.id}
                />
              ) : null
            }
            onTaken={() => {
              setTaken(shown);
              askStep.enter();
            }}
            label={
              mustScan && mayStore ? (
                <div className="max-w-72">
                  <ScanField
                    label={t("label")}
                    hint={t("cameraHint")}
                    disabled={busy}
                    onCode={read}
                  />
                </div>
              ) : null
            }
          />
        ) : none ? (
          <div className="grid justify-items-center gap-2 text-center">
            <p className="text-lg">
              {none === "FULL"
                ? t("full", { building: building?.code ?? "" })
                : t(none === "BLOCKS" ? "allBlock" : "search")}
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
            <Button variant="ghost" onClick={place.askAgain}>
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
              {t(mustScan ? "scanLabel" : place.blocks ? "anyway" : "here")}
            </Button>
          )}
        </div>
      </StickyActionBar>
    </>
  );
}
