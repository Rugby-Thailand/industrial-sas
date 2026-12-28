import { drafts } from "./storage";
import { scopeKey } from "./scope";

/**
 * Scans that wait on this phone until the server has them. A scan is written
 * here before it is sent, so a lost signal, a reload or a closed tab loses
 * nothing. Each is an entry of its own, so two tabs never overwrite each other.
 *
 * It holds codes, IDs, the kind and the time: no customer and no quantity.
 */
const FEATURE = "scan-outbox";
/** Next to them: which truck a new one became. No scan, and never counted. */
const TRUCKS = "scan-truck";
const DAY_MS = 24 * 60 * 60 * 1000;
/** Who still had pallets for a new truck has scanned the next one by then. */
const TRUCK_MS = 2 * DAY_MS;
/** A truck that the first pallet still has to open: its ID is not known yet. */
const NEW_TRUCK = "new:";

export interface ScanOwner {
  readonly organizationId: string;
  readonly userId: string;
}

/** What is sent, as far as it is known. */
export interface ScanContent {
  readonly buildingId?: string | undefined;
  readonly palletIds?: readonly string[] | undefined;
  readonly shipmentId?: string | undefined;
  readonly locationId?: string | undefined;
  readonly how?: "PLACE" | "RESERVE" | undefined;
  readonly scanned?: boolean | "SCAN" | "MANUAL" | undefined;
  readonly jobId?: string | undefined;
  readonly anyway?: readonly string[] | undefined;
}

export interface KeptScan {
  readonly id: string;
  readonly warehouseId: string;
  /** Goes out in this order. */
  readonly order: number;
  /** When it was scanned. */
  readonly at: number;
  readonly kind: "put" | "putAway" | "confirm";
  /** The same for every try, so the server does it once. */
  readonly requestId: string;
  readonly content: ScanContent;
  /** The number of the pallet, or what was read, until it is looked up. */
  readonly pallet?: string | undefined;
  readonly spot?: string | undefined;
  /** The tab that wrote it. */
  readonly tab: string;
  /** Somebody was told that it waits. Before that, a page is sending it. */
  readonly kept: boolean;
  /** The server may have it already, so it cannot be changed any more. */
  readonly tried: boolean;
  /** A quantity belongs to it. The page remembers it; the phone does not. */
  readonly number?: true | undefined;
  /** Why it did not go. Only the code: the sentence could name a customer. */
  readonly stopped?: string | undefined;
  /** When it was refused last, so that a page that asked again is drawn again. */
  readonly stoppedAt?: number | undefined;
  /** Somebody said that it may go although it is older than a day. */
  readonly sendOld?: true | undefined;
}

/** This tab, until it is reloaded. */
export const TAB = crypto.randomUUID();

const keyOf = (owner: ScanOwner, { warehouseId, id }: KeptScan) =>
  `${scopeKey({ feature: FEATURE, ...owner, warehouseId })}:${id}`;

/** Every entry on this phone, with whose it is. */
function entries(wanted = FEATURE) {
  const found: { key: string; organizationId: string; userId: string }[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index) ?? "";
      const [feature, organizationId, userId, , id] = key.split(":");
      if (feature === wanted && organizationId && userId && id)
        found.push({
          key,
          organizationId: decodeURIComponent(organizationId),
          userId: decodeURIComponent(userId),
        });
    }
  } catch {
    // Blocked storage holds nothing of ours.
  }
  return found;
}

function decode(saved: unknown): KeptScan | null {
  const scan = saved as KeptScan | null;
  return scan &&
    typeof scan === "object" &&
    typeof scan.id === "string" &&
    typeof scan.warehouseId === "string" &&
    typeof scan.requestId === "string" &&
    typeof scan.order === "number" &&
    typeof scan.at === "number" &&
    scan.content &&
    typeof scan.content === "object" &&
    ["put", "putAway", "confirm"].includes(scan.kind)
    ? scan
    : null;
}

const read = (key: string) => drafts.read(key, decode, null);

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** Tells about changes of this tab and of the others. */
export function subscribeScans(listener: () => void) {
  const other = ({ key }: StorageEvent) => {
    if (key === null || /^scan-(outbox|truck):/.test(key)) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", other);
  };
}

const NONE: readonly KeptScan[] = [];
let last = { text: "", scans: NONE };

/**
 * What this person scanned in this organization, in the order in which it goes
 * out. The same list as long as nothing changed.
 */
export function listScans(owner: ScanOwner | null): readonly KeptScan[] {
  if (!owner) return NONE;
  const mine = entries().filter(
    ({ organizationId, userId }) =>
      organizationId === owner.organizationId && userId === owner.userId,
  );
  if (!mine.length) return NONE;
  const scans = mine
    .flatMap(({ key }) => read(key) ?? [])
    .sort(
      (a, b) => a.order - b.order || a.at - b.at || a.id.localeCompare(b.id),
    );
  const text = JSON.stringify(scans);
  if (text !== last.text) last = { text, scans };
  return last.scans;
}

const save = (owner: ScanOwner, scan: KeptScan) => {
  const saved = drafts.write(keyOf(owner, scan), scan);
  if (saved) changed();
  return saved;
};

export type NewScan = Omit<KeptScan, "id" | "order" | "at" | "tab">;

/** Null when this phone cannot keep it: its storage is full or blocked. */
export function addScan(owner: ScanOwner, scan: NewScan): KeptScan | null {
  const before = listScans(owner);
  const added: KeptScan = {
    ...scan,
    id: crypto.randomUUID(),
    order: Math.max(0, ...before.map(({ order }) => order)) + 1,
    at: Date.now(),
    tab: TAB,
  };
  return save(owner, added) ? added : null;
}

/**
 * A scan as somebody knew it. Whoever changes it gives it another request, so
 * with the old one nobody touches what was changed meanwhile.
 */
type Meant = Pick<KeptScan, "id" | "requestId">;
const storedOf = (owner: ScanOwner, { id, requestId }: Meant) =>
  listScans(owner).find((one) => one.id === id && one.requestId === requestId);

/** Whether it still waits as it was meant. */
export const stillWaits = (owner: ScanOwner, meant: Meant) =>
  storedOf(owner, meant) !== undefined;

/**
 * The entry with a change, as it is stored now. Null when it does not wait any
 * more as it was meant, because of this tab or another one, or when the
 * storage does not take the change: it is then as it was.
 */
export function changeScan(
  owner: ScanOwner,
  meant: Meant,
  change: Partial<Omit<KeptScan, "id" | "warehouseId">>,
): KeptScan | null {
  const scan = storedOf(owner, meant);
  if (!scan) return null;
  const next = { ...scan, ...change };
  return save(owner, next) ? next : null;
}

/** Leaves it alone when it was changed meanwhile. */
export function removeScan(owner: ScanOwner, meant: Meant) {
  const scan = storedOf(owner, meant);
  if (!scan) return;
  drafts.remove(keyOf(owner, scan));
  changed();
}

/**
 * How many scans of this person wait on this phone, in any organization. An
 * entry that cannot be read is none: nobody could send it.
 */
export const countScansOf = (userId: string | undefined) =>
  entries().filter((entry) => entry.userId === userId && read(entry.key))
    .length;

/** Whether somebody else's scans wait on this phone. */
export const othersWait = (userId: string) =>
  entries().some((entry) => entry.userId !== userId && read(entry.key));

/** Everything of this person, also what cannot be read. */
export function clearScansOf(userId: string) {
  for (const entry of [...entries(), ...entries(TRUCKS)])
    if (entry.userId === userId) drafts.remove(entry.key);
  changed();
}

/** Too old to be sent without somebody who says so. */
export const isOldScan = ({ at, sendOld }: KeptScan, now: number) =>
  !sendOld && now - at > DAY_MS;

export const newTruck = () => `${NEW_TRUCK}${crypto.randomUUID()}`;
export const isNewTruck = (shipmentId: string | undefined) =>
  shipmentId?.startsWith(NEW_TRUCK) ?? false;

const truckKey = (owner: ScanOwner, warehouseId: string, name: string) =>
  `${scopeKey({ feature: TRUCKS, ...owner, warehouseId })}:${name.slice(NEW_TRUCK.length)}`;

/** The ID of the truck, unless it was written down too long ago. */
function decodeTruck(saved: unknown) {
  const { truckId, at } = (saved ?? {}) as Readonly<Record<string, unknown>>;
  return typeof truckId === "string" &&
    typeof at === "number" &&
    Math.abs(Date.now() - at) <= TRUCK_MS
    ? truckId
    : null;
}
/** Which truck a new one became. Undefined as long as nobody knows. */
export const truckOf = (owner: ScanOwner, warehouseId: string, name: string) =>
  drafts.read(truckKey(owner, warehouseId, name), decodeTruck, null) ??
  undefined;

/**
 * Written as soon as the server has said it, so that whoever had pallets for
 * the new truck finds it: this page, another tab, and both after a reload.
 */
export function writeTruck(
  owner: ScanOwner,
  warehouseId: string,
  name: string,
  truckId: string,
) {
  const saved = drafts.write(truckKey(owner, warehouseId, name), {
    name,
    truckId,
    at: Date.now(),
  });
  if (saved) changed();
  return saved;
}
export function forgetOldTrucks() {
  for (const { key } of entries(TRUCKS))
    if (drafts.read(key, decodeTruck, null) === null) drafts.remove(key);
}

let lastKept = { of: NONE, text: "[]", scans: NONE };
/** Those that somebody was told about. A scan that is just sent is not one. */
export function keptScans(owner: ScanOwner | null): readonly KeptScan[] {
  const all = listScans(owner);
  if (lastKept.of !== all) {
    const scans = all.filter(({ kept }) => kept);
    const text = JSON.stringify(scans);
    // The same list while pages only send, so nothing is drawn again.
    lastKept =
      text === lastKept.text
        ? { ...lastKept, of: all }
        : { of: all, text, scans };
  }
  return lastKept.scans;
}

/** Whether something waits that no page is sending right now. */
export const scansWait = (owner: ScanOwner | null) =>
  listScans(owner).some(({ kept, tab }) => kept || tab !== TAB);

let asked = false;
/**
 * Asks the browser once not to clear this phone's storage by itself. It may
 * not know that, or say no: the scans are kept all the same.
 */
export function askToStay() {
  if (asked) return;
  asked = true;
  const storage: Partial<StorageManager> | undefined = navigator.storage;
  void Promise.resolve(storage?.persist?.()).catch(() => {});
}

/** All of them may go now: again after a refusal, and older than a day. */
export function sendAll(owner: ScanOwner) {
  for (const scan of keptScans(owner))
    if (scan.stopped || !scan.sendOld)
      changeScan(owner, scan, { stopped: undefined, sendOld: true });
}
