"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { PackingScreen } from "@/features/finishedGoods/PackingScreen";
import { BatchLabelSheet } from "@/features/finishedGoods/BatchLabelSheet";
import { finishedGoodProduct } from "@tests/fixtures/finished-goods-ui";
import {
  PackingBatchFixtureContext,
  PackingReadFixtureContext,
} from "./storageConvexStub";
import { CatalogueWorkspaceContext } from "./storageWorkspaceStub";

/**
 * Synthetic backend for a created batch whose units become moving (A),
 * stored (B) and held by a reserved placement (C) while D stays eligible.
 * State lives in sessionStorage so reloads behave like a lost response and a
 * remount. Nothing leaves the browser.
 */
type Unit = {
  _id: string;
  code: string;
  quantity: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
};
type Revision = { units: Unit[]; packages: Record<string, unknown>[] };
type Server = {
  current: number;
  locked: boolean;
  revisions: Record<number, Revision>;
  receipts: Record<string, { documentId: string; revision: number }>;
};
const SERVER = "packing-locked-server";
const LIVE = "packing-locked-live";
export const LOCKED_CALLS = "packing-locked-calls";
export const LOSE_NEXT = "packing-locked-lose-next";
export const DELAY_MS = "packing-locked-delay";
/** Moving, stored and reserved-placement holds; D has none. */
const holds: Record<string, string> = {
  A: "MOVING",
  B: "STORED",
  C: "RESERVED",
};
const dims = { lengthMm: 1000, widthMm: 1000, heightMm: 1000 };
const unit = (id: string, extra: Partial<Unit> = {}): Unit => ({
  _id: id,
  code: `P-${id}`,
  quantity: 25,
  ...dims,
  ...extra,
});
const packageOf = (u: Unit) => ({
  quantity: u.quantity,
  lengthMm: u.lengthMm,
  widthMm: u.widthMm,
  heightMm: u.heightMm,
  dimensionsChecked: true,
});
function initial(): Server {
  const units = ["A", "B", "C", "D"].map((id) => unit(id));
  return {
    current: 1,
    locked: false,
    revisions: { 1: { units, packages: units.map(packageOf) } },
    receipts: {},
  };
}
const read = (): Server =>
  JSON.parse(sessionStorage.getItem(SERVER) ?? "null") ?? initial();
const write = (server: Server) =>
  sessionStorage.setItem(SERVER, JSON.stringify(server));
const live = () => Number(sessionStorage.getItem(LIVE) ?? "1");
const editable = (server: Server, id: string) =>
  !(server.locked && id in holds);

async function repackAvailable(args: {
  requestId: string;
  expectedRevision: number;
  unitIds: string[];
  packages: (Record<string, unknown> & { quantity: number })[];
}) {
  const calls = JSON.parse(sessionStorage.getItem(LOCKED_CALLS) ?? "[]");
  sessionStorage.setItem(LOCKED_CALLS, JSON.stringify([...calls, args]));
  const delay = Number(sessionStorage.getItem(DELAY_MS) ?? "0");
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  const server = read();
  const replay = server.receipts[args.requestId];
  if (replay)
    return {
      ok: true,
      requestId: args.requestId,
      value: { written: true, documentId: replay.documentId, replayed: true },
    };
  const refuse = (code: string) => ({
    ok: true,
    requestId: args.requestId,
    value: { written: false, error: { code } },
  });
  if (args.expectedRevision !== server.current) return refuse("STALE_REVISION");
  if (args.unitIds.some((id) => !editable(server, id)))
    return refuse("BATCH_NOT_EDITABLE");
  const now = server.revisions[server.current]!;
  const retained = now.units.filter((u) => !args.unitIds.includes(u._id));
  const created = args.packages.map((p, i) =>
    unit(`N${server.current + 1}${i}`, {
      quantity: p.quantity,
      lengthMm: Number(p.lengthMm),
      widthMm: Number(p.widthMm),
      heightMm: Number(p.heightMm),
    }),
  );
  const revision = server.current + 1;
  const documentId = `receipt-${revision}`;
  write({
    ...server,
    current: revision,
    revisions: {
      ...server.revisions,
      [revision]: {
        units: [...retained, ...created],
        packages: [...retained.map(packageOf), ...args.packages],
      },
    },
    receipts: {
      ...server.receipts,
      [args.requestId]: { documentId, revision },
    },
  });
  if (sessionStorage.getItem(LOSE_NEXT)) {
    sessionStorage.removeItem(LOSE_NEXT);
    // The write committed, but its response never arrives.
    throw new Error("Fixture lost the response");
  }
  return {
    ok: true,
    requestId: args.requestId,
    value: { written: true, documentId, replayed: false },
  };
}
const noop = () => () => {};
function snapshot(_tick: number) {
  return { server: read(), revision: live() };
}
declare global {
  interface Window {
    __packingFixtureRepack?: typeof repackAvailable;
  }
}

export function PackingLockedFixture({
  showLabels = false,
}: {
  readonly showLabels?: boolean;
} = {}) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    window.__packingFixtureRepack = repackAvailable;
    const refresh = () => setTick((n) => n + 1);
    const lock = () => {
      write({ ...read(), locked: true });
      refresh();
    };
    const sync = () => {
      sessionStorage.setItem(LIVE, String(read().current));
      refresh();
    };
    window.addEventListener("packing-fixture-lock", lock);
    window.addEventListener("packing-fixture-sync", sync);
    return () => {
      window.removeEventListener("packing-fixture-lock", lock);
      window.removeEventListener("packing-fixture-sync", sync);
    };
  }, []);
  // Client only: the synthetic backend lives in sessionStorage.
  const ready = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  if (!ready) return null;
  // `tick` keeps these sessionStorage reads reactive under React Compiler.
  const { server, revision } = snapshot(tick);
  const shown = server.revisions[revision] ?? server.revisions[1]!;
  const batch = {
    _id: "fixture-packing-locked",
    warehouseId: "fixture-warehouse",
    productId: finishedGoodProduct._id,
    status: "CREATED",
    revision,
    totalQuantity: 100,
    storageFormat: "PALLET",
    splitMode: revision === 1 ? "CAPACITY" : "MANUAL",
    ...(revision === 1 ? { capacity: 25 } : {}),
    packages: shown.packages,
  };
  const units = shown.units.map((u) => ({
    ...u,
    editable: editable(server, u._id),
  }));
  const labels = (name: string, args: unknown) => {
    if (name !== "finishedGoods/batchManagement:replacementLabels")
      return undefined;
    const receiptId = (args as { receiptId?: string }).receiptId;
    const receipt = Object.values(server.receipts).find(
      (r) => r.documentId === receiptId,
    );
    if (!receipt) return { ok: true, value: null };
    const before = server.revisions[receipt.revision - 1]!.units;
    const after = server.revisions[receipt.revision]!.units;
    const describe = (u: Unit) => ({
      id: u._id,
      code: u.code,
      quantity: u.quantity,
    });
    return {
      ok: true,
      value: {
        revision: receipt.revision,
        retired: before
          .filter((u) => !after.some((a) => a._id === u._id))
          .map(describe),
        replacements: after
          .filter((u) => !before.some((b) => b._id === u._id))
          .map(describe),
      },
    };
  };
  return (
    <CatalogueWorkspaceContext.Provider value={true}>
      <PackingReadFixtureContext.Provider value={labels}>
        <PackingBatchFixtureContext.Provider
          value={{
            ok: true,
            value: {
              batch,
              editable: units.every((u) => u.editable),
              units,
              product: {
                ...finishedGoodProduct,
                warehouseId: batch.warehouseId,
              },
            },
          }}
        >
          {showLabels ? (
            <BatchLabelSheet batchId={batch._id} />
          ) : (
            <PackingScreen batchId={batch._id} />
          )}
        </PackingBatchFixtureContext.Provider>
      </PackingReadFixtureContext.Provider>
    </CatalogueWorkspaceContext.Provider>
  );
}
