"use client";
/**
 * Tab-local synthetic backend for the batch measurement recovery scenario.
 * It mirrors only the command's observable contract: an exact request ID
 * replays its first receipt. `lose-next` applies the write and then drops the
 * response, as a lost network reply would. No real backend is contacted.
 */
const stateKey = "fixture-batch-measure-server";
export const loseNextKey = "fixture-batch-measure-lose-next";
const changed = "fixture-batch-measure-change";
type Unit = {
  _id: string;
  code: string;
  quantity: number;
  status: "AWAITING_PLACEMENT";
  editable: true;
  lockReason: null;
  updatedAt: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
};
type Receipt = {
  ok: true;
  requestId: string;
  value: {
    written: true;
    documentId: string;
    replayed: boolean;
    revision: number;
    applied: string[];
    skipped: { unitId: string; reason: string }[];
  };
};
type State = {
  revision: number;
  units: Unit[];
  receipts: Record<string, Receipt>;
  calls: unknown[];
};
const initial = (): State => ({
  revision: 1,
  units: ["P-201", "P-202", "P-203"].map((code, index) => ({
    _id: `fixture-unit-${index + 1}`,
    code,
    quantity: 10,
    status: "AWAITING_PLACEMENT",
    editable: true,
    lockReason: null,
    updatedAt: 1000,
  })),
  receipts: {},
  calls: [],
});
let cache: { raw: string | null; state: State } | null = null;
export function readMeasureState(): State {
  const raw = sessionStorage.getItem(stateKey);
  if (cache?.raw === raw) return cache.state;
  cache = { raw, state: raw ? (JSON.parse(raw) as State) : initial() };
  return cache.state;
}
function write(state: State) {
  sessionStorage.setItem(stateKey, JSON.stringify(state));
  window.dispatchEvent(new Event(changed));
}
export function subscribeMeasure(listener: () => void) {
  window.addEventListener(changed, listener);
  return () => window.removeEventListener(changed, listener);
}
export function managedBatch(state: State) {
  return {
    ok: true as const,
    value: {
      batch: {
        _id: "fixture-batch",
        warehouseId: "fixture-warehouse",
        productId: "fixture-product",
        revision: state.revision,
        status: "CREATED",
        totalQuantity: 30,
        storageFormat: "BOX",
        splitMode: "MANUAL",
        packages: [],
      },
      product: { _id: "fixture-product", unit: "pieces", name: "Fixture" },
      units: state.units,
    },
  };
}
export async function applyMeasurementDefault(args: {
  requestId: string;
  unitIds: string[];
  lengthMm: number;
  widthMm: number;
  heightMm: number;
}) {
  const state = structuredClone(readMeasureState());
  state.calls.push(args);
  const known = state.receipts[args.requestId];
  if (known) {
    write(state);
    return { ...known, value: { ...known.value, replayed: true } };
  }
  const revision = state.revision + 1;
  const applied = args.unitIds.filter((id) =>
    state.units.some((unit) => unit._id === id && !unit.lengthMm),
  );
  state.units = state.units.map((unit) =>
    applied.includes(unit._id)
      ? {
          ...unit,
          lengthMm: args.lengthMm,
          widthMm: args.widthMm,
          heightMm: args.heightMm,
          updatedAt: unit.updatedAt + 1,
        }
      : unit,
  );
  state.revision = revision;
  const receipt: Receipt = {
    ok: true,
    requestId: args.requestId,
    value: {
      written: true,
      documentId: `fixture-receipt-${revision}`,
      replayed: false,
      revision,
      applied,
      skipped: [],
    },
  };
  state.receipts[args.requestId] = receipt;
  write(state);
  if (sessionStorage.getItem(loseNextKey) === "1") {
    sessionStorage.removeItem(loseNextKey);
    throw new Error("Fixture lost the response");
  }
  return receipt;
}
