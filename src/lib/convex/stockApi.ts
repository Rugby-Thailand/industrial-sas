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
  setPoleHeight: typedClientRef(api.stock.handling.setPoleHeight),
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
  people: typedClientRef(api.stock.history.people),
  entry: typedClientRef(api.stock.history.entry),
  about: typedClientRef(api.stock.history.about),
  undo: typedClientRef(api.stock.history.undo),
};
export type HistoryLine = RefValue<typeof historyRefs.entries>["items"][number];
export type HistoryEntry = NonNullable<RefValue<typeof historyRefs.entry>>;

/** Goods that leave: what is planned, booked, loaded and sent. */
export const shipmentRefs = {
  list: typedClientRef(api.stock.shipments.list),
  get: typedClientRef(api.stock.shipments.get),
  pick: typedClientRef(api.stock.shipments.pick),
  save: typedClientRef(api.stock.shipments.save),
  cancel: typedClientRef(api.stock.shipments.cancel),
  fill: typedClientRef(api.stock.shipments.fill),
  bringOut: typedClientRef(api.stock.shipments.bringOut),
  tick: typedClientRef(api.stock.shipments.tick),
  send: typedClientRef(api.stock.shipments.send),
  sent: typedClientRef(api.stock.shipments.sent),
  dispatch: typedClientRef(api.stock.shipments.dispatch),
};
export type ShipmentPage = NonNullable<RefValue<typeof shipmentRefs.get>>;
export type DeliveryNote = NonNullable<RefValue<typeof shipmentRefs.dispatch>>;

/** Jobs that are packed on pallets, not on paper sheets. */
/** Old paper sheets that become pallets. */
export const oldSheetRefs = {
  sheets: typedClientRef(api.stock.jobsFromSheets.sheets),
  convert: typedClientRef(api.stock.jobsFromSheets.convert),
};
export type OldSheets = NonNullable<RefValue<typeof oldSheetRefs.sheets>>;
export type OldSheet = OldSheets["sheets"][number];
export const packJobRefs = {
  list: typedClientRef(api.stock.jobs.list),
  get: typedClientRef(api.stock.jobs.get),
  create: typedClientRef(api.stock.jobs.create),
  change: typedClientRef(api.stock.jobs.change),
  finish: typedClientRef(api.stock.jobs.finish),
  sheetMatch: typedClientRef(api.stock.jobs.sheetMatch),
  addFromPhoto: typedClientRef(api.stock.jobs.addFromPhoto),
  takeBack: typedClientRef(api.stock.jobs.takeBack),
};
/** Jobs from another system, such as a file. */
export const jobImportRefs = {
  check: typedClientRef(api.stock.jobsImport.check),
  run: typedClientRef(api.stock.jobsImport.run),
  recent: typedClientRef(api.stock.jobsImport.recent),
  takeBackPlan: typedClientRef(api.stock.jobsImport.takeBackPlan),
  takeBack: typedClientRef(api.stock.jobsImport.takeBack),
};
export type PackJob = RefValue<typeof packJobRefs.list>["items"][number];
/** What the paper form said of a job, for Quality. */
export const jobRecordRef = typedClientRef(api.stock.jobRecord.read);
export type JobRecordPage = NonNullable<RefValue<typeof jobRecordRef>>;

/** The packing bay: a full pallet gets its number and its job. */
export const packingRefs = {
  bay: typedClientRef(api.stock.packing.bay),
  stickers: typedClientRef(api.stock.packing.stickers),
  find: typedClientRef(api.stock.packing.find),
  full: typedClientRef(api.stock.packing.full),
  change: typedClientRef(api.stock.packing.change),
  machineDone: typedClientRef(api.stock.packing.machineDone),
};
/** Printing at a packing bay's station, and what stands on the sticker. */
export const printRefs = {
  settings: typedClientRef(api.stock.prints.settings),
  saveSettings: typedClientRef(api.stock.prints.saveSettings),
  watch: typedClientRef(api.stock.prints.watch),
  waiting: typedClientRef(api.stock.prints.waiting),
  ask: typedClientRef(api.stock.prints.ask),
  cancel: typedClientRef(api.stock.prints.cancel),
  claim: typedClientRef(api.stock.prints.claim),
  done: typedClientRef(api.stock.prints.done),
};
export type PrintSettings = NonNullable<RefValue<typeof printRefs.settings>>;
export type PrintWatch = NonNullable<RefValue<typeof printRefs.watch>>;
export type PrintList = NonNullable<RefValue<typeof printRefs.waiting>>;
export type PackBay = NonNullable<RefValue<typeof packingRefs.bay>>;
export type JobPallet = PackBay["items"][number];
export type StickerPage = NonNullable<RefValue<typeof packingRefs.stickers>>;
export type StickerPallet = StickerPage["pallets"][number];

/** Storing with a phone: what comes next for a pallet, and a spot for it. */
export const storingRefs = {
  spotFor: typedClientRef(api.stock.storing.spotFor),
  suggest: typedClientRef(api.stock.storing.suggest),
};
export type StorePage = NonNullable<RefValue<typeof storingRefs.spotFor>>;
export type StorePallet = NonNullable<StorePage["pallet"]>;
export type StoreSuggestion = NonNullable<RefValue<typeof storingRefs.suggest>>;

/** Trucks that are filled without a plan. */
export const loadRefs = {
  screen: typedClientRef(api.stock.loads.screen),
  open: typedClientRef(api.stock.loads.open),
  left: typedClientRef(api.stock.loads.left),
  put: typedClientRef(api.stock.loads.put),
  takeOff: typedClientRef(api.stock.loads.takeOff),
  leave: typedClientRef(api.stock.loads.leave),
  takeBack: typedClientRef(api.stock.loads.takeBack),
};
export type LoadPage = NonNullable<RefValue<typeof loadRefs.screen>>;
export type LoadCustomer = LoadPage["rows"][number];
export type LoadPallet = LoadCustomer["pallets"][number];
export type Trucks = RefValue<typeof loadRefs.open>;
export type LeftPage = NonNullable<RefValue<typeof loadRefs.left>>;

/** Fetching the goods of the next truck to the waiting area. */
export const fetchRefs = {
  screen: typedClientRef(api.stock.fetching.screen),
  fetch: typedClientRef(api.stock.fetching.fetch),
};
type FetchPage = RefValue<typeof fetchRefs.screen>;
export type FetchReady = Extract<FetchPage, { kind: "ready" }>;

/** Trucks that the office plans: which jobs, and in the order of the stops. */
export const planRefs = {
  screen: typedClientRef(api.stock.plans.screen),
  jobs: typedClientRef(api.stock.plans.jobs),
  save: typedClientRef(api.stock.plans.save),
  cancel: typedClientRef(api.stock.plans.cancel),
  seen: typedClientRef(api.stock.plans.seen),
};
export type PlanPage = RefValue<typeof planRefs.screen>;
export type PlannedTruck = NonNullable<PlanPage["truck"]>;
export type PlannedStop = PlannedTruck["stops"][number];
export type JobToPlan = RefValue<typeof planRefs.jobs>["jobs"][number];

/** What is on its way to customers, and who of them has it. */
export const roadRefs = {
  list: typedClientRef(api.stock.road.list),
  due: typedClientRef(api.stock.road.due),
  change: typedClientRef(api.stock.road.change),
  delivered: typedClientRef(api.stock.road.delivered),
  notDelivered: typedClientRef(api.stock.road.notDelivered),
};
export type OnTheRoad = RefValue<typeof roadRefs.list>;
export type RoadRow = OnTheRoad["items"][number];

/** What arrived at a customer of a truck that left. */
export const arrivalRefs = {
  truck: typedClientRef(api.stock.arrivals.truck),
  sending: typedClientRef(api.stock.arrivals.sending),
  confirm: typedClientRef(api.stock.arrivals.confirm),
  takeBack: typedClientRef(api.stock.arrivals.takeBack),
};
export type TruckOnTheRoad = NonNullable<RefValue<typeof arrivalRefs.truck>>;
export type SendingPage = NonNullable<RefValue<typeof arrivalRefs.sending>>;
export type ArrivalPallet = SendingPage["pallets"][number];

/** The evening question, the late jobs, and the settings of trucks. */
export const dayCheckRefs = {
  rows: typedClientRef(api.stock.dayChecks.rows),
  question: typedClientRef(api.stock.dayChecks.question),
  answer: typedClientRef(api.stock.dayChecks.answer),
  reopen: typedClientRef(api.stock.dayChecks.reopen),
  settings: typedClientRef(api.stock.dayChecks.settings),
  saveSettings: typedClientRef(api.stock.dayChecks.saveSettings),
};
export type DayRowsPage = RefValue<typeof dayCheckRefs.rows>;
export type EveningQuestion = NonNullable<
  RefValue<typeof dayCheckRefs.question>
>;

/** The start screen of the floor. */
export const floorRefs = {
  today: typedClientRef(api.stock.floor.today),
  seen: typedClientRef(api.stock.floor.seen),
};
export type FloorToday = RefValue<typeof floorRefs.today>;
export type FloorSeen = RefValue<typeof floorRefs.seen>;

/** Goods that come in, and what was kept apart. */
export const deliveryRefs = {
  list: typedClientRef(api.stock.deliveries.list),
  get: typedClientRef(api.stock.deliveries.get),
  save: typedClientRef(api.stock.deliveries.save),
  cancel: typedClientRef(api.stock.deliveries.cancel),
  closeRest: typedClientRef(api.stock.deliveries.closeRest),
  askAll: typedClientRef(api.stock.deliveries.askAll),
  receive: typedClientRef(api.stock.deliveries.receive),
  keptApart: typedClientRef(api.stock.deliveries.keptApart),
  decide: typedClientRef(api.stock.deliveries.decide),
  orders: typedClientRef(api.stock.deliveries.orders),
};
export type DeliveryPage = NonNullable<RefValue<typeof deliveryRefs.get>>;

export const transferRefs = {
  coming: typedClientRef(api.stock.transfers.coming),
  leaving: typedClientRef(api.stock.transfers.leaving),
  arrive: typedClientRef(api.stock.transfers.arrive),
};

/** Shipments that left and deliveries that came, by what their papers say. */
export const paperRefs = { find: typedClientRef(api.stock.papers.find) };

export const returnRefs = {
  returnable: typedClientRef(api.stock.returns.returnable),
  comeBack: typedClientRef(api.stock.returns.comeBack),
};

export const lotRefs = {
  ids: typedClientRef(api.stock.lots.ids),
  get: typedClientRef(api.stock.lots.get),
  check: typedClientRef(api.stock.lots.check),
  save: typedClientRef(api.stock.lots.save),
  give: typedClientRef(api.stock.lots.give),
  hold: typedClientRef(api.stock.lots.hold),
};
export type LotPage = NonNullable<RefValue<typeof lotRefs.get>>;

/** What the stock knows about a product, and its minimum. */
export const stockProductRefs = {
  detail: typedClientRef(api.stock.products.detail),
  minimums: typedClientRef(api.stock.products.minimums),
  save: typedClientRef(api.stock.products.save),
  setMinimum: typedClientRef(api.stock.products.setMinimum),
};
export type ProductPage = NonNullable<RefValue<typeof stockProductRefs.detail>>;
export type StockMinimums = NonNullable<
  RefValue<typeof stockProductRefs.minimums>
>;

export const countRefs = {
  open: typedClientRef(api.stock.counts.open),
  get: typedClientRef(api.stock.counts.get),
  closed: typedClientRef(api.stock.counts.closed),
  start: typedClientRef(api.stock.counts.start),
  startOne: typedClientRef(api.stock.counts.startOne),
  enter: typedClientRef(api.stock.counts.enter),
  mark: typedClientRef(api.stock.counts.mark),
  again: typedClientRef(api.stock.counts.again),
  finish: typedClientRef(api.stock.counts.finish),
  cancel: typedClientRef(api.stock.counts.cancel),
  approve: typedClientRef(api.stock.counts.approve),
};
export type CountPage = NonNullable<RefValue<typeof countRefs.get>>;

export const stockSettingsRefs = {
  get: typedClientRef(api.stock.settings.get),
  save: typedClientRef(api.stock.settings.save),
  saveCustomer: typedClientRef(api.stock.settings.saveCustomer),
  setup: typedClientRef(api.stock.settings.setup),
};

/** Rows for one customer or height, and the colours of the painted pole. */
export const areaRefs = {
  get: typedClientRef(api.stock.areas.get),
  save: typedClientRef(api.stock.areas.save),
};
export type AreasPage = RefValue<typeof areaRefs.get>;

export const stockReportRefs = {
  value: typedClientRef(api.stock.reports.value),
  losses: typedClientRef(api.stock.reports.losses),
  flow: typedClientRef(api.stock.reports.flow),
  historyRows: typedClientRef(api.stock.reports.historyRows),
};

export const stockImportRefs = {
  check: typedClientRef(api.stock.importing.check),
  run: typedClientRef(api.stock.importing.run),
};

export const summaryRefs = {
  mine: typedClientRef(api.stock.summary.mine),
  subscribe: typedClientRef(api.stock.summary.subscribe),
  preview: typedClientRef(api.stock.summary.preview),
};
