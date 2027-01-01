"use client";

import {
  ClipboardList,
  PackagePlus,
  Printer,
  PrinterCheck,
  Tag,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { StickyActionBar } from "@/components/ui/StickyActionBar";
import { NumberBox, useStockCommand, valueOf } from "@/features/storageKit";
import { useBusinessDate } from "@/hooks/useBusinessClock";
import { useCan } from "@/hooks/useCan";
import { useWorkflowStep } from "@/hooks/useWorkflowStep";
import { useQuery } from "@/lib/convex/react";
import {
  packingRefs,
  packJobRefs,
  stockBoardRefs,
  type JobPallet,
  type PackBay,
  type StockBuilding,
} from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { countsWhole } from "../../../convex/model/stock/amounts";
import type { NextChoice } from "../../../convex/model/stock/nextSigns";
import {
  isLate,
  packedOf,
  toMakeOf,
} from "../../../convex/model/stock/packJobs";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { AllPacked, JobProgress } from "./AllPacked";
import { BayChooser } from "./BayChooser";
import { CustomerSign } from "./CustomerSign";
import { NextButton, NextQuestion } from "./NextSign";
import { PackHeader } from "./PackHeader";
import type { PackChoice } from "./packMemory";
import { PackQuestion } from "./PackQuestion";
import { PalletPicture } from "./PalletPicture";
import { readPrintAtOnce, writePrintAtOnce } from "./printMemory";
import { AnotherJob, JobsOnIt, TotalOnIt, WhichJob } from "./SharedPallet";
import { StickerScreen } from "./StickerScreen";
import { useDayWords } from "./useDayWords";
import { useOtherJobs } from "./useOtherJobs";
import { useBayChoice } from "./useStationPrint";
import { WhereYouPack } from "./WhereYouPack";

/** Enough to find the last pallet that was not undone. */
const LATEST = 5;

interface PackingBayProps {
  readonly warehouseId: string;
  readonly jobId: string;
  /** This person just added it from a photo. */
  readonly added?: boolean;
  readonly buildingId: string | null;
  readonly remember: (change: Partial<PackChoice>) => void;
  /** The device does not open with this job any more. */
  readonly forget: (jobId: string) => void;
  readonly onOtherJob: () => void;
  /** To print the sticker of any pallet again. */
  readonly onFind: () => void;
}

/** One job at the bay. It is read again whenever a pallet of it changes. */
export function PackingBay({ warehouseId, jobId, ...rest }: PackingBayProps) {
  const t = useTranslations("PalletsFloor.pack");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const { remember, forget, onOtherJob } = rest;
  const answer = useQuery(packingRefs.bay, {
    warehouseId,
    jobId,
    limit: LATEST,
  });
  const buildings = valueOf(
    useQuery(stockBoardRefs.buildings, { warehouseId }),
  );
  // Known before the first Full, which may send a sticker to a bay's station.
  const { loaded } = useBayChoice(warehouseId);
  const page = answer?.ok ? answer.value : undefined;
  const goesOn =
    page === undefined
      ? undefined
      : page?.job.status === "OPEN" &&
        toMakeOf(page.job) > 0 &&
        // Waiting for the office: nothing to open the phone with.
        Boolean(page.job.product.productId);
  useEffect(() => {
    if (goesOn) remember({ jobId });
    // One that is packed, closed or gone is not chosen again tomorrow.
    else if (goesOn === false) forget(jobId);
  }, [goesOn, jobId, remember, forget]);
  if (answer && !answer.ok)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: answer.requestId }}
        />
      </>
    );
  if (
    page === undefined ||
    buildings === undefined ||
    today === undefined ||
    !loaded
  )
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      </>
    );
  if (page === null)
    return (
      <>
        <PackHeader title={t("title")} />
        <Notice title={t("gone")} />
        <OtherJob onOtherJob={onOtherJob} />
      </>
    );
  return (
    <Packing
      warehouseId={warehouseId}
      page={page}
      buildings={buildings}
      today={today}
      {...rest}
    />
  );
}

/** A question, with the job and the number as they were at that tap. */
interface Question {
  readonly ask: "less" | "over";
  readonly about: string;
  readonly pieces: number;
  /** Fewer than usual, or more than was ordered. */
  readonly by: number;
  readonly packed: number;
  readonly ordered: number;
}
/** What is packed with one tap. */
interface Amounts {
  readonly pieces: number;
  readonly over?: number;
  readonly spare?: number;
  readonly last?: { readonly packed: number; readonly ordered: number };
  readonly next?: NextChoice;
}
/** What the screen shows in place of the number and Full. */
type Stage =
  | Question
  /** What comes next for it, asked at Full where that is a must. */
  | { readonly choose: Amounts; readonly about: string }
  /** Somebody changes what comes next, before Full. */
  | { readonly choosing: true }
  /** One more pallet for a job that has enough. */
  | { readonly extra: true }
  /** Another job for the same pallet. */
  | { readonly another: true }
  | { readonly palletIds: readonly string[]; readonly fresh?: boolean };
type Note = "chooseBuilding" | "enterPieces" | "jobChanged";

function Packing({
  warehouseId,
  page,
  buildings,
  today,
  buildingId,
  remember,
  forget,
  onOtherJob,
  onFind,
  added,
}: Omit<PackingBayProps, "jobId"> & {
  readonly page: PackBay;
  readonly buildings: readonly StockBuilding[];
  readonly today: string;
}) {
  const { job, items } = page;
  const t = useTranslations("PalletsFloor.pack");
  const tFind = useTranslations("PalletsFloor.find");
  const tShared = useTranslations("PalletsFloor.shared");
  const mayPack = useCan("stock", "handleGoods");
  const mayFinish = useCan("stock", "planWork");
  const full = useStockCommand(packingRefs.full);
  const at = useBayChoice(warehouseId);
  // Held here: the job closes before the answer is back.
  const undo = useStockCommand(packJobRefs.takeBack);
  const [takenBack, setTakenBack] = useState(false);
  // Undefined until somebody sets another number than the usual one.
  const [typed, setTyped] = useState<number | null>();
  const [note, setNote] = useState<Note | null>(null);
  const [next, setNext] = useState<NextChoice>("READY");
  const { signs, must } = page.next;
  // A machine that was switched off meanwhile is not sent.
  const nextSign = next !== "READY" && signs.includes(next) ? next : "READY";
  const [stage, setStage] = useState<Stage | null>(null);
  const { unit } = job.product;
  const isOpen = job.status === "OPEN";
  const packed = packedOf(job);
  const toMake = toMakeOf(job);
  const usual = Math.min(job.perPallet, toMake || job.perPallet);
  const pieces = typed === undefined ? usual : typed;
  const others = useOtherJobs(page, pieces);
  const shares = others.jobs.length > 0;
  const building =
    buildings.length === 1
      ? buildings[0]
      : buildings.find(({ id }) => id === buildingId);

  // Another phone or the office can change the job while a question is open.
  // Then it is another question, so this one is taken back. While the answer
  // is on its way, such a change is most likely the answer itself.
  const about = [job.status, job.ordered, packed, job.perPallet].join();
  const expired =
    stage !== null &&
    !full.busy &&
    ("about" in stage
      ? stage.about !== about
      : "another" in stage
        ? !others.free.length
        : "extra" in stage && !(isOpen && toMake === 0));
  const question = stage && "ask" in stage && !expired ? stage : undefined;
  const step = useWorkflowStep(
    "packed",
    "pallet-packing",
    stage !== null,
    () => {
      full.clear();
      setStage(null);
    },
  );
  useEffect(() => {
    if (expired) step.back();
  });
  if (expired && !step.active) {
    // It has left the address by now, and then it leaves the screen.
    if ("about" in stage) setNote("jobChanged");
    setStage(null);
  }

  const show = (to: Stage) => {
    setStage(to);
    step.enter();
  };
  // The list comes after the job, not after a question about it.
  const leave = () =>
    step.complete(() => {
      forget(job.id);
      onOtherJob();
    });
  const pack = (amounts: Amounts) => {
    if (!building) return;
    if (must && signs.length && !amounts.next) {
      full.clear();
      setStage({ choose: amounts, about });
      if (!step.active) step.enter();
      return;
    }
    full.run(
      {
        warehouseId,
        jobId: job.id,
        buildingId: building.id,
        ...(at.bay ? { bay: at.bay.id } : {}),
        ...(at.station ? { printAt: at.station.id } : {}),
        ...(signs.length && !must ? { next: nextSign } : {}),
        ...amounts,
        ...(shares
          ? {
              also: others.jobs.map(({ id, pieces: some }) => ({
                jobId: id,
                pieces: some ?? 0,
              })),
            }
          : {}),
      },
      ({ palletIds = [] }) => {
        setTyped(undefined);
        setNext("READY");
        others.clear();
        setStage({ palletIds, fresh: true });
        // After a question the step is there already, and it stays.
        if (!step.active) full.complete(step.enter);
      },
    );
  };
  const tapFull = () => {
    full.clear();
    const some = pieces && others.jobs.every((one) => one.pieces);
    setNote(building ? (some ? null : "enterPieces") : "chooseBuilding");
    if (!building || !pieces || !others.ready) return;
    // Each number says itself how many of its job are still to be made.
    if (shares && pieces > toMake) return;
    const asked = { about, pieces, packed, ordered: job.ordered };
    const more = roundPieces(pieces - toMake);
    if (more > 0) show({ ...asked, ask: "over", by: more });
    else if (pieces < usual)
      show({ ...asked, ask: "less", by: roundPieces(usual - pieces) });
    else pack({ pieces });
  };

  const header = (tools: ReactNode) => (
    <JobHeader job={job} today={today}>
      {tools}
    </JobHeader>
  );
  if (stage && "palletIds" in stage)
    return (
      <>
        {header(null)}
        <StickerScreen
          warehouseId={warehouseId}
          palletIds={stage.palletIds}
          fresh={stage.fresh}
          // Leaving is a step back, so it waits until the step is there.
          busy={!step.active}
          onNext={step.back}
        />
      </>
    );
  if (stage && "another" in stage && !expired)
    return (
      <>
        {header(null)}
        <WhichJob
          matches={others.free}
          unit={unit}
          busy={!step.active}
          onChoose={(match) => step.complete(() => others.add(match))}
        />
      </>
    );
  if (stage && "choose" in stage && !expired)
    return (
      <>
        {header(null)}
        <NextQuestion
          signs={signs}
          disabled={full.busy || !step.active}
          onChoose={(to) => pack({ ...stage.choose, next: to })}
        >
          <ErrorNotice message={full.failure?.message ?? null} />
        </NextQuestion>
      </>
    );
  if (stage && "choosing" in stage)
    return (
      <>
        {header(null)}
        <NextQuestion
          signs={signs}
          chosen={nextSign}
          disabled={!step.active}
          onChoose={(to) => step.complete(() => setNext(to))}
        />
      </>
    );
  const undoAdd =
    added && mayPack && isOpen && !job.started ? (
      <AddedUndo
        number={job.number}
        busy={undo.busy}
        failed={undo.failure?.message}
        onUndo={() =>
          undo.run({ warehouseId, jobId: job.id, rev: job.rev }, () =>
            setTakenBack(true),
          )
        }
      />
    ) : null;
  const findButton = (
    <IconButton label={tFind("open")} onClick={onFind}>
      <Printer aria-hidden="true" />
    </IconButton>
  );
  if (!isOpen)
    return (
      <>
        {header(findButton)}
        <Notice
          title={
            takenBack ? t("takenBack", { number: job.number }) : t("closed")
          }
        />
        <OtherJob onOtherJob={leave} />
      </>
    );
  // A job from a photo can wait for the office to choose its product.
  if (!job.product.productId)
    return (
      <>
        {header(findButton)}
        <Notice tone="warning" title={t("needsProduct")} />
        <OtherJob onOtherJob={leave}>{undoAdd}</OtherJob>
      </>
    );
  const last = items.find(({ ended }) => ended !== "UNDONE");
  const showLast = (pallet: JobPallet) => show({ palletIds: [pallet.id] });
  const { failure } = full;
  const failed =
    failure?.code === "LOT_NEEDED"
      ? t("lotNeeded")
      : (failure?.message ?? null);
  if (toMake === 0 && !full.busy && (stage === null || expired))
    return (
      <>
        {header(findButton)}
        <AllPacked job={job} last={last} onLast={showLast} />
        <StickyActionBar placement="responsive">
          <ErrorNotice message={failed} />
          <div className="grid gap-2">
            <Button className="h-14 text-lg" onClick={leave}>
              {t("chooseJob")}
            </Button>
            {mayPack ? (
              <Button
                variant="ghost"
                size="sm"
                className="justify-self-center"
                disabled={expired}
                onClick={() => {
                  setNote(null);
                  others.clear();
                  show({ extra: true });
                }}
              >
                <PackagePlus aria-hidden="true" />
                {t("oneMore")}
              </Button>
            ) : null}
          </div>
        </StickyActionBar>
      </>
    );
  const fixed = question !== undefined || expired || full.busy;
  const least = countsWhole(unit) ? 1 : 0.001;
  const setAmount = (set: () => void) => {
    full.clear();
    setNote(null);
    set();
  };
  const missing = (amount: number | null) =>
    note === "enterPieces" && !amount ? t(note) : undefined;
  return (
    <>
      {header(
        <>
          {findButton}
          <IconButton label={t("otherJob")} onClick={leave}>
            <ClipboardList aria-hidden="true" />
          </IconButton>
        </>,
      )}
      <div className="grid justify-items-center gap-3">
        <PalletPicture
          full={others.total / job.perPallet}
          others={others.jobs.map((one) => (one.pieces ?? 0) / job.perPallet)}
          place={building?.code}
        />
        {buildings.length > 1 && mayPack ? (
          <WhereYouPack
            buildings={buildings}
            building={building}
            missing={note === "chooseBuilding"}
            disabled={fixed}
            onChoose={(next) => {
              setNote(null);
              remember({ buildingId: next });
            }}
          />
        ) : null}
        {mayPack ? (
          <BayChooser
            bays={at.bays}
            choice={at.choice}
            station={at.station}
            disabled={fixed}
            onChoose={at.choose}
          />
        ) : null}
        {!mayPack ? null : shares ? (
          <>
            <TotalOnIt label={t("pieces")} pieces={others.total} unit={unit} />
            <JobsOnIt
              jobs={[
                {
                  ...{ id: job.id, number: job.number, pieces },
                  ...{ min: least, max: toMake, error: missing(pieces) },
                },
                ...others.jobs.map(({ toMake: most, ...one }) => ({
                  ...one,
                  min: least,
                  max: most ?? one.pieces ?? least,
                  error:
                    most === null && !full.busy
                      ? tShared("notAnyMore", { job: one.number })
                      : missing(one.pieces),
                })),
              ]}
              unit={unit}
              disabled={fixed}
              onChange={(id, next) =>
                setAmount(() =>
                  id === job.id ? setTyped(next) : others.set(id, next),
                )
              }
              onRemove={(id) => setAmount(() => others.remove(id))}
            />
          </>
        ) : (
          <NumberBox
            big
            steps
            className="w-full max-w-72 text-center"
            label={t("pieces")}
            unit={unit}
            whole={countsWhole(unit)}
            min={least}
            value={pieces}
            error={missing(pieces)}
            disabled={fixed}
            onChange={(next) => setAmount(() => setTyped(next))}
          />
        )}
        {mayPack && signs.length && !must ? (
          <NextButton
            next={nextSign}
            disabled={fixed}
            onOpen={() => show({ choosing: true })}
          />
        ) : null}
        {mayPack && others.free.length ? (
          <AnotherJob disabled={fixed} onOpen={() => show({ another: true })} />
        ) : null}
        <div className="grid justify-items-center gap-1">
          <JobProgress job={job} />
          <div className="flex flex-wrap items-center justify-center gap-x-2">
            {last ? (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t("last", { pallet: last.code })}
                disabled={fixed}
                onClick={() => showLast(last)}
              >
                <Tag aria-hidden="true" />
                {last.code}
              </Button>
            ) : null}
            {mayPack ? <PrintAtOnce /> : null}
          </div>
        </div>
      </div>
      <StickyActionBar placement="responsive">
        {undoAdd}
        <ErrorNotice
          message={note && note !== "enterPieces" ? t(note) : failed}
        />
        {!mayPack ? (
          <p className="text-center text-sm text-muted">{t("mayNotPack")}</p>
        ) : question ? (
          <Asked
            question={question}
            customer={job.customer.name}
            mayFinish={mayFinish}
            busy={full.busy}
            onBack={step.back}
            onAnswer={pack}
          />
        ) : (
          <Button
            className="h-14 w-full text-lg"
            pending={full.busy}
            disabled={expired || others.jobs.some((one) => one.toMake === null)}
            onClick={tapFull}
          >
            {t("full")}
          </Button>
        )}
      </StickyActionBar>
    </>
  );
}

/**
 * For the computer at the bay that prints without asking: it is switched on
 * here, before the first Full. It stays on this device.
 */
function PrintAtOnce() {
  const t = useTranslations("PalletsFloor.pack");
  const [on, setOn] = useState(readPrintAtOnce);
  const Icon = on ? PrinterCheck : Printer;
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={on}
      className={on ? "text-success" : "text-muted"}
      onClick={() => {
        writePrintAtOnce(!on);
        setOn(!on);
      }}
    >
      <Icon aria-hidden="true" />
      {t(on ? "atOnce" : "notAtOnce")}
    </Button>
  );
}

/** Says what is unusual about the number, and what can be done with it. */
function Asked({
  question: { ask, pieces, by, packed, ordered },
  customer,
  mayFinish,
  onAnswer,
  ...rest
}: {
  readonly question: Question;
  readonly customer: string;
  /** Only who plans the work can say that a job is done. */
  readonly mayFinish: boolean;
  readonly busy: boolean;
  readonly onBack: () => void;
  readonly onAnswer: (amounts: Amounts) => void;
}) {
  const t = useTranslations("PalletsFloor.pack");
  if (ask === "less") {
    const total = roundPieces(packed + pieces);
    return (
      <PackQuestion
        {...rest}
        title={t("less.title", { fewer: by })}
        text={t("less.ask")}
        answers={[
          { label: t("less.more"), onChoose: () => onAnswer({ pieces }) },
          ...(mayFinish
            ? [
                {
                  label: t("less.done", { total }),
                  onChoose: () =>
                    onAnswer({ pieces, last: { packed: total, ordered } }),
                },
              ]
            : []),
        ]}
      />
    );
  }
  return (
    <PackQuestion
      {...rest}
      title={t("over.title", { more: by })}
      text={t("over.ask", { customer, ordered })}
      answers={[
        {
          label: t("over.keep", { more: by }),
          onChoose: () =>
            onAnswer({ pieces: roundPieces(pieces - by), spare: by }),
        },
        {
          label: t("over.send", { pieces }),
          onChoose: () => onAnswer({ pieces, over: by }),
        },
      ]}
    />
  );
}

function JobHeader({
  job,
  today,
  children,
}: {
  readonly job: PackBay["job"];
  readonly today: string;
  readonly children: ReactNode;
}) {
  const t = useTranslations("PalletsFloor.jobs");
  const { short } = useDayWords();
  return (
    <PackHeader
      title={job.product.name}
      meta={
        <span>
          {job.customer.name} ·{" "}
          <span className={cn(isLate(job, today) && "font-medium text-danger")}>
            {job.deliveryOn === null ? t("noDay") : short(job.deliveryOn)}
          </span>{" "}
          · {job.number}
        </span>
      }
    >
      <CustomerSign customer={job.customer} size={32} />
      {children}
    </PackHeader>
  );
}

/** The usual Undo, for a job that was added by mistake. */
function AddedUndo({
  number,
  busy,
  failed,
  onUndo,
}: {
  readonly number: string;
  readonly busy: boolean;
  readonly failed: string | undefined;
  readonly onUndo: () => void;
}) {
  const t = useTranslations("PalletsFloor.pack");
  return (
    <div role="status">
      <div className="flex items-center justify-between gap-2 text-sm">
        <p className="min-w-0 wrap-anywhere">{t("added", { number })}</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          pending={busy}
          onClick={onUndo}
        >
          {t("undo")}
        </Button>
      </div>
      <ErrorNotice message={failed ?? null} />
    </div>
  );
}

function OtherJob({
  onOtherJob,
  children,
}: {
  readonly onOtherJob: () => void;
  readonly children?: ReactNode;
}) {
  const t = useTranslations("PalletsFloor.pack");
  return (
    <StickyActionBar placement="responsive">
      {children}
      <Button className="h-14 w-full text-lg" onClick={onOtherJob}>
        {t("chooseJob")}
      </Button>
    </StickyActionBar>
  );
}
