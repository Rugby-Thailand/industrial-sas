import { expect, it } from "vitest";

import { withQuery } from "./withQuery";

it("keeps every value of a query, and writes none when there is none", () => {
  expect(withQuery("/th/hr/announcements", {})).toBe("/th/hr/announcements");
  expect(
    withQuery("/th/hr/announcements", {
      notice: "x/y",
      tag: ["a", "b"],
      gone: undefined,
    }),
  ).toBe("/th/hr/announcements?notice=x%2Fy&tag=a&tag=b");
});
