"use client";

import { CircleCheck, ClipboardList, Tag } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/WorkspaceProvider";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/IconButton";
import { ErrorNotice, Notice } from "@/components/ui/Notice";
import { SelectControl } from "@/components/ui/SelectControl";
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
  type PackBay,
  type StockBuilding,
} from "@/lib/convex/stockApi";
import { cn } from "@/lib/utils";
import { countsWhole } from "../../../convex/model/stock/amounts";
import {
  isLate,
  packedOf,
  palletsToMake,
  toMakeOf,
} from "../../../convex/model/stock/packJobs";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { CustomerSign } from "./CustomerSign";
import { JobBlocks } from "./JobBlocks";
import { PackHeader } from "./PackHeader";
import type { PackChoice } from "./packMemory";
import { PackQuestion } from "./PackQuestion";
import { PalletPicture } from "./PalletPicture";
import { StickerScreen, type FinishedJob } from "./StickerScreen";
import { useDayWords } from "./useDayWords";

interface PackingBayProps {
  readonly warehouseId: string;
  readonly jobId: string;
  readonly buildingId: string | null;
  readonly remember: (change: Partial<PackChoice>) => void;
  readonly onOtherJob: () => void;
}

/** One job at the bay. It is read again whenever a pallet of it changes. */
export function PackingBay({ warehouseId, jobId, ...rest }: PackingBayProps) {
  const t = useTranslations("PalletsFloor.pack");
  const { organization } = useWorkspace();
  const today = useBusinessDate(organization?.timezone);
  const { remember, onOtherJob } = rest;
  const answer = useQuery(packingRefs.bay, { warehouseId, jobId, limit: 1 });
  const buildings = valueOf(
    useQuery(stockBoardRefs.buildings, { warehouseId }),
  );
  const page = answer?.ok ? answer.value : undefined;
  const open = page === undefined ? undefined : page?.job.status === "OPEN";
  useEffect(() => {
    // A job that is closed by now is not chosen again tomorrow.
    if (open !== undefined) remember({ jobId: open ? jobId : null });
  }, [open, jobId, remember]);
  if (answer && !answer.ok)
    return (
      <>
        <PackHeader title={t("title")} />
        <LedgerPanelStatus
          state={{ kind: "DENIED", requestId: answer.requestId }}
        />
      </>
    );
  if (page === undefined || buildings === undefined || today === undefined)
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

/** What the screen shows in place of the number and Full. */
type Stage =
  | { readonly ask: "less" | "over" }
  | {
      readonly palletIds: readonly string[];
      readonly finished?: FinishedJob;
    };

function Packing({
  warehouseId,
  page: { job, items },
  buildings,
  today,
  buildingId,
  remember,
  onOtherJob,
}: Omit<PackingBayProps, "jobId"> & {
  readonly page: PackBay;
  readonly buildings: readonly StockBuilding[];
  readonly today: string;
}) {
  const t = useTranslations("PalletsFloor.pack");
  const format = useFormatter();
  const mayPack = useCan("stock", "handleGoods");
  const mayFinish = useCan("stock", "planWork");
  const full = useStockCommand(packingRefs.full);
  const finish = useStockCommand(packJobRefs.finish);
  // Undefined until somebody sets another number than the usual one.
  const [typed, setTyped] = useState<number | null>();
  const [noBuilding, setNoBuilding] = useState(false);
  const [stage, setStage] = useState<Stage | null>(null);
  const step = useWorkflowStep("packed", "pallet-packing", stage !== null, () =>
    setStage(null),
  );
  const { unit } = job.product;
  const toMake = toMakeOf(job);
  const usual = Math.min(job.perPallet, toMake || job.perPallet);
  const pieces = typed === undefined ? usual : typed;
  const more = pieces === null ? 0 : roundPieces(pieces - toMake);
  const building =
    buildings.length === 1
      ? buildings[0]
      : buildings.find(({ id }) => id === buildingId);

  const show = (next: Stage) => {
    setStage(next);
    step.enter();
  };
  const pack = (
    amounts: { pieces: number; over?: number; spare?: number },
    enough = false,
  ) => {
    if (!building) return;
    full.run(
      { warehouseId, jobId: job.id, buildingId: building.id, ...amounts },
      ({ palletIds = [] }) => {
        setTyped(undefined);
        setStage({ palletIds });
        full.complete(step.enter);
        if (enough)
          finish.run(
            { warehouseId, jobId: job.id, rev: job.rev, cancel: false },
            ({ rev }) => {
              if (rev !== undefined)
                setStage({
                  palletIds,
                  finished: { jobId: job.id, rev, ordered: job.ordered },
                });
            },
          );
      },
    );
  };
  const tapFull = () => {
    setNoBuilding(!building);
    if (!building || !pieces) return;
    if (more > 0) show({ ask: "over" });
    else if (pieces < usual) show({ ask: "less" });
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
          finished={stage.finished}
          busy={finish.busy}
          problem={finish.failure?.message}
          onNext={() => {
            finish.clear();
            step.back();
          }}
        />
      </>
    );
  if (job.status !== "OPEN")
    return (
      <>
        {header(null)}
        <Notice title={t("closed")} />
        <OtherJob onOtherJob={onOtherJob} />
      </>
    );
  const asked = stage?.ask;
  const [last] = items;
  return (
    <>
      {header(
        <IconButton label={t("otherJob")} onClick={onOtherJob}>
          <ClipboardList aria-hidden="true" />
        </IconButton>,
      )}
      <div className="grid justify-items-center gap-3">
        <PalletPicture
          full={(pieces ?? 0) / job.perPallet}
          place={building?.code}
        />
        {buildings.length > 1 && mayPack ? (
          <div className="w-44">
            <SelectControl
              size="compact"
              label={t("building")}
              value={building?.id ?? ""}
              options={buildings.map(({ id, name }) => ({
                value: id,
                label: name,
              }))}
              placeholder={t("chooseBuilding")}
              emptyLabel={t("chooseBuilding")}
              invalid={noBuilding}
              disabled={asked !== undefined}
              onValueChange={(next) => {
                setNoBuilding(false);
                remember({ buildingId: next });
              }}
            />
          </div>
        ) : null}
        {mayPack ? (
          <NumberBox
            big
            steps
            className="w-full max-w-72"
            label={t("pieces")}
            unit={unit}
            whole={countsWhole(unit)}
            min={countsWhole(unit) ? 1 : 0.001}
            value={pieces}
            disabled={asked !== undefined || full.busy}
            onChange={(next) => {
              full.clear();
              setTyped(next);
            }}
          />
        ) : null}
        <div className="grid justify-items-center gap-1">
          <JobBlocks
            counts={{
              left: job.palletsLeft,
              here: job.palletsHere,
              make: palletsToMake(job),
            }}
            className="justify-center"
          />
          <p
            className={cn(
              "inline-flex items-center gap-1 text-sm tabular-nums",
              toMake ? "text-muted" : "font-medium text-success",
            )}
          >
            {toMake ? null : (
              <CircleCheck aria-hidden="true" className="size-4" />
            )}
            {t(toMake ? "packedOf" : "allPacked", {
              packed: format.number(packedOf(job)),
              ordered: format.number(job.ordered),
            })}
          </p>
          {last && last.ended !== "UNDONE" ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("last", { pallet: last.code })}
              onClick={() => show({ palletIds: [last.id] })}
            >
              <Tag aria-hidden="true" />
              {last.code}
            </Button>
          ) : null}
        </div>
      </div>
      <StickyActionBar placement="responsive">
        <ErrorNotice
          message={
            noBuilding ? t("chooseBuilding") : (full.failure?.message ?? null)
          }
        />
        {!mayPack ? (
          <p className="text-center text-sm text-muted">{t("mayNotPack")}</p>
        ) : asked === "less" ? (
          <PackQuestion
            title={t("less.title", { fewer: roundPieces(usual - pieces!) })}
            text={t("less.ask")}
            busy={full.busy}
            onBack={step.back}
            answers={[
              {
                label: t("less.more"),
                onChoose: () => pack({ pieces: pieces! }),
              },
              ...(mayFinish
                ? [
                    {
                      label: t("less.done", {
                        total: roundPieces(packedOf(job) + pieces!),
                      }),
                      onChoose: () => pack({ pieces: pieces! }, true),
                    },
                  ]
                : []),
            ]}
          />
        ) : asked === "over" ? (
          <PackQuestion
            title={t("over.title", { more })}
            text={t("over.ask", {
              customer: job.customer.name,
              ordered: job.ordered,
            })}
            busy={full.busy}
            onBack={step.back}
            answers={[
              {
                label: t("over.keep", { more }),
                onChoose: () =>
                  pack({ pieces: roundPieces(pieces! - more), spare: more }),
              },
              {
                label: t("over.send", { pieces: pieces! }),
                onChoose: () => pack({ pieces: pieces!, over: more }),
              },
            ]}
          />
        ) : (
          <div className="grid gap-2">
            {toMake ? null : (
              <Button className="h-14 text-lg" onClick={onOtherJob}>
                {t("chooseJob")}
              </Button>
            )}
            <Button
              className="h-14 text-lg"
              variant={toMake ? "default" : "outline"}
              pending={full.busy}
              onClick={tapFull}
            >
              {t("full")}
            </Button>
          </div>
        )}
      </StickyActionBar>
    </>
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
  const { short } = useDayWords();
  return (
    <PackHeader
      title={job.product.name}
      meta={
        <span>
          {job.customer.name} ·{" "}
          <span className={cn(isLate(job, today) && "font-medium text-danger")}>
            {short(job.deliveryOn)}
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

function OtherJob({ onOtherJob }: { readonly onOtherJob: () => void }) {
  const t = useTranslations("PalletsFloor.pack");
  return (
    <StickyActionBar placement="responsive">
      <Button className="h-14 w-full text-lg" onClick={onOtherJob}>
        {t("chooseJob")}
      </Button>
    </StickyActionBar>
  );
}
