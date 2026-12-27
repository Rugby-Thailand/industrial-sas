/**
 * Old paper sheets of a job, saved the way the office scanned them. The test
 * has to hold the clock: `vi.useFakeTimers({ toFake: ["Date"] })`.
 */
import { vi } from "vitest";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import * as jobScans from "../../convex/finishedGoods/jobScans";
import * as jobsFromSheets from "../../convex/stock/jobsFromSheets";
import type { OldSheets } from "../../src/lib/convex/stockApi";
import { dashboardRows } from "./dashboard-world";
import { usualPallet } from "./pack-jobs";
import {
  call,
  createStockWorld,
  DAY,
  expectAllowed,
  expectWritten,
  type PlaceCode,
  type StockWorldOptions,
} from "./stock-world";

type SheetId = Id<"finishedGoodsJobScans">;

export const thaiDay = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(
    Date.now() + days * DAY,
  );
/** As it is written on a sheet: 28/12/2026. */
export const onSheet = (iso: string) => iso.split("-").reverse().join("/");

export interface SheetOptions {
  readonly number?: string;
  /** Null: nobody said where it stands. */
  readonly at?: PlaceCode | null;
  /** Days since it was scanned. */
  readonly days?: number;
  readonly quantity?: number;
  readonly factoryQuantity?: number;
  readonly customer?: string;
  readonly partName?: string;
  readonly productBarcodeText?: string;
  readonly deliveryDate?: string;
  readonly manufacturingDate?: string;
  /** Left out of the sheet. */
  readonly without?: readonly (keyof SheetOptions)[];
}
export const LEAVES = thaiDay(3);

export async function oldSheetsWorld(options: StockWorldOptions = {}) {
  const world = await createStockWorld(options);
  const { warehouseId, products } = world;
  await usualPallet(world, products.film);
  const customerId = await world.t.run((ctx) =>
    dashboardRows(ctx, world).customer("SIAM", "Siam Print"),
  );
  let requests = 0;
  const ask = (fn: unknown, args: object = {}, subject?: string) =>
    call(
      world,
      fn,
      { warehouseId, requestId: `sheets-${++requests}`, ...args },
      subject,
    );

  /** One sheet: 1,000 of the 3,000 pieces of FO-1, unless something else. */
  const sheet = async (given: SheetOptions = {}): Promise<SheetId> => {
    const { at = "A01", days = 10, without = [], ...said } = given;
    const { number, ...fields } = {
      number: "FO-1",
      quantity: 3_000,
      factoryQuantity: 1_000,
      customer: "Siam Print",
      partName: "Film roll",
      productBarcodeText: "FILM",
      deliveryDate: onSheet(LEAVES),
      ...said,
    };
    const item = Object.fromEntries(
      Object.entries(fields).filter(
        ([key]) => !without.includes(key as keyof SheetOptions),
      ),
    );
    const now = Date.now();
    vi.setSystemTime(now - days * DAY);
    const id = expectWritten(
      await ask(jobScans.saveJobScans, {
        locationText: at ?? "By the door",
        ...(at ? { location: { locationId: world.places[at].id } } : {}),
        items: [{ ...item, factoryOrder: number, source: "MANUAL" }],
      }),
    ) as SheetId;
    vi.setSystemTime(now);
    return id;
  };
  const patch = (id: SheetId, fields: Partial<Doc<"finishedGoodsJobScans">>) =>
    world.t.run((ctx) => ctx.db.patch(id, fields));

  const seen = async (number = "FO-1") =>
    expectAllowed(
      await call(world, jobsFromSheets.sheets, { warehouseId, number }),
    ) as unknown as OldSheets | null;
  /** What the page sends when nothing had to be chosen. */
  const args = async (number = "FO-1", more: object = {}) => {
    const page = (await seen(number))!;
    return {
      number,
      sheets: page.sheets.map(({ id, version }) => ({ id, version })),
      customerId,
      productId: products.film,
      deliveryOn: LEAVES,
      ordered: 3_000,
      ...more,
    };
  };
  const convert = async (number = "FO-1", more: object = {}) =>
    ask(jobsFromSheets.convert, await args(number, more));
  return {
    ...world,
    world,
    customerId,
    ...{ ask, sheet, patch, seen, args, convert },
  };
}
export type OldSheetsWorld = Awaited<ReturnType<typeof oldSheetsWorld>>;
