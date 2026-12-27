import * as board from "./board";
import * as counts from "./counts";
import * as deliveries from "./deliveries";
import * as handling from "./handling";
import * as importing from "./importing";
import * as jobs from "./jobs";
import * as moves from "./moves";
import * as placeSettings from "./placeSettings";
import * as problems from "./problems";
import * as products from "./products";
import * as shipments from "./shipments";

/** The local seed fills the map through the functions people use. */
export const stockFunctions = {
  board,
  counts,
  deliveries,
  handling,
  importing,
  jobs,
  moves,
  placeSettings,
  problems,
  products,
  shipments,
};

export { zoneStockReader } from "./places";
export { openPlaces } from "./places";
export { MAX_RESEATED, reseatPlace } from "./seating";
export { MAX_PALLETS } from "./shared";
