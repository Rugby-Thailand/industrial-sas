import { api } from "../../../convex/_generated/api";

import { typedClientRef, type RefValue } from "./clientRef";

/** What the storage map reads. The commands of each part are below their part. */
export const stockBoardRefs = {
  buildings: typedClientRef(api.stock.board.buildings),
  layout: typedClientRef(api.stock.board.layout),
  stock: typedClientRef(api.stock.board.stock),
  marks: typedClientRef(api.stock.board.marks),
  rules: typedClientRef(api.stock.board.rules),
  unplaced: typedClientRef(api.stock.board.unplaced),
  products: typedClientRef(api.stock.board.products),
  find: typedClientRef(api.stock.board.find),
};

export type StockBuilding = RefValue<typeof stockBoardRefs.buildings>[number];
export type StockLayout = NonNullable<RefValue<typeof stockBoardRefs.layout>>;
export type StockPart = NonNullable<RefValue<typeof stockBoardRefs.stock>>;
export type StockMarks = NonNullable<RefValue<typeof stockBoardRefs.marks>>;
export type StockUnplaced = NonNullable<
  RefValue<typeof stockBoardRefs.unplaced>
>;
export type StockFound = NonNullable<RefValue<typeof stockBoardRefs.find>>;

/** The layouts the team keeps in code, and the sizes measured on site. */
export const layoutPlanRefs = {
  list: typedClientRef(api.storageLayouts.plans.list),
  apply: typedClientRef(api.storageLayouts.plans.apply),
  tryMeasures: typedClientRef(api.storageLayouts.plans.tryMeasures),
  setMeasures: typedClientRef(api.storageLayouts.plans.setMeasures),
};
export type LayoutPlan = RefValue<typeof layoutPlanRefs.list>[number];

/** Pallets by hand: put away, measure, correct, hold, take out, find again. */
export const palletRefs = {
  pallet: typedClientRef(api.stock.handling.pallet),
  place: typedClientRef(api.stock.handling.place),
  putAway: typedClientRef(api.stock.handling.putAway),
  putAwayMany: typedClientRef(api.stock.handling.putAwayMany),
  confirm: typedClientRef(api.stock.handling.confirm),
  release: typedClientRef(api.stock.handling.release),
  setSize: typedClientRef(api.stock.handling.setSize),
  addPallets: typedClientRef(api.stock.handling.addPallets),
  correct: typedClientRef(api.stock.handling.correct),
  hold: typedClientRef(api.stock.handling.hold),
  takeOut: typedClientRef(api.stock.handling.takeOut),
  takePieces: typedClientRef(api.stock.handling.takePieces),
  found: typedClientRef(api.stock.handling.found),
  writeOffMissing: typedClientRef(api.stock.handling.writeOffMissing),
};
export type PalletPage = NonNullable<RefValue<typeof palletRefs.pallet>>;
export type PlacePage = NonNullable<RefValue<typeof palletRefs.place>>;

export const moveRefs = {
  list: typedClientRef(api.stock.moves.list),
  plan: typedClientRef(api.stock.moves.plan),
  moveNow: typedClientRef(api.stock.moves.moveNow),
  pickUp: typedClientRef(api.stock.moves.pickUp),
  putBack: typedClientRef(api.stock.moves.putBack),
  cancel: typedClientRef(api.stock.moves.cancel),
  arrive: typedClientRef(api.stock.moves.arrive),
  note: typedClientRef(api.stock.moves.note),
};
export type OpenMove = RefValue<typeof moveRefs.list>["items"][number];

export const placeSettingsRefs = {
  save: typedClientRef(api.stock.placeSettings.save),
};

export const problemRefs = {
  list: typedClientRef(api.stock.problems.list),
  report: typedClientRef(api.stock.problems.report),
  settle: typedClientRef(api.stock.problems.settle),
};
export type Problem = RefValue<typeof problemRefs.list>["items"][number];

export const historyRefs = {
  entries: typedClientRef(api.stock.history.entries),
  entry: typedClientRef(api.stock.history.entry),
  about: typedClientRef(api.stock.history.about),
  undo: typedClientRef(api.stock.history.undo),
};
export type HistoryLine = RefValue<typeof historyRefs.entries>["items"][number];
export type HistoryEntry = NonNullable<RefValue<typeof historyRefs.entry>>;
