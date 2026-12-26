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
  ["/en/finished-goods/pallets/p1", "/en/storage-map?at=pallet&id=p1"],
  ["/th/finished-goods/pallets/p1/measure", "/th/storage-map?at=pallet&id=p1"],
  ["/en/finished-goods/pallets/p1/storage", "/en/storage-map?at=pallet&id=p1"],
  ["/en/finished-goods/pallets/p1/stack", "/en/storage-map?at=pallet&id=p1"],
  ["/en/finished-goods/packages/scan", "/en/storage-map?at=todo&tab=put"],
])("sends %s to %s", async (from, to) => {
  // Temporary, so a browser asks again if the map ever moves.
  expect(await answer(from)).toEqual({ status: 307, to });
});

it.each([
  [
    "/th/finished-goods/pallets/p1/move?warehouseId=w2",
    "/th/storage-map",
    { at: "pallet", id: "p1", warehouseId: "w2" },
  ],
  [
    "/en/finished-goods/packages/scan?warehouseId=w2",
    "/en/storage-map",
    { at: "todo", tab: "put", warehouseId: "w2" },
  ],
])("keeps the rest of the query of %s", async (from, path, query) => {
  const to = new URL((await answer(from))!.to, "https://app.test");
  expect(to.pathname).toBe(path);
  expect(Object.fromEntries(to.searchParams)).toMatchObject(query);
});

it("leaves the list of locations and other languages' paths alone", async () => {
  expect(await answer(`/en/${OLD}/locations`)).toBeNull();
  expect(await answer(`/en/${OLD}/locations?locations=%7B%7D`)).toBeNull();
  expect(await answer(`/fr/${OLD}`)).toBeNull();
  expect(await answer("/en/storage-map")).toBeNull();
  expect(await answer("/en/finished-goods/products/p1")).toBeNull();
});
