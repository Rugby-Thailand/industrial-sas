import type { NextConfig } from "next";

import { ROUTES } from "./navigation";
import { mapPutAwayPath } from "./storageMapPaths";

type Redirects = Awaited<ReturnType<NonNullable<NextConfig["redirects"]>>>;

const LOCALE = "/:locale(th|en)";
const OLD = `${LOCALE}/master-data/storage-layouts`;
const PALLET = `${LOCALE}/finished-goods/pallets/:pallet`;
const MAP = `/:locale${ROUTES.storageMap}`;

/**
 * Pages the storage map replaced, whose addresses are in bookmarks and
 * messages. The layout editor's open the map, at the building when the address
 * names one; the list of locations below the same path is a page of its own
 * and stays. A pallet's pages open the map at that pallet, and the package
 * scan opens what waits for a spot. Next adds the rest of the query, such as
 * the warehouse.
 */
export const storageLayoutRedirects = (): Redirects =>
  [
    { source: OLD, destination: MAP },
    { source: `${OLD}/new`, destination: MAP },
    // A link that was sent out with the last letters cut off.
    {
      source: `${OLD}/n575kryc3hp4e788hyc7pab4`,
      destination: `${MAP}?building=n575kryc3hp4e788hyc7pab4hh8f1vgv`,
    },
    {
      source: `${OLD}/:building((?!locations$)[^/]+)`,
      destination: `${MAP}?building=:building`,
    },
    {
      source: `${OLD}/:building/:page(review|floors)/:rest*`,
      destination: `${MAP}?building=:building`,
    },
    { source: PALLET, destination: `${MAP}?at=pallet&id=:pallet` },
    {
      source: `${PALLET}/:page(measure|storage|move|stack)`,
      destination: `${MAP}?at=pallet&id=:pallet`,
    },
    {
      source: `${LOCALE}/finished-goods/packages/scan`,
      destination: `/:locale${mapPutAwayPath()}`,
    },
  ].map((rule) => ({ ...rule, permanent: false }));
