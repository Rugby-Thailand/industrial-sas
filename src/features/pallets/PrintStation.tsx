"use client";

import { Printer, RotateCcw, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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
import {
  useMutation,
  useQuery,
  useQuery_experimental,
} from "@/lib/convex/react";
import { packingRefs, printRefs, type PrintList } from "@/lib/convex/stockApi";
import { ROUTES } from "@/lib/navigation";
import { CLAIM_MS, RETRY_MS } from "../../../convex/model/stock/prints";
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
  const { loaded, denied, bays, choice } = useBayChoice(warehouseId);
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
      ) : denied ? (
        <LedgerPanelStatus state={{ kind: "DENIED", requestId: denied }} />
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

/** A hidden page takes no sticker. */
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

/**
 * When to ask for a sticker that some page took and has not finished. Only the
 * server knows whether it is free by now, so this page starts its own clock
 * when it first sees it taken, and asks again for as long as it is there.
 */
function useTakenClock(
  /** Their ids, joined: the clocks change only when these do. */
  taken: string,
  seen: boolean,
  wake: () => void,
) {
  const due = useRef(new Map<string, number>());
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const ids = taken ? taken.split(",") : [];
    due.current = new Map(
      ids.map((id) => [id, due.current.get(id) ?? Date.now() + CLAIM_MS]),
    );
    if (!seen || !ids.length) return;
    const timer = setTimeout(
      () => {
        for (const [id, at] of due.current)
          if (at <= Date.now()) due.current.set(id, Date.now() + RETRY_MS);
        setAsked((times) => times + 1);
        wake();
      },
      Math.max(0, Math.min(...due.current.values()) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [taken, seen, wake, asked]);
}

/**
 * The list of a bay, printed as it arrives. Nothing is called while there is
 * nothing to print: the list is live, and that is all an open station does.
 */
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
  const claim = useMutation(printRefs.claim);
  const done = useMutation(printRefs.done);
  const ask = useMutation(printRefs.ask);
  const [job, setJob] = useState<Taken | null>(null);
  const [sent, setSent] = useState(0);
  /** Said until the next sticker: this one may now be out twice. */
  const [again, setAgain] = useState<string | null>(null);
  /** Jobs whose sticker could not be read: they never came out of here. */
  const [unread, setUnread] = useState<readonly string[]>([]);
  /** Counts the times this page asks without something new in the list. */
  const [wake, setWake] = useState(0);
  const ring = useCallback(() => setWake((times) => times + 1), []);
  /** A claim or a "done" that did not get through. */
  const [failed, setFailed] = useState(false);
  const claiming = useRef(false);
  const answered = useRef(0);

  const list = answer?.ok ? answer.value : undefined;
  const arrived = list?.waiting.some(({ claimed }) => !claimed) ?? false;
  const taken =
    list?.waiting
      .filter(({ id, claimed }) => claimed && id !== job?.id)
      .map(({ id }) => id)
      .join() ?? "";
  useTakenClock(taken, seen, ring);

  useEffect(() => {
    if (!failed || !seen) return;
    const timer = setTimeout(ring, RETRY_MS);
    return () => clearTimeout(timer);
  }, [failed, seen, ring, wake]);

  useEffect(() => {
    if (!seen || job || claiming.current) return;
    if (!arrived && wake === answered.current) return;
    answered.current = wake;
    claiming.current = true;
    claim({ warehouseId, bay })
      .then(
        (result) => {
          setFailed(!result.ok);
          const next: Taken | null = result.ok ? result.value : null;
          if (next) setJob(next);
        },
        () => setFailed(true),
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
        <span className="relative text-success" aria-hidden="true">
          <Printer className="size-12" />
          {sent > 0 && !job ? (
            <span
              key={sent}
              className="sent-label absolute inset-x-2 bottom-0 h-5 rounded-sm border-2 border-current bg-background print:hidden"
            />
          ) : null}
        </span>
        <p role="status" className="text-2xl font-semibold">
          {job ? t("printing", { pallets: codesOf(job.id) ?? "" }) : t("ready")}
        </p>
        <p className="text-sm text-muted">{t("keepOpen")}</p>
        <p className="text-xs text-muted">{t("silent")}</p>
      </div>
      {failed ? <Notice tone="warning" title={t("offline")} /> : null}
      {list.waiting.some(({ id }) => unread.includes(id)) ? (
        <Notice tone="warning" title={t("unread")} />
      ) : null}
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
          onStart={(codes) => {
            const first = unread.includes(job.id);
            setUnread((ids) => ids.filter((id) => id !== job.id));
            setAgain(job.again && !first ? codes : null);
          }}
          // It stays in the list, and is taken again when its claim is over.
          onUnread={() => {
            setSent(0);
            setUnread((ids) => [...new Set([...ids, job.id])]);
            setJob(null);
          }}
          onDone={(printed) => {
            if (printed) setSent((turn) => turn + 1);
            else setSent(0);
            // Not waited for: the next claim is sent after it.
            done({ warehouseId, printId: job.id }).then(
              (result) => setFailed(!result.ok),
              () => setFailed(true),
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
                setFailed(true),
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
  onUnread,
  onDone,
}: {
  readonly warehouseId: string;
  readonly job: Taken;
  readonly onStart: (codes: string) => void;
  /** Refused, or the read failed: nothing came out. */
  readonly onUnread: () => void;
  readonly onDone: (printed: boolean) => void;
}) {
  // An error is an answer here: thrown, it would take the whole station down.
  const read = useQuery_experimental({
    query: packingRefs.stickers,
    args: { warehouseId, palletIds: job.palletIds },
  });
  const page =
    read.status === "success" && read.data.ok ? read.data.value : null;
  const unreadable = read.status !== "pending" && !page;
  // A pallet whose Full was undone has no sticker to print.
  const pallets = page?.pallets.filter(({ undone }) => !undone);
  const codes = pallets?.map(({ code }) => code).join(", ");
  const said = useRef(false);
  useEffect(() => {
    if (said.current || read.status === "pending") return;
    said.current = true;
    if (unreadable) onUnread();
    else if (!pallets?.length) onDone(false);
    else onStart(codes!);
  });
  return pallets?.length && page ? (
    <StickerPrint
      pallets={pallets}
      style={page.sticker}
      onDone={() => onDone(true)}
    />
  ) : null;
}
