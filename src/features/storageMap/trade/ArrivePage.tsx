"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import type { RefValue } from "@/lib/convex/clientRef";
import { Notice } from "@/components/ui/Notice";
import { useQuery } from "@/lib/convex/react";
import { transferRefs } from "@/lib/convex/stockApi";
import { useStockTexts } from "../data/useStockTexts";
import { useDesk, useMapLayer } from "../desk/DeskContext";
import { PanelPage } from "../desk/PanelPage";
import { Choices } from "../parts/Choices";
import { Group } from "../parts/Group";
import { ScanField, type ScanAnswer } from "../parts/ScanField";
import { TaskFailure, TaskFoot } from "../parts/TaskFoot";
import { TickRow } from "../parts/TickRow";
import { useReadsCodes } from "../parts/useReadsCodes";
import { useRights } from "../parts/useRights";
import { useStockTask } from "../parts/useStockTask";
import { useWords } from "../parts/useWords";
import { COMING_IN } from "../parts/address";
import { TextLine } from "../parts/fields";
import { MOST_AT_ONCE } from "../parts/inParts";
import { OneRecord } from "../parts/OneRecord";
import { MayDo } from "./records";
import { palletIn } from "./scanned";
import { useHeld } from "../parts/useHeld";

type Transfer = NonNullable<
  RefValue<typeof transferRefs.coming>
>["items"][number];

/** Pallets of another building are here: which ones, and what of the others. */
export function ArrivePage({ id }: { readonly id: string | undefined }) {
  const t = useTranslations("StockTrade.arrive");
  return (
    <MayDo right="handleGoods" title={t("title")} parent={COMING_IN}>
      <Arriving key={id} id={id} />
    </MayDo>
  );
}

function Arriving({ id }: { readonly id: string | undefined }) {
  const t = useTranslations("StockTrade.arrive");
  const { errorText } = useStockTexts();
  const { warehouseId, building } = useDesk();
  /** Null: nobody ticked or scanned anything, so all of them are here. */
  const [here, setHere] = useState<ReadonlySet<string> | null>(null);
  const [lost, setLost] = useState(false);
  const [reason, setReason] = useState("");
  const task = useStockTask(transferRefs.arrive, {
    dirty: here !== null,
    reset: () => {
      setHere(null);
      setLost(false);
      setReason("");
    },
  });
  // What has arrived leaves this list, and the page closes a moment later.
  const coming = useHeld(
    useQuery(transferRefs.coming, { warehouseId, buildingId: building.id }),
    task.busy,
  );
  return (
    <OneRecord
      outcome={
        coming?.ok
          ? {
              ok: true,
              requestId: coming.requestId,
              value: coming.value?.items.find((one) => one.id === id) ?? null,
            }
          : coming
      }
      title={t("title")}
      gone={errorText("TRANSFER_NOT_FOUND")}
      parent={COMING_IN}
    >
      {(transfer) => (
        <ArriveForm
          transfer={transfer}
          task={task}
          here={here}
          setHere={(next) => {
            setHere(next);
            task.clear();
          }}
          lost={lost}
          setLost={setLost}
          reason={reason}
          setReason={setReason}
        />
      )}
    </OneRecord>
  );
}

function ArriveForm({
  transfer,
  task,
  here,
  setHere,
  lost,
  setLost,
  reason,
  setReason,
}: {
  readonly transfer: Transfer;
  readonly task: ReturnType<typeof useStockTask<typeof transferRefs.arrive>>;
  readonly here: ReadonlySet<string> | null;
  readonly setHere: (here: ReadonlySet<string>) => void;
  readonly lost: boolean;
  readonly setLost: (lost: boolean) => void;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
}) {
  const t = useTranslations("StockTrade.arrive");
  const words = useWords();
  const { errorText } = useStockTexts();
  const { warehouseId, back } = useDesk();
  const { approve } = useRights();
  const [tried, setTried] = useState(false);
  const { pallets } = transfer;
  const isHere = (palletId: string) => here?.has(palletId) ?? true;
  const arrived = pallets.filter((pallet) => isHere(pallet.id));
  const missing = pallets.length - arrived.length;
  const nothing = arrived.length === 0 && !lost;

  const tick = (palletId: string, on: boolean) => {
    const next = new Set<string>(here ?? pallets.map(({ id }) => id));
    if (on) next.add(palletId);
    else next.delete(palletId);
    setHere(next);
  };
  const readLabel = (text: string): ScanAnswer => {
    const pallet = palletIn(pallets, text);
    if (!pallet) return { text: t("notInIt", { code: text }), refused: true };
    // Who scans, scans every pallet: the first label unticks the others.
    const next = new Set(here).add(pallet.id);
    setHere(next);
    return {
      text: t("scanned", {
        pallet: pallet.code,
        count: next.size,
        total: pallets.length,
      }),
    };
  };
  const onCode = useReadsCodes(readLabel);
  useMapLayer(useMemo(() => ({ onCode }), [onCode]));
  function confirm() {
    setTried(true);
    if (nothing) return;
    const note = reason.trim();
    task.send(
      {
        warehouseId,
        transferId: transfer.id,
        palletIds: arrived.map(({ id }) => id),
        lost: lost && missing > 0,
        ...(lost && missing > 0 && note ? { reason: note } : {}),
      },
      arrived.length
        ? t("arrived", {
            count: arrived.length,
            building: transfer.from.name,
          })
        : t("bookedLost", { count: missing }),
      () => back(COMING_IN),
    );
  }
  return (
    <PanelPage
      title={t("from", { building: transfer.from.name })}
      facts={words.line(
        t("sentBy", {
          when: words.moment(transfer.sentAt),
          name: transfer.by.name,
        }),
        transfer.reference ?? transfer.number,
      )}
      parent={COMING_IN}
      onSubmit={confirm}
      foot={
        <TaskFoot
          task={task}
          danger={arrived.length === 0 && lost}
          label={
            arrived.length === 0 && lost
              ? t("bookLost", { count: missing })
              : t("confirm", { count: arrived.length })
          }
        />
      }
    >
      <ScanField
        label={t("scan")}
        hint={t("scanHint")}
        onCode={readLabel}
        keepOpen
      />
      <Group
        title={t("pallets")}
        meta={t("ticked", { count: arrived.length, total: pallets.length })}
        items={pallets}
        keyOf={(pallet) => pallet.id}
        first={MOST_AT_ONCE}
      >
        {(pallet) => (
          <TickRow
            title={pallet.code}
            facts={words.line(
              pallet.product.name,
              pallet.lot,
              pallet.expiresOn &&
                t("expires", { day: words.day(pallet.expiresOn) }),
            )}
            value={words.pieces(pallet.pieces, pallet.product.productId)}
            checked={isHere(pallet.id)}
            onCheckedChange={(on) => tick(pallet.id, on)}
          />
        )}
      </Group>
      {missing ? (
        <>
          {approve ? (
            <Choices
              label={t("missing", { count: missing })}
              value={lost ? "lost" : "way"}
              options={[
                { value: "way", label: t("onTheWay"), help: t("onTheWayHelp") },
                { value: "lost", label: t("lost"), help: t("lostHelp") },
              ]}
              onValueChange={(next) => setLost(next === "lost")}
            />
          ) : (
            <Notice
              title={t("missing", { count: missing })}
              body={t("onTheWayHelp")}
            />
          )}
          {lost ? (
            <TextLine
              label={t("reason")}
              value={reason}
              onValueChange={setReason}
              maxLength={200}
              error={task.errorOf("reason")}
            />
          ) : null}
        </>
      ) : null}
      {tried && nothing ? (
        <p role="alert" className="text-sm text-danger">
          {errorText("NOTHING_TICKED")}
        </p>
      ) : null}
      <TaskFailure task={task} />
    </PanelPage>
  );
}
