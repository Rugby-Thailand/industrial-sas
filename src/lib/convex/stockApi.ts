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
