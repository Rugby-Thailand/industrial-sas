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
const DAY_MS = 24 * 60 * 60 * 1000;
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
function entries() {
  const found: { key: string; organizationId: string; userId: string }[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index) ?? "";
      const [feature, organizationId, userId, , id] = key.split(":");
      if (feature === FEATURE && organizationId && userId && id)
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
    typeof scan.content === "object" &&
    ["put", "putAway", "confirm"].includes(scan.kind)
    ? scan
    : null;
}

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

/** Tells about changes of this tab and of the others. */
export function subscribeScans(listener: () => void) {
  const other = ({ key }: StorageEvent) => {
    if (key === null || key.startsWith(`${FEATURE}:`)) listener();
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
    .flatMap(({ key }) => drafts.read(key, decode, null) ?? [])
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
 * The entry with a change, as it is stored now. Null when it is gone, thrown
 * away here or in another tab, or when the storage does not take the change:
 * it is then as it was.
 */
export function changeScan(
  owner: ScanOwner,
  id: string,
  change: Partial<Omit<KeptScan, "id" | "warehouseId">>,
): KeptScan | null {
  const scan = listScans(owner).find((one) => one.id === id);
  if (!scan) return null;
  const next = { ...scan, ...change };
  return save(owner, next) ? next : null;
}

export function removeScan(owner: ScanOwner, scan: KeptScan) {
  drafts.remove(keyOf(owner, scan));
  changed();
}

/** How many scans of this person wait on this phone, in any organization. */
export const countScansOf = (userId: string | undefined) =>
  entries().filter((entry) => entry.userId === userId).length;

/** Whether somebody else's scans wait on this phone. */
export const othersWait = (userId: string) =>
  entries().some((entry) => entry.userId !== userId);

export function clearScansOf(userId: string) {
  for (const entry of entries())
    if (entry.userId === userId) drafts.remove(entry.key);
  changed();
}

/** Too old to be sent without somebody who says so. */
export const isOldScan = ({ at, sendOld }: KeptScan, now: number) =>
  !sendOld && now - at > DAY_MS;

export const newTruck = () => `${NEW_TRUCK}${crypto.randomUUID()}`;
export const isNewTruck = (shipmentId: string | undefined) =>
  shipmentId?.startsWith(NEW_TRUCK) ?? false;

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
  for (const { id, stopped, sendOld } of keptScans(owner))
    if (stopped || !sendOld)
      changeScan(owner, id, { stopped: undefined, sendOld: true });
}
