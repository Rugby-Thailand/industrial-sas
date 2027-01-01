/**
 * Quotations are offered to the four people of a quotation and orders to the
 * four of an order, and neither to anybody else.
 */
import { describe, expect, it } from "vitest";

import {
  ORDER_PERMISSION,
  SALES_PERMISSION,
} from "../../convex/model/authorization/navigationPermissions";
import { canOpenTarget, visibleDesktopNavigation } from "./navigation";
import { STATIC_DESTINATIONS } from "./navigation";
import { matchDestinations } from "./search/matchDestinations";

const { contact, cost, price, approve } = SALES_PERMISSION;
const NOWHERE = { menu: false, search: false, opens: false };

describe.each([
  {
    key: "sales.quotations" as const,
    word: "ใบเสนอราคา",
    theirs: [contact, cost, price, approve],
    // The Planner gets orders, without a price.
    notTheirs: ORDER_PERMISSION.plan,
  },
  {
    key: "sales.orders" as const,
    word: "คำสั่งซื้อ",
    theirs: [contact, price, approve, ORDER_PERMISSION.plan],
    notTheirs: cost,
  },
])("$key", ({ key, word, theirs, notTheirs }) => {
  const everythingElse = [
    ...new Set(STATIC_DESTINATIONS.flatMap((entry) => entry.permissionCodes)),
  ].filter((code) => !(theirs as readonly string[]).includes(code));
  const offered = (granted: readonly string[]) => ({
    menu: visibleDesktopNavigation(granted).some(({ items }) =>
      items.some((item) => item.key === key),
    ),
    search: matchDestinations(word, granted, (entry) => entry.key).some(
      (match) => match.destination.key === key,
    ),
    opens: canOpenTarget({ key }, granted),
  });

  it.each(theirs)("is offered with only %s", (code) => {
    expect(offered([code])).toEqual({ menu: true, search: true, opens: true });
  });

  it("is offered to nobody else, whatever else they may do", () => {
    expect(everythingElse).toContain(notTheirs);
    expect(offered(everythingElse)).toEqual(NOWHERE);
  });
});
