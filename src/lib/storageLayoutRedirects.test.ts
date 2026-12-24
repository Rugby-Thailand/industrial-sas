import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { expect, it } from "vitest";

import { storageLayoutRedirects } from "./storageLayoutRedirects";

const answer = async (path: string) => {
  const response = await unstable_getResponseFromNextConfig({
    url: `https://app.test${path}`,
    nextConfig: { redirects: async () => storageLayoutRedirects() },
  });
  const to = response.headers.get("location");
  if (to === null) return null;
  const { pathname, search } = new URL(to, "https://app.test");
  return { status: response.status, to: pathname + search };
};

const OLD = "master-data/storage-layouts";

it.each([
  [`/en/${OLD}`, "/en/storage-map"],
  [`/th/${OLD}`, "/th/storage-map"],
  [`/th/${OLD}/new`, "/th/storage-map"],
  [`/en/${OLD}/b1`, "/en/storage-map?building=b1"],
  [`/th/${OLD}/b1/review`, "/th/storage-map?building=b1"],
  [`/en/${OLD}/b1/floors/4`, "/en/storage-map?building=b1"],
  [
    `/en/${OLD}/n575kryc3hp4e788hyc7pab4`,
    "/en/storage-map?building=n575kryc3hp4e788hyc7pab4hh8f1vgv",
  ],
])("sends %s to %s", async (from, to) => {
  // Temporary, so a browser asks again if the map ever moves.
  expect(await answer(from)).toEqual({ status: 307, to });
});

it("leaves the list of locations and other languages' paths alone", async () => {
  expect(await answer(`/en/${OLD}/locations`)).toBeNull();
  expect(await answer(`/en/${OLD}/locations?locations=%7B%7D`)).toBeNull();
  expect(await answer(`/fr/${OLD}`)).toBeNull();
  expect(await answer("/en/storage-map")).toBeNull();
});
