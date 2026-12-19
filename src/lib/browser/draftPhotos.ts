/**
 * Photos of unsaved drafts that have not reached the server yet. They live in
 * IndexedDB because localStorage is too small for images. Keys start with
 * their draft's storage key, so one draft, or one person's drafts, clear by
 * prefix. No call rejects: without IndexedDB, or when it is blocked, full or
 * broken, reads find nothing and writes report false, and callers keep
 * working from memory.
 */
const DATABASE = "draft-photos";
const STORE = "photos";
/** A blocked or hung open must not hold up a screen that waits for photos. */
const OPEN_TIMEOUT_MS = 2_000;

let database: Promise<IDBDatabase | undefined> | undefined;

function open(): Promise<IDBDatabase | undefined> {
  if (database) return database;
  if (typeof indexedDB === "undefined") return Promise.resolve(undefined);
  const opening = new Promise<IDBDatabase | undefined>((resolve) => {
    let settled = false;
    const finish = (db?: IDBDatabase) => {
      if (settled) return void db?.close();
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(finish, OPEN_TIMEOUT_MS);
    try {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => {
        const db = request.result;
        // Let another tab upgrade or delete the database.
        db.onversionchange = () => {
          db.close();
          if (database === opening) database = undefined;
        };
        finish(db);
      };
      request.onerror = () => finish();
    } catch {
      finish();
    }
  });
  database = opening;
  // A failed open is tried again by the next call.
  void opening.then((db) => {
    if (!db && database === opening) database = undefined;
  });
  return opening;
}

async function transact<T>(
  mode: IDBTransactionMode,
  fallback: T,
  work: (store: IDBObjectStore) => T,
): Promise<T> {
  const db = await open();
  if (!db) return fallback;
  return new Promise<T>((resolve) => {
    try {
      const transaction = db.transaction(STORE, mode);
      const result = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(result);
      // A failed request, a full disk or a closing database aborts it.
      transaction.onabort = () => resolve(fallback);
    } catch {
      resolve(fallback);
    }
  });
}

/** Keep one photo; true once it is written. */
export function keepDraftPhoto(key: string, photo: unknown): Promise<boolean> {
  return transact("readwrite", false, (store) => {
    store.put(photo, key);
    return true;
  });
}

/** The kept photos among `keys`; missing ones are left out. */
export function readDraftPhotos(
  keys: readonly string[],
): Promise<ReadonlyMap<string, unknown>> {
  const none: ReadonlyMap<string, unknown> = new Map();
  if (!keys.length) return Promise.resolve(none);
  return transact("readonly", none, (store) => {
    const found = new Map<string, unknown>();
    for (const key of keys) {
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result !== undefined) found.set(key, request.result);
      };
    }
    return found;
  });
}

/** Drop every photo whose key starts with `prefix`, except those in `keep`. */
export function dropDraftPhotos(
  prefix: string,
  keep: ReadonlySet<string> = new Set(),
): Promise<boolean> {
  return transact("readwrite", false, (store) => {
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
    if (!keep.size) store.delete(range);
    else {
      const request = store.getAllKeys(range);
      request.onsuccess = () => {
        for (const key of request.result)
          if (typeof key !== "string" || !keep.has(key)) store.delete(key);
      };
    }
    return true;
  });
}
