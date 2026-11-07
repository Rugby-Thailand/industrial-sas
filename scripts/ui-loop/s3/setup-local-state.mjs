// Browser-local lease only. Values stay in the owned document, never in receipts.
// Existing drafts are not ours to edit or remove. No storage.clear() cleanup.
export function installLocalStateLease({
  origin,
  entries,
  failWrite = false,
  continuation,
}) {
  if (location.origin !== origin || globalThis !== globalThis.top) return;
  const original = {
    get: Storage.prototype.getItem,
    set: Storage.prototype.setItem,
    remove: Storage.prototype.removeItem,
  };
  const failures = [];
  let closed = false;
  let ownedName;
  let previous;
  if (continuation && globalThis.name) {
    try {
      const value = JSON.parse(globalThis.name);
      if (
        value.kind !== "s3-guard-local-lease" ||
        value.nonce !== continuation ||
        value.closed ||
        JSON.stringify(
          value.entries.map(({ area, key, intent }) => [area, key, intent]),
        ) !==
          JSON.stringify(
            entries.map(({ area, key, intent }) => [area, key, intent]),
          ) ||
        !Array.isArray(value.failures) ||
        value.failures.some(
          (f) =>
            ![
              "preexisting-draft",
              "foreign-window-name",
              "remount-ownership-conflict",
              "window-name-ownership-conflict",
              "ownership-conflict",
              "restore-conflict",
              "restore-failed",
              "global-clear-refused",
              "write-after-restore",
              "window-name-restore-conflict",
            ].includes(f),
        ) ||
        value.entries.some(
          (r) =>
            ![r.before, r.last].every(
              (v) => v === null || typeof v === "string",
            ) ||
            !Number.isInteger(r.writes) ||
            r.writes < 0 ||
            !Number.isInteger(r.failedWrites) ||
            r.failedWrites < 0 ||
            Object.keys(r).length !== 7,
        )
      )
        throw Error("foreign lease");
      previous = value;
      ownedName = globalThis.name;
      failures.push(...value.failures);
    } catch {
      failures.push("foreign-window-name");
    }
  }
  const stores = { local: localStorage, session: sessionStorage };
  const records = entries.map((entry, index) => {
    const storage = stores[entry.area];
    const current = original.get.call(storage, entry.key);
    const saved = previous?.entries[index];
    const before = saved ? saved.before : current;
    if (saved && current !== saved.last)
      failures.push("remount-ownership-conflict");
    if (entry.intent === "draft" && before !== null)
      failures.push("preexisting-draft");
    return {
      ...entry,
      storage,
      before,
      last: saved ? saved.last : before,
      writes: saved?.writes ?? 0,
      failedWrites: saved?.failedWrites ?? 0,
    };
  });
  const sync = () => {
    if (!continuation) return;
    if (ownedName !== undefined && globalThis.name !== ownedName) {
      failures.push("window-name-ownership-conflict");
      return;
    }
    if (ownedName === undefined && globalThis.name) return;
    ownedName = JSON.stringify({
      kind: "s3-guard-local-lease",
      nonce: continuation,
      closed,
      failures,
      entries: records.map(
        ({ area, key, intent, before, last, writes, failedWrites }) => ({
          area,
          key,
          intent,
          before,
          last,
          writes,
          failedWrites,
        }),
      ),
    });
    globalThis.name = ownedName;
  };
  sync();
  const find = (storage, key) =>
    records.find((r) => r.storage === storage && r.key === key);
  const change = (storage, key, value, remove) => {
    const record = find(storage, key);
    if (!record)
      return remove
        ? original.remove.call(storage, key)
        : original.set.call(storage, key, value);
    if (continuation && globalThis.name !== ownedName)
      failures.push("window-name-ownership-conflict");
    if (closed) failures.push("write-after-restore");
    if (closed || failures.length)
      throw new DOMException("Owned storage unavailable", "InvalidStateError");
    if (original.get.call(storage, key) !== record.last) {
      failures.push("ownership-conflict");
      throw new DOMException("Owned storage changed", "InvalidStateError");
    }
    if (!remove && failWrite) {
      record.failedWrites++;
      sync();
      throw new DOMException(
        "Owned storage test failure",
        "QuotaExceededError",
      );
    }
    if (remove) original.remove.call(storage, key);
    else original.set.call(storage, key, value);
    record.last = original.get.call(storage, key);
    record.writes++;
    sync();
  };
  Object.defineProperties(Storage.prototype, {
    setItem: {
      configurable: false,
      writable: false,
      value(key, value) {
        return change(this, String(key), String(value), false);
      },
    },
    removeItem: {
      configurable: false,
      writable: false,
      value(key) {
        return change(this, String(key), null, true);
      },
    },
    clear: {
      configurable: false,
      writable: false,
      value() {
        failures.push("global-clear-refused");
        throw new DOMException(
          "Global clear forbidden in owned attempt",
          "InvalidStateError",
        );
      },
    },
  });
  const summary = () => ({
    closed,
    failures: [...failures],
    entries: records.map((r) => ({
      area: r.area,
      intent: r.intent,
      preexisting: r.before !== null,
      writes: r.writes,
      failedWrites: r.failedWrites,
      restored: closed && original.get.call(r.storage, r.key) === r.before,
    })),
  });
  Object.defineProperty(globalThis, "__s3LocalStateLease", {
    value: Object.freeze({
      summary,
      restore() {
        if (closed) return summary();
        closed = true;
        for (const r of records) {
          // Failed prestate admission never acquired ownership.
          if (!r.writes) continue;
          if (original.get.call(r.storage, r.key) !== r.last) {
            failures.push("restore-conflict");
            continue;
          }
          try {
            if (r.before === null) original.remove.call(r.storage, r.key);
            else original.set.call(r.storage, r.key, r.before);
          } catch {
            failures.push("restore-failed");
          }
        }
        if (continuation) {
          if (globalThis.name === ownedName) globalThis.name = "";
          else failures.push("window-name-restore-conflict");
        }
        return summary();
      },
    }),
  });
}

export async function prepareLocalState(
  context,
  { base, entries, failWrite = false, continuation },
) {
  if (
    !Array.isArray(entries) ||
    new Set(entries.map((e) => `${e.area}:${e.key}`)).size !== entries.length ||
    entries.some(
      (e) =>
        !["local", "session"].includes(e.area) ||
        !["draft", "preference"].includes(e.intent) ||
        typeof e.key !== "string" ||
        !e.key,
    )
  )
    throw Error("Invalid exact local-state inventory");
  if (
    failWrite &&
    (entries.length !== 1 ||
      entries[0].intent !== "draft" ||
      !entries[0].key.startsWith("fg-product:"))
  )
    throw Error("Storage failure requires exact owned product draft");
  if (continuation !== undefined && !/^[0-9a-f-]{36}$/.test(continuation))
    throw Error("Guard lease continuation must be attempt-owned");
  await context.addInitScript(installLocalStateLease, {
    origin: new URL(base).origin,
    entries,
    failWrite,
    continuation,
  });
}

export async function localStateCheckpoint(page, restore = false) {
  const value = await page.evaluate((closing) => {
    const lease = globalThis.__s3LocalStateLease;
    return closing ? lease?.restore() : lease?.summary();
  }, restore);
  if (
    !value ||
    value.failures.length ||
    (restore && (!value.closed || value.entries.some((r) => !r.restored)))
  )
    throw Error("Owned local-state accounting unsafe");
  return value;
}
