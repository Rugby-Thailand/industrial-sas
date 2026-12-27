"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";
import { Sign } from "@/components/signs/Sign";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { RowList } from "@/components/ui/ListRow";
import { Notice } from "@/components/ui/Notice";
import { useQuery } from "@/lib/convex/react";
import { lotRefs, palletRefs, type LotPage } from "@/lib/convex/stockApi";
import { TextLine, useStockTexts } from "@/features/storageKit";
import type { BoardPallet } from "../../../../convex/model/stock/board";
import {
  CANCELLED_BLOCK,
  HOLD_REASONS,
} from "../../../../convex/model/stock/reasons";
import { useDesk } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { HOME } from "../desk/pages";
import { ReasonChoices } from "../parts/ReasonChoices";
import { TaskFoot } from "../parts/TaskFoot";
import { TickRow } from "../parts/TickRow";
import { useWords } from "../parts/useWords";
import { NothingHere } from "./NothingHere";
import { inParts } from "../parts/inParts";
import { lotHere, oneLot } from "../parts/lotHere";
import { NoneTicked, usePicked, usePickedFacts } from "./picked";
import { TaskState, useSaid } from "../parts/TaskParts";
import { useSpotsOnMap } from "./usePallet";
import { useHeldDesk, useParts, type PartsTask } from "../parts/useParts";

/** Pallets stay where they are, and nobody can ship them for now. */
export function HoldPage({
  id,
  tab,
}: {
  readonly id?: string | undefined;
  readonly tab?: string | undefined;
}) {
  return tab === "release" ? (
    <ReleasePicked />
  ) : tab === "lot" && id !== undefined ? (
    <HoldLot lotId={id} />
  ) : (
    <HoldPicked />
  );
}

function HoldPicked() {
  const t = useTranslations("StockPlacing.hold");
  const said = useSaid();
  const { eventText } = useStockTexts();
  const { building, warehouseId } = useDesk();
  const [chosen, setReason] = useState<string | null>(null);
  const reason = chosen ?? HOLD_REASONS[0];
  /** One pallet of the lot that is held as a whole. */
  const [whole, setWhole] = useState<BoardPallet | null>(null);
  const task = useParts(palletRefs.hold, {
    dirty: chosen !== null,
    reset: () => setReason(null),
  });
  const { board, picked } = useHeldDesk(task.busy);
  const ticked = usePicked(board, picked);
  const one = whole ?? oneLot(ticked);
  // The lot as it is now: more of it may come in while somebody types.
  const lot = useMemo(() => (one ? lotHere(board, one) : []), [board, one]);
  const pallets = useMemo(() => {
    if (!whole) return ticked;
    // The first part of a large lot may be done already.
    const left = lot.filter(({ hold }) => !hold || hold !== reason.trim());
    return left.length ? left : lot;
  }, [ticked, whole, lot, reason]);
  useSpotsOnMap(pallets);
  const factsOf = usePickedFacts();
  if (!pallets.length) return <NoneTicked title={t("titleNone")} />;

  // A cancelled block keeps its reason, whatever is chosen here.
  const already = pallets.filter(
    ({ hold }) => hold !== undefined && hold !== CANCELLED_BLOCK,
  ).length;
  return (
    <HoldForm
      title={t("title", { count: pallets.length })}
      facts={factsOf(pallets)}
      count={pallets.length}
      booked={pallets.filter((pallet) => pallet.shipmentId).length}
      already={already ? t("already", { count: already }) : null}
      task={task}
      reason={reason}
      onReasonChange={setReason}
      onSave={(why) =>
        task.run(
          inParts(pallets.map((pallet) => pallet.id)).map((palletIds) => ({
            ids: palletIds,
            content: {
              warehouseId,
              buildingId: building.id,
              palletIds,
              reason: why,
              on: true,
            },
          })),
          eventText({ key: "pallets.held", values: said(pallets) }),
        )
      }
    >
      {one && (whole || lot.length > ticked.length) ? (
        <RowList aria-label={t("lot")}>
          <TickRow
            title={t("wholeLot", { lot: one.lot })}
            facts={t("lotHere", { count: lot.length })}
            checked={whole !== null}
            disabled={task.busy}
            onCheckedChange={(on) => setWhole(on ? one : null)}
          />
        </RowList>
      ) : null}
    </HoldForm>
  );
}

/**
 * A cancelled block may leave again. Whoever says so gives the reason: the
 * history keeps it with their name and the time.
 */
function ReleasePicked() {
  const t = useTranslations("StockPlacing.release");
  const said = useSaid();
  const { errorText, eventText } = useStockTexts();
  const { building, warehouseId } = useDesk();
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const task = useParts(palletRefs.hold, {
    dirty: reason !== "",
    reset: () => setReason(""),
  });
  const { board, picked } = useHeldDesk(task.busy);
  const pallets = usePicked(board, picked);
  useSpotsOnMap(pallets);
  const factsOf = usePickedFacts();
  if (!pallets.length) return <NoneTicked title={t("title")} />;
  const why = reason.trim();
  return (
    <PanelPage
      title={t("title")}
      facts={factsOf(pallets)}
      parent={HOME}
      onSubmit={() => {
        setTried(true);
        if (why)
          task.run(
            inParts(pallets.map(({ id }) => id)).map((palletIds) => ({
              ids: palletIds,
              content: {
                warehouseId,
                buildingId: building.id,
                palletIds,
                reason: why,
                on: false,
              },
            })),
            eventText({ key: "pallets.unheld", values: said(pallets) }),
          );
      }}
      foot={
        <TaskFoot task={task} label={t("save", { count: pallets.length })} />
      }
    >
      <p className="flex items-center gap-2 text-sm text-muted">
        <Sign kind="cancelled" size={28} decorative />
        {t("hint")}
      </p>
      <TextLine
        label={t("reason")}
        value={reason}
        onValueChange={setReason}
        error={
          tried && !why ? errorText("REASON_NEEDED") : task.errorOf("reason")
        }
      />
      <TaskState task={task} />
    </PanelPage>
  );
}

/** The whole lot, from its own page. */
function HoldLot({ lotId }: { readonly lotId: string }) {
  const t = useTranslations("StockPlacing.hold");
  const { warehouseId } = useDesk();
  const answer = useQuery(lotRefs.get, { warehouseId, lotId });
  const title = t("titleLotNone");
  if (!answer?.ok)
    return (
      <PanelPage title={title} parent={{ at: "stock" }}>
        <LedgerPanelStatus
          state={
            answer
              ? { kind: "DENIED", requestId: answer.requestId }
              : { kind: "LOADING" }
          }
        />
      </PanelPage>
    );
  if (!answer.value)
    return (
      <PanelPage title={title} parent={{ at: "stock" }}>
        <NothingHere title={t("lotGone")} way="toStock" />
      </PanelPage>
    );
  return <HoldWhole live={answer.value} />;
}

function HoldWhole({ live }: { readonly live: LotPage }) {
  const t = useTranslations("StockPlacing.hold");
  const words = useWords();
  const { errorText, eventText } = useStockTexts();
  const { building, warehouseId } = useDesk();
  const [chosen, setReason] = useState<string | null>(null);
  const reason = chosen ?? HOLD_REASONS[0];
  const task = useParts(lotRefs.hold, {
    dirty: chosen !== null,
    reset: () => setReason(null),
  });
  // The first part leaves fewer pallets to hold while the next one is sent.
  const [lot, setLot] = useState(live);
  if (!task.busy && lot !== live) setLot(live);
  const here = lot.pallets.filter((one) => one.building?.id === building.id);
  const free = here.filter((pallet) => pallet.hold === null);
  const already = here.length - free.length;
  if (!free.length)
    return (
      <PanelPage title={t("titleLot", { lot: lot.code })} parent={HOME}>
        <NothingHere
          title={errorText("NOTHING_TO_HOLD", { lot: lot.code })}
          way="toStock"
        />
      </PanelPage>
    );
  return (
    <HoldForm
      title={t("titleLot", { lot: lot.code })}
      facts={words.line(lot.product.name, t("lotHere", { count: here.length }))}
      count={free.length}
      booked={free.filter((pallet) => pallet.shipmentId !== null).length}
      already={already ? t("lotAlready", { count: already }) : null}
      task={task}
      reason={reason}
      onReasonChange={setReason}
      onSave={(why) =>
        task.run(
          // The server takes the pallets of a part itself.
          inParts(free.map((pallet) => pallet.id)).map((ids) => ({
            ids,
            content: {
              warehouseId,
              lotId: lot.id,
              buildingId: building.id,
              reason: why,
              on: true,
            },
          })),
          eventText({
            key: "flows.lotHeld",
            values: { pallets: free.length, lot: lot.code },
          }),
        )
      }
    />
  );
}

function HoldForm({
  title,
  facts,
  count,
  booked,
  already,
  task,
  reason,
  onReasonChange,
  onSave,
  children,
}: {
  readonly title: string;
  readonly facts: ReactNode;
  readonly count: number;
  /** Pallets that leave their shipment. */
  readonly booked: number;
  readonly already: string | null;
  readonly task: PartsTask & {
    readonly errorOf: (field: string) => string | undefined;
  };
  readonly reason: string;
  readonly onReasonChange: (reason: string) => void;
  readonly onSave: (reason: string) => void;
  readonly children?: ReactNode;
}) {
  const t = useTranslations("StockPlacing.hold");
  const { errorText } = useStockTexts();
  const [tried, setTried] = useState(false);
  const why = reason.trim();
  return (
    <PanelPage
      title={title}
      facts={facts}
      parent={HOME}
      onSubmit={() => {
        setTried(true);
        if (why) onSave(why);
      }}
      foot={<TaskFoot task={task} label={t("save", { count })} />}
    >
      <p className="text-sm text-muted">{t("hint")}</p>
      {children}
      {booked ? (
        <Notice tone="warning" title={t("booked", { count: booked })} />
      ) : null}
      {already ? <Notice title={already} /> : null}
      <ReasonChoices
        label={t("reason")}
        reasons={HOLD_REASONS}
        typed
        value={reason}
        onValueChange={onReasonChange}
        error={
          tried && !why ? errorText("REASON_NEEDED") : task.errorOf("reason")
        }
      />
      <TaskState task={task} />
    </PanelPage>
  );
}
