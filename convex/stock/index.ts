import * as arrivals from "./arrivals";
import * as board from "./board";
import * as counts from "./counts";
import * as dayChecks from "./dayChecks";
import * as deliveries from "./deliveries";
import * as driver from "./driver";
import * as driverCodes from "./driverCodes";
import * as fetching from "./fetching";
import * as floor from "./floor";
import * as handling from "./handling";
import * as history from "./history";
import * as importing from "./importing";
import * as jobs from "./jobs";
import * as jobsFromSheets from "./jobsFromSheets";
import * as loads from "./loads";
import * as moves from "./moves";
import * as packing from "./packing";
import * as storing from "./storing";
import * as placeSettings from "./placeSettings";
import * as plans from "./plans";
import * as prints from "./prints";
import * as problems from "./problems";
import * as products from "./products";
import * as road from "./road";
import * as settings from "./settings";
import * as shipments from "./shipments";

/** The local seed fills the map through the functions people use. */
export const stockFunctions = {
  arrivals,
  board,
  counts,
  dayChecks,
  deliveries,
  driver,
  driverCodes,
  fetching,
  floor,
  handling,
  history,
  importing,
  jobs,
  jobsFromSheets,
  loads,
  moves,
  packing,
  storing,
  placeSettings,
  plans,
  prints,
  problems,
  products,
  road,
  settings,
  shipments,
};

/** Jobs on pallets that a customer's order makes and changes. */
export {
  addJob,
  changeJob,
  finishJob,
  jobProblem,
  productForJob,
} from "./jobs";
export { freePallets, planFreeing } from "./jobsFreeing";
export { isOnTheWay } from "./ordersTold";
export {
  checked,
  isOnTruck,
  MAX_MOVED,
  keepForJob,
  palletsOfJob,
  planJobSplit,
  readyIn,
  splitJob,
  type JobSplit,
} from "./orderJobs";
/** What of the stock a customer's order gets, and how far it is. */
export {
  arrivalReader,
  bookFromStock,
  dropShipment,
  freeStock,
  shipmentProgress,
} from "./orderStock";
export { changeShipment, planShipment, type Released } from "./orderShipments";
export { readOnceWriter } from "./readOnce";
export { zoneStockReader } from "./places";
export { openPlaces } from "./places";
export { MAX_RESEATED, reseatPlace } from "./seating";
export { MAX_PALLETS } from "./shared";
