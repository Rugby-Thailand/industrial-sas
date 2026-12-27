"use client";

import { Printer, RotateCcw, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LedgerPanelStatus } from "@/components/system/LedgerPanelStatus";
import { QueryGate } from "@/components/system/QueryGate";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconButton } from "@/components/ui/IconButton";
import { Notice } from "@/components/ui/Notice";
import { PageContainer } from "@/components/ui/PageContainer";
import { PageHeader } from "@/components/ui/PageHeader";
import { SelectControl } from "@/components/ui/SelectControl";
import { useCan } from "@/hooks/useCan";
import { useBrowserQuery } from "@/hooks/useBrowserQuery";
import { updateBrowserQuery } from "@/lib/browser/history";
import { useMutation, useQuery } from "@/lib/convex/react";
import { packingRefs, printRefs, type PrintList } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { BEAT_MS } from "../../../convex/model/stock/prints";
import { deviceMemory } from "./deviceMemory";
import { StickerPrint } from "./StickerPrint";
import { useBayChoice } from "./useStationPrint";

/**
 * The bay this computer prints for. Not the bay a phone is at: the same
 * browser may have both open. The address says it first.
 */
const stationMemory = deviceMemory("station", ["bayId"]);

/** The page that stays open on the computer of a bay and prints what arrives. */
export function PrintStation() {
  const t = useTranslations("PalletsFloor.station");
  return (
    <PageContainer size="compact">
      <QueryGate scope="WAREHOUSE" loadingLabel={t("loading")}>
        {(warehouseId) => (
          <Station key={warehouseId} warehouseId={warehouseId} />
        )}
      </QueryGate>
    </PageContainer>
  );
}

function Station({ warehouseId }: { readonly warehouseId: string }) {
  const t = useTranslations("PalletsFloor.station");
  const mayPrint = useCan("stock", "handleGoods");
  const { search } = useBrowserQuery();
  const asked = new URLSearchParams(search).get("bay");
  const { loaded, bays, choice } = useBayChoice(warehouseId);
  const [kept] = useState(() => stationMemory.read(warehouseId).bayId);
  const bay =
    bays.find(({ id }) => id === (asked ?? kept ?? choice.bayId)) ??
    (bays.length === 1 ? bays[0] : undefined);
  useEffect(() => {
    if (bay) stationMemory.write(warehouseId, { bayId: bay.id });
  }, [bay, warehouseId]);
  const choose = (next: string) =>
    updateBrowserQuery((query) => query.set("bay", next), { mode: "replace" });
  return (
    <>
      <PageHeader
        compact
        title={bay ? t("titleAt", { bay: bay.name }) : t("title")}
        backFallbackHref={ROUTES.palletFloor}
      />
      {!loaded ? (
        <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
      ) : !bays.length ? (
        <EmptyState title={t("noBays")} />
      ) : !mayPrint ? (
        <Notice title={t("mayNot")} />
      ) : (
        <div className="space-y-3">
          {bays.length > 1 ? (
            <SelectControl
              size="compact"
              label={t("bay")}
              value={bay?.id ?? ""}
              options={bays.map(({ id, name }) => ({ value: id, label: name }))}
              placeholder={t("choose")}
              emptyLabel={t("choose")}
              onValueChange={choose}
            />
          ) : null}
          {bay ? (
            <AtBay key={bay.id} warehouseId={warehouseId} bay={bay.id} />
          ) : null}
        </div>
      )}
    </>
  );
}

const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};

/** A hidden page neither says that it is open nor takes a sticker. */
const useSeen = () =>
  useSyncExternalStore(
    onVisibility,
    () => document.visibilityState !== "hidden",
    () => true,
  );

interface Taken {
  readonly id: string;
  readonly palletIds: readonly string[];
  readonly again: boolean;
}

function AtBay({
  warehouseId,
  bay,
}: {
  readonly warehouseId: string;
  readonly bay: string;
}) {
  const t = useTranslations("PalletsFloor.station");
  const seen = useSeen();
  const answer = useQuery(printRefs.waiting, { warehouseId, bay });
  const alive = useMutation(printRefs.alive);
  const claim = useMutation(printRefs.claim);
  const done = useMutation(printRefs.done);
  const ask = useMutation(printRefs.ask);
  const [job, setJob] = useState<Taken | null>(null);
  /** Said until the next sticker: this one may now be out twice. */
  const [again, setAgain] = useState<string | null>(null);
  /** Counts the times the server said that something waits. */
  const [wake, setWake] = useState(0);
  const [offline, setOffline] = useState(false);
  const lastBeat = useRef(0);
  const claiming = useRef(false);
  const answered = useRef(0);

  useEffect(() => {
    if (!seen) return;
    const beat = () => {
      // Twice a minute at most, also when the window is shown and hidden.
      if (Date.now() - lastBeat.current < BEAT_MS - 1000) return;
      lastBeat.current = Date.now();
      alive({ warehouseId, bay }).then(
        (result) => {
          setOffline(!result.ok);
          if (result.ok && result.value.free) setWake((times) => times + 1);
        },
        () => setOffline(true),
      );
    };
    beat();
    const timer = setInterval(beat, BEAT_MS);
    return () => clearInterval(timer);
  }, [seen, alive, warehouseId, bay]);

  const list = answer?.ok ? answer.value : undefined;
  const arrived = list?.waiting.some(({ claimed }) => !claimed) ?? false;
  useEffect(() => {
    if (!seen || job || claiming.current) return;
    if (!arrived && wake === answered.current) return;
    answered.current = wake;
    claiming.current = true;
    claim({ warehouseId, bay })
      .then(
        (result) => {
          const next: Taken | null = result.ok ? result.value : null;
          if (next) setJob(next);
        },
        // The next sign of life asks again.
        () => setOffline(true),
      )
      .finally(() => {
        claiming.current = false;
      });
  }, [seen, job, arrived, wake, list, claim, warehouseId, bay]);

  if (answer && !answer.ok)
    return (
      <LedgerPanelStatus
        state={{ kind: "DENIED", requestId: answer.requestId }}
      />
    );
  if (!list)
    return (
      <LedgerPanelStatus state={{ kind: "LOADING" }} label={t("loading")} />
    );
  const codesOf = (id: string) =>
    [...list.waiting, ...list.printed]
      .find((row) => row.id === id)
      ?.codes.join(", ");
  const waits = list.waiting.filter(({ id }) => id !== job?.id);
  return (
    <div className="space-y-4">
      <div className="grid justify-items-center gap-2 py-4 text-center">
        <Printer aria-hidden="true" className="size-12 text-success" />
        <p role="status" className="text-2xl font-semibold">
          {job ? t("printing", { pallets: codesOf(job.id) ?? "" }) : t("ready")}
        </p>
        <p className="text-sm text-muted">{t("keepOpen")}</p>
        <p className="text-xs text-muted">{t("silent")}</p>
      </div>
      {offline ? <Notice tone="warning" title={t("offline")} /> : null}
      {again ? (
        <p className="flex items-start justify-center gap-2 text-sm font-medium text-warning">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
          {t("again", { pallets: again })}
        </p>
      ) : null}
      {job ? (
        <PrintJob
          key={job.id}
          warehouseId={warehouseId}
          job={job}
          onStart={(codes) => setAgain(job.again ? codes : null)}
          onDone={() => {
            // Not waited for: the next claim is sent after it.
            done({ warehouseId, printId: job.id }).catch(() =>
              setOffline(true),
            );
            setJob(null);
          }}
        />
      ) : null}
      <Rows title={t("waiting")} rows={waits} />
      <Rows
        title={t("printed")}
        rows={list.printed}
        action={(row) => (
          <IconButton
            label={t("printAgain", { pallets: row.codes.join(", ") })}
            onClick={() => {
              ask({ warehouseId, bay, palletIds: row.palletIds }).catch(() =>
                setOffline(true),
              );
            }}
          >
            <RotateCcw aria-hidden="true" />
          </IconButton>
        )}
      />
    </div>
  );
}

type Row = PrintList["printed"][number];

function Rows({
  title,
  rows,
  action,
}: {
  readonly title: string;
  readonly rows: readonly Row[];
  readonly action?: (row: Row) => React.ReactNode;
}) {
  if (!rows.length) return null;
  return (
    <section>
      <h2 className="text-xs font-semibold text-muted">{title}</h2>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.id} className="flex min-h-11 items-center gap-2 py-1">
            <span className="min-w-0 flex-1 font-semibold tabular-nums">
              {row.codes.join(", ")}
            </span>
            {action?.(row)}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Reads what was taken and sends it to the printer. */
function PrintJob({
  warehouseId,
  job,
  onStart,
  onDone,
}: {
  readonly warehouseId: string;
  readonly job: Taken;
  readonly onStart: (codes: string) => void;
  readonly onDone: () => void;
}) {
  const answer = useQuery(packingRefs.stickers, {
    warehouseId,
    palletIds: job.palletIds,
  });
  const page = answer?.ok ? answer.value : undefined;
  // A pallet whose Full was undone has no sticker to print.
  const pallets = page?.pallets.filter(({ undone }) => !undone);
  const codes = pallets?.map(({ code }) => code).join(", ");
  const nothing = answer !== undefined && !pallets?.length;
  const said = useRef(false);
  useEffect(() => {
    if (said.current) return;
    if (nothing) {
      said.current = true;
      onDone();
    } else if (codes !== undefined) {
      said.current = true;
      onStart(codes);
    }
  });
  return pallets?.length && page ? (
    <StickerPrint pallets={pallets} style={page.sticker} onDone={onDone} />
  ) : null;
}
