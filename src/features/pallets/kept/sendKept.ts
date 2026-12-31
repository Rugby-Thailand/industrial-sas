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
  stillWaits,
  TAB,
  truckOf,
  writeTruck,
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
import { tellSent } from "./justSent";
import {
  learn,
  NO_ANSWER,
  NO_SPOT,
  NOT_FOUND,
  NUMBER_LOST,
  numbers,
  pending,
  refusals,
  SOME_STAYED,
} from "./memory";

type Client = Pick<ReturnType<typeof useConvex>, "query" | "mutation">;

/** A page that sends a scan answers sooner. Later than this it is gone. */
const LEFT_BEHIND_MS = 15_000;
/** Scanned so long from now, the clock of the phone was put back since. */
const AHEAD_MS = 60_000;
/** A tab that waits looks this often whether the one before it goes on. */
const TICK_MS = 1_000;
/** When nothing went for so long, that tab sleeps, and this one takes over. */
const PATIENCE_MS = 30_000;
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

/** While this tab is the one that sends. */
interface Turn {
  /** Ends with the signal, and when another tab took the turn over. */
  readonly signal: AbortSignal;
  /** Asked right before something is sent: a tab that slept may not know yet. */
  readonly isMine: () => Promise<boolean>;
}

/**
 * One tab at a time. A tab that sleeps keeps its turn and sends nothing, so
 * another one that somebody looks at takes it over when nothing went for a
 * while. `next` names what goes next, to see that. Without Web Locks, the
 * request IDs alone keep it once.
 */
async function alone(
  name: string,
  signal: AbortSignal,
  next: () => string,
  work: (turn: Turn) => Promise<void>,
) {
  const locks: LockManager | undefined = navigator.locks;
  if (typeof locks?.request !== "function")
    return work({ signal, isMine: async () => true });
  const key = `scan-outbox:${name}`;
  const holder = async () =>
    (await locks.query()).held?.find((lock) => lock.name === key)?.clientId;
  const turn = new AbortController();
  const queue = new AbortController();
  const end = () => {
    turn.abort();
    queue.abort();
  };
  let waited = 0;
  let before = next();
  let began = false;
  const patience = setInterval(() => {
    const now = next();
    waited =
      document.visibilityState === "hidden" || now !== before
        ? 0
        : waited + TICK_MS;
    before = now;
    if (waited >= PATIENCE_MS) queue.abort();
  }, TICK_MS);
  const begin = async () => {
    began = true;
    clearInterval(patience);
    const mine = await holder();
    await work({
      signal: turn.signal,
      isMine: async () => (await holder()) === mine,
    });
  };
  signal.addEventListener("abort", end);
  if (signal.aborted) end();
  try {
    await locks
      .request(key, { signal: queue.signal }, begin)
      .catch((error: unknown) => {
        if (began || signal.aborted) throw error;
        return locks.request(key, { steal: true }, begin);
      });
  } catch (error) {
    // Another tab has the turn now, and sends the rest.
    if (began && (error as DOMException | null)?.name === "AbortError")
      throw new Ended();
    throw error;
  } finally {
    clearInterval(patience);
    signal.removeEventListener("abort", end);
    turn.abort();
  }
}

/** The next one of a warehouse. */
const nextOf = (owner: ScanOwner, warehouseId: string) =>
  listScans(owner).find(
    (scan) => scan.kept && scan.warehouseId === warehouseId,
  );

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
  for (const scan of listScans(owner))
    if (
      !scan.kept &&
      scan.tab !== TAB &&
      (now - scan.at > LEFT_BEHIND_MS || scan.at - now > AHEAD_MS)
    )
      changeScan(owner, scan, { kept: true });
  const warehouses = new Set(
    listScans(owner).flatMap(({ kept, warehouseId }) =>
      kept ? [warehouseId] : [],
    ),
  );
  try {
    for (const warehouseId of warehouses)
      await alone(
        `${owner.userId}:${warehouseId}`,
        signal,
        () => JSON.stringify(nextOf(owner, warehouseId)) ?? "",
        async (turn) => {
          while (await sendNext(client, owner, warehouseId, turn));
        },
      );
  } catch (error) {
    if (!(error instanceof Ended) && !signal.aborted) throw error;
  }
}

/** Whether the one behind it may go. */
async function sendNext(
  client: Client,
  owner: ScanOwner,
  warehouseId: string,
  turn: Turn,
): Promise<boolean> {
  const next = () => nextOf(owner, warehouseId);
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
      return await sendOne(client, owner, scan, turn);
    } catch (error) {
      // Its answer may still come, and is waited for the next time.
      if (error instanceof Ended || !(await turn.isMine())) throw new Ended();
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
        changeScan(owner, scan, {
          stopped: refusal.code,
          stoppedAt: Date.now(),
        });
        return false;
      }
      await pause(again!, turn.signal);
    }
  }
}

async function sendOne(
  client: Client,
  owner: ScanOwner,
  scan: KeptScan,
  { signal, isMine }: Turn,
): Promise<boolean> {
  const { id, requestId, warehouseId } = scan;
  let known: KeptScan | null = scan;
  let answer = pending.get(requestId);
  if (!answer) {
    if (scan.number && !numbers.has(id))
      throw new Refused({ code: NUMBER_LOST });
    const { content: found, ...read } = await lookUp(client, scan, signal);
    if (!(await isMine())) throw new Ended();
    const { shipmentId: truck } = found;
    // The truck may be open since, by a tab that did not know of this pallet.
    // What was tried already is sent as it was.
    const opened =
      truck !== undefined && isNewTruck(truck) && !scan.tried
        ? truckOf(owner, warehouseId, truck)
        : undefined;
    // Written down before it is sent, so that a reload sends the same again.
    known = changeScan(owner, scan, {
      ...read,
      content: opened ? { ...found, shipmentId: opened } : found,
      tried: true,
    });
    // Somebody scanned another spot meanwhile, or threw it away: what waits
    // now is sent instead. Else the phone could not write it down.
    if (!known) return !stillWaits(owner, scan);
    const { shipmentId, ...content } = known.content;
    answer = answerOf(
      client.mutation(SENT_BY[scan.kind], {
        warehouseId,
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
    changeScan(owner, known, {
      requestId: again,
      content: { ...known.content, shipmentId: done.documentId },
      stopped: SOME_STAYED,
      tried: false,
    });
    return false;
  }
  // One that was changed meanwhile stays, with its quantity.
  if (stillWaits(owner, known)) {
    numbers.delete(id);
    tellSent(known);
  }
  removeScan(owner, known);
  return true;
}

/**
 * The pallets behind the first one of a truck go on the same truck. Which one
 * that is, is written down for the pages before anything else, and then into
 * those pallets before the first one is forgotten.
 */
function nameTruck(owner: ScanOwner, sent: KeptScan, truckId: string) {
  const { shipmentId } = sent.content;
  if (shipmentId === undefined || shipmentId === truckId) return true;
  if (
    isNewTruck(shipmentId) &&
    !writeTruck(owner, sent.warehouseId, shipmentId, truckId)
  )
    return false;
  for (const scan of listScans(owner))
    if (
      scan.kind === "put" &&
      scan.requestId !== sent.requestId &&
      scan.content.shipmentId === shipmentId &&
      !changeScan(owner, scan, {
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
    throw new Refused({ code: wanted === "place" ? NO_SPOT : NOT_FOUND });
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
