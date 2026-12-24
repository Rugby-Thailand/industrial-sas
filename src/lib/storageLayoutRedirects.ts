import type { NextConfig } from "next";

import { ROUTES } from "./navigation";

type Redirects = Awaited<ReturnType<NonNullable<NextConfig["redirects"]>>>;

const OLD = "/:locale(th|en)/master-data/storage-layouts";
const MAP = `/:locale${ROUTES.storageMap}`;

/**
 * The layout editor's addresses are in bookmarks and messages. They open the
 * storage map, at the building when the address names one. The list of
 * locations below the same path is a page of its own and stays.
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
  ].map((rule) => ({ ...rule, permanent: false }));
