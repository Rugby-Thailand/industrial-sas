import { expect, it } from "vitest";

import { readPosition } from "./places";

it("reads a position as map apps copy it, and nothing that is not one", () => {
  const bangkok = { latitude: 13.7563, longitude: 100.5018 };
  for (const text of [
    "13.7563, 100.5018",
    " 13.7563,100.5018 ",
    "13.7563 100.5018",
    "(13.7563, 100.5018)",
  ])
    expect(readPosition(text)).toEqual(bangkok);
  expect(readPosition("-33.9, 18.4")).toEqual({
    latitude: -33.9,
    longitude: 18.4,
  });
  for (const text of [
    "",
    "13.7563",
    "100.5018, 13.7563",
    "13.7563, 200",
    "https://maps.example/13.7563,100.5018",
    "Front gate",
  ])
    expect(readPosition(text)).toBeNull();
});
