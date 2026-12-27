import type { useConvex } from "convex/react";
import {
  answerOf,
  fromThaiKeys,
  readStockAnswer,
  type StockRefusal,
} from "@/features/storageKit";
import {
  changeScan,
  isNewTruck,
  isOldScan,
  listScans,
  removeScan,
  TAB,
  type KeptScan,
  type ScanOwner,
} from "@/lib/browser/scanOutbox";
import {
  loadRefs,
  palletRefs,
  stockBoardRefs,
  type StockFound,
} from "@/lib/convex/stockApi";
import { loadMemory } from "../loadMemory";
import {
  learn,
  NO_ANSWER,
  NOT_FOUND,
  NUMBER_LOST,
  numbers,
  pending,
  refusals,
  SOME_STAYED,
  tellSent,
} from "./memory";

type Client = Pick<ReturnType<typeof useConvex>, "query" | "mutation">;

/** A page that sends a scan answers sooner. Later than this it is gone. */
const LEFT_BEHIND_MS = 15_000;
/** With a connection, no answer is waited for longer than this. */
const ANSWER_MS = 30_000;
/** Without an answer it is sent again after so long, and then asked about. */
const AGAIN_MS = [2_000, 5_000, 10_000];
/** The session has ended: the scans stay for this person. */
const SIGNED_OUT = "ANONYMOUS";
const SENT_BY = {
  put: loadRefs.put,
  putAway: palletRefs.putAway,
  confirm: palletRefs.confirm,
};

/** The signal went, or another person is here: nothing more is sent now. */
class Ended extends Error {}
/** Somebody has to look at this scan before anything goes on. */
class Refused extends Error {
  constructor(readonly refusal: StockRefusal) {
    super(refusal.code);
  }
}

/** The answer. `Ended` as soon as `signal` ends, an error when it is late. */
function during<T>(work: Promise<T>, signal: AbortSignal, ms = ANSWER_MS) {
  return new Promise<T>((resolve, reject) => {
    const end = () => reject(new Ended());
    const late = setTimeout(() => reject(new Error("No answer")), ms);
    signal.addEventListener("abort", end);
    if (signal.aborted) end();
    void work.then(resolve, reject).finally(() => {
      clearTimeout(late);
      signal.removeEventListener("abort", end);
    });
  });
}
const pause = (ms: number, signal: AbortSignal) =>
  during(
    new Promise<void>((resolve) => setTimeout(resolve, ms)),
    signal,
    ms * 2,
  );

/** One tab at a time. Without Web Locks, the request IDs alone keep it once. */
function alone(name: string, signal: AbortSignal, work: () => Promise<void>) {
  const locks: LockManager | undefined = navigator.locks;
  return typeof locks?.request === "function"
    ? locks.request(`scan-outbox:${name}`, { signal }, work)
    : work();
}

/**
 * Sends what this person scanned without a signal: in order, one at a time,
 * until nothing is left, somebody has to answer something, or `signal` ends.
 */
export async function sendKept(
  client: Client,
  owner: ScanOwner,
  signal: AbortSignal,
) {
  const now = Date.now();
  // A page was closed while it sent these. Whether they arrived is not known.
  for (const { id, kept, tab, at } of listScans(owner))
    if (!kept && tab !== TAB && now - at > LEFT_BEHIND_MS)
      changeScan(owner, id, { kept: true });
  const warehouses = new Set(
    listScans(owner).flatMap(({ kept, warehouseId }) =>
      kept ? [warehouseId] : [],
    ),
  );
  try {
    for (const warehouseId of warehouses)
      await alone(`${owner.userId}:${warehouseId}`, signal, async () => {
        while (await sendNext(client, owner, warehouseId, signal));
      });
  } catch (error) {
    if (!(error instanceof Ended) && !signal.aborted) throw error;
  }
}

/** Whether the one behind it may go. */
async function sendNext(
  client: Client,
  owner: ScanOwner,
  warehouseId: string,
  signal: AbortSignal,
): Promise<boolean> {
  const next = () =>
    listScans(owner).find(
      (scan) => scan.kept && scan.warehouseId === warehouseId,
    );
  const first = next();
  if (!first || isOldScan(first, Date.now())) return false;
  // Asked already. After a reload, or in another tab, the reason is not known,
  // so the server is asked once again: it may be possible by now. Meanwhile it
  // stays stopped, as another tab may show the question.
  if (first.stopped && refusals.has(first.requestId)) return false;
  for (let tries = 0; ; tries++) {
    // Meanwhile it may have been changed, or thrown away.
    const scan = next();
    if (scan?.requestId !== first.requestId) return true;
    try {
      return await sendOne(client, owner, scan, signal);
    } catch (error) {
      // Its answer may still come, and is waited for the next time.
      if (error instanceof Ended) throw error;
      pending.delete(scan.requestId);
      const again = AGAIN_MS[tries];
      const refusal =
        error instanceof Refused
          ? error.refusal
          : again === undefined
            ? { code: NO_ANSWER }
            : undefined;
      if (refusal) {
        refusals.set(scan.requestId, refusal);
        // Somebody may have answered in another tab: it is a new request then.
        if (next()?.requestId === scan.requestId)
          changeScan(owner, scan.id, {
            stopped: refusal.code,
            stoppedAt: Date.now(),
          });
        return false;
      }
      await pause(again!, signal);
    }
  }
}

async function sendOne(
  client: Client,
  owner: ScanOwner,
  scan: KeptScan,
  signal: AbortSignal,
): Promise<boolean> {
  const { id, requestId } = scan;
  let known: KeptScan | null = scan;
  let answer = pending.get(requestId);
  if (!answer) {
    if (scan.number && !numbers.has(id))
      throw new Refused({ code: NUMBER_LOST });
    // Written down before it is sent, so that a reload sends the same again.
    known = changeScan(owner, id, {
      ...(await lookUp(client, scan, signal)),
      tried: true,
    });
    if (!known) return false;
    const { shipmentId, ...content } = known.content;
    answer = answerOf(
      client.mutation(SENT_BY[scan.kind], {
        warehouseId: scan.warehouseId,
        requestId,
        ...content,
        ...(shipmentId === undefined || isNewTruck(shipmentId)
          ? {}
          : { shipmentId }),
        ...numbers.get(id),
      } as never),
    );
    // Nobody may be there when it fails; whoever waits is told.
    answer.catch(() => {});
    pending.set(requestId, answer);
  }
  const { done, refused } = readStockAnswer(await during(answer, signal));
  pending.delete(requestId);
  if (refused?.code === SIGNED_OUT) throw new Ended();
  // It stands where it was to go: an answer was lost, or somebody else did it.
  const there =
    refused?.code === "ALREADY_PLACED" && refused.values?.place === known.spot;
  if (refused && !there) throw new Refused(refused);
  // Sent again later: the server then names the same truck.
  if (done && known.kind === "put" && !nameTruck(owner, known, done.documentId))
    return false;
  const stayed = done ? (done.skipped ?? 0) + (done.left ?? 0) : 0;
  if (done && stayed) {
    const again = crypto.randomUUID();
    refusals.set(again, { code: SOME_STAYED, values: { count: stayed } });
    changeScan(owner, id, {
      requestId: again,
      content: { ...known.content, shipmentId: done.documentId },
      stopped: SOME_STAYED,
      tried: false,
    });
    return false;
  }
  numbers.delete(id);
  removeScan(owner, known);
  tellSent({
    scan: known,
    documentId: done?.documentId ?? known.content.palletIds?.[0] ?? "",
  });
  return true;
}

/**
 * The pallets behind the first one of a truck go on the same truck, so its ID
 * is written into them before the first one is forgotten.
 */
function nameTruck(owner: ScanOwner, sent: KeptScan, truckId: string) {
  const { shipmentId } = sent.content;
  if (shipmentId === truckId) return true;
  for (const scan of listScans(owner))
    if (
      scan.kind === "put" &&
      scan.id !== sent.id &&
      scan.content.shipmentId === shipmentId &&
      !changeScan(owner, scan.id, {
        content: { ...scan.content, shipmentId: truckId },
      })
    )
      return false;
  const choice = loadMemory.read(sent.warehouseId);
  if (choice.truckId === null)
    loadMemory.write(sent.warehouseId, { ...choice, truckId });
  return true;
}

/** What was read without a signal gets its ID, and its number for the line. */
async function lookUp(client: Client, scan: KeptScan, signal: AbortSignal) {
  const { content, kind, warehouseId, pallet = "", spot = "" } = scan;
  const find = async <Kind extends StockFound["kind"]>(
    wanted: Kind,
    text: string,
  ) => {
    // A scanner types Thai letters while the keyboard is Thai.
    for (const code of new Set([text, fromThaiKeys(text)])) {
      const answer = await during(
        client.query(stockBoardRefs.find, { warehouseId, code }),
        signal,
      );
      const { refused } = answer.ok ? {} : readStockAnswer(answer);
      if (refused) throw new Refused(refused);
      const found = answer.ok ? answer.value : null;
      if (found?.kind === wanted) {
        learn([found]);
        return found as Extract<StockFound, { kind: Kind }>;
      }
    }
    throw new Refused({ code: NOT_FOUND });
  };
  const change: {
    content: KeptScan["content"];
    pallet?: string;
    spot?: string;
  } = { content };
  if (!content.palletIds) {
    const found = await find("pallet", pallet);
    change.pallet = found.code;
    change.content = { ...change.content, palletIds: [found.id] };
  }
  if (kind === "putAway" && !content.locationId) {
    const found = await find("place", spot);
    change.spot = found.code;
    change.content = {
      ...change.content,
      locationId: found.id,
      // A spot is stored to in its own building, wherever the phone works.
      buildingId: found.buildingId,
    };
  }
  return change;
}
