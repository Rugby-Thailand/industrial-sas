/** The old paper sheet that follows the sticker for some customers. */
import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/providers/WorkspaceProvider", () => ({
  useWorkspace: () => ({ organization: { timezone: "Asia/Bangkok" } }),
}));

import type { StickerPallet } from "@/lib/convex/stockApi";
import { DEFAULT_STICKER } from "../../../convex/model/stock/prints";
import { Sticker } from "./Sticker";
import { StickerPrint } from "./StickerPrint";

const pallet = (code: string, more: object = {}, job: object = {}) =>
  ({
    ...{ id: code, rev: 1, code, pieces: 400, undone: false, open: true },
    packedAt: Date.parse("2026-12-14T20:00:00Z"),
    product: { productId: "p", sku: "BOX-1", name: "กล่อง RSC", unit: "ใบ" },
    barcode: "BOX-RSC450-01",
    job: {
      ...{ id: "job", number: "FO69120145", deliveryOn: "2026-12-28" },
      customer: { id: "c", name: "PROTERIAL", colour: null, company: null },
      ...{ ordered: 1_200, here: 400, left: 0, no: 3, madeOn: null },
      ...{ sheet: true, ...job },
    },
    ...{ shares: [], here: true, next: null, ...more },
  }) as unknown as StickerPallet;

beforeEach(() => {
  vi.stubGlobal("print", vi.fn());
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve(), load: () => Promise.resolve([]) },
  });
});

/** What comes out of the printer, page by page. */
async function pages(pallets: readonly StickerPallet[], copies: 1 | 2 = 1) {
  const done = vi.fn();
  render(
    <StickerPrint
      pallets={pallets}
      style={{ ...DEFAULT_STICKER, copies }}
      onDone={done}
    />,
  );
  await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
  const root = document.querySelector("[data-print-root]")!;
  const all = [...root.children]
    .filter(({ tagName }) => tagName !== "STYLE")
    .map((page) => ({
      sticker: page
        .querySelector("[data-sticker]")
        ?.getAttribute("data-sticker"),
      sheet: page
        .querySelector("[data-old-sheet]")
        ?.getAttribute("data-old-sheet"),
      text: page.textContent ?? "",
    }));
  fireEvent(window, new Event("afterprint"));
  expect(done).toHaveBeenCalledTimes(1);
  return all;
}

it("says for whom it is kept while there is no day, on both papers", async () => {
  const style = { ...DEFAULT_STICKER, customer: false };
  const none = pallet("P-000001", {}, { deliveryOn: null });
  const papers = await pages([none]);
  const sheet = papers.find((page) => page.sheet);
  const sticker = papers.find((page) => page.sticker);
  expect(sticker!.text).toContain("เก็บไว้ให้PROTERIAL");
  expect(sheet!.text).toContain("ยังไม่มีวัน");
  expect(`${sheet!.text}${sticker!.text}`).not.toMatch(/Invalid|1970|2513/);
  // Also for a business that leaves the customer off its stickers.
  const { container } = render(
    <Sticker pallet={none} timeZone="Asia/Bangkok" style={style} />,
  );
  expect(container.querySelector("[data-kept]")).toHaveTextContent("PROTERIAL");
});

it("follows the sticker of a customer who wants it, and no other", async () => {
  const all = await pages([
    pallet("P-000001"),
    pallet("P-000002", {}, { sheet: false }),
    pallet("P-000003", { job: null }),
  ]);
  expect(all.map(({ sticker, sheet }) => sheet ?? sticker)).toEqual([
    "P-000001",
    "P-000001",
    "P-000002",
    "P-000003",
  ]);
  expect(all.map(({ sheet }) => sheet !== undefined)).toEqual([
    ...[false, true, false, false],
  ]);
});

it("says what the sheet FM-PD-02 says", async () => {
  const [, sheet] = await pages([pallet("P-000001")]);
  for (const text of [
    "JOB NO.",
    "FO69120145",
    "PROTERIAL",
    "กล่อง RSC",
    "BOX-RSC450-01",
    "QUANTITY (ใบ)",
    "400",
    "วันที่ส่งสินค้า28/12/2569",
    // The day it was packed in Thailand, not the day before in London.
    "วันที่ผลิต15/12/2569",
    "P-000001",
  ])
    expect(sheet!.text).toContain(text);
});

it("comes once also with two stickers, and says the day on the job's sheet", async () => {
  const all = await pages(
    [pallet("P-000001", {}, { madeOn: "2026-12-10" })],
    2,
  );
  expect(all.map(({ sheet }) => sheet !== undefined)).toEqual([
    ...[false, false, true],
  ]);
  expect(all[2]!.text).toContain("วันที่ผลิต10/12/2569");
});

it("names every job that shares the pallet, with its pieces", async () => {
  const shares = [
    { id: "a", number: "FO-11", no: 1, pieces: 300 },
    { id: "b", number: "FO-12", no: 1, pieces: 100 },
  ];
  const [, sheet] = await pages([pallet("P-000001", { shares })]);
  expect(sheet!.text).toContain("FO-11300");
  expect(sheet!.text).toContain("FO-12100");
});
