import { expect, it } from "vitest";

import { convexSiteOrigin } from "./siteOrigin";

it.each([
  [
    "https://one.convex.site/",
    "https://two.convex.cloud",
    "https://one.convex.site",
  ],
  [undefined, "https://two.convex.cloud", "https://two.convex.site"],
  [" ", " https://two.convex.cloud/ ", "https://two.convex.site"],
  ["http://127.0.0.1:3211", "http://127.0.0.1:3210", "http://127.0.0.1:3211"],
  ["", "", undefined],
  ["", "not an address", undefined],
])("of %j and %j is %j", (site, cloud, origin) => {
  expect(convexSiteOrigin(site, cloud)).toBe(origin);
});

it("works without URL.canParse (iOS 16 and older browsers)", () => {
  const original = URL.canParse;
  Object.defineProperty(URL, "canParse", {
    value: undefined,
    configurable: true,
    writable: true,
  });
  try {
    expect(convexSiteOrigin(undefined, "https://two.convex.cloud")).toBe(
      "https://two.convex.site",
    );
    expect(convexSiteOrigin("", "not an address")).toBeUndefined();
  } finally {
    Object.defineProperty(URL, "canParse", {
      value: original,
      configurable: true,
      writable: true,
    });
  }
});
