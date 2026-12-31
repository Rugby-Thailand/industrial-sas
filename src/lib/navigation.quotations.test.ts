/** Quotations are offered to the four people of a quotation, and nobody else. */
import { expect, it } from "vitest";

import {
  ORDER_PERMISSION,
  SALES_PERMISSION,
} from "../../convex/model/authorization/navigationPermissions";
import { canOpenTarget, visibleDesktopNavigation } from "./navigation";
import { STATIC_DESTINATIONS } from "./navigation";
import { matchDestinations } from "./search/matchDestinations";

const KEY = "sales.quotations";
const FOUR = [
  SALES_PERMISSION.contact,
  SALES_PERMISSION.cost,
  SALES_PERMISSION.price,
  SALES_PERMISSION.approve,
];
const everythingElse = [
  ...new Set(STATIC_DESTINATIONS.flatMap((entry) => entry.permissionCodes)),
].filter((code) => !(FOUR as readonly string[]).includes(code));

const NOWHERE = { menu: false, search: false, opens: false };
const offered = (granted: readonly string[]) => ({
  menu: visibleDesktopNavigation(granted).some(({ items }) =>
    items.some((item) => item.key === KEY),
  ),
  search: matchDestinations("ใบเสนอราคา", granted, (entry) => entry.key).some(
    (match) => match.destination.key === KEY,
  ),
  opens: canOpenTarget({ key: KEY }, granted),
});

it.each(FOUR)("offers them with only %s", (code) => {
  expect(offered([code])).toEqual({ menu: true, search: true, opens: true });
});

it("offers them to nobody else, whatever else they may do", () => {
  expect(offered(everythingElse)).toEqual(NOWHERE);
});

it("does not offer them to the Planner, who gets orders without a price", () => {
  expect(offered([ORDER_PERMISSION.plan])).toEqual(NOWHERE);
});
