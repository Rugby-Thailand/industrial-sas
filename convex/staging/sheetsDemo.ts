/**
 * Old paper sheets of the local example data (`stockDemo`), to change into
 * pallets at `/storage-map/sheets`.
 */
import type { Id } from "../_generated/dataModel";
import { addDays } from "../model/hr/calendar";
import type { Call } from "./stockDemo";

interface DemoSheet {
  readonly pieces?: number;
  /** Days from today. */
  readonly leaves: number;
  readonly customer: string;
  /** The SKU of the product, as the bars of the sheet say it. */
  readonly productBarcodeText: string;
}
interface DemoJob {
  readonly number: string;
  readonly quantity: number;
  readonly sheets: readonly DemoSheet[];
}
const STANDS = { customer: "Kanda Motor", productBarcodeText: "DS-01" };
const PAPER = { productBarcodeText: "SP-08" };
const JOBS: readonly DemoJob[] = [
  // Nothing to ask: one tap.
  {
    number: "FO69110017",
    quantity: 120,
    sheets: Array.from({ length: 3 }, () => ({
      ...STANDS,
      pieces: 40,
      leaves: 2,
    })),
  },
  // Two days, a customer nobody knows, and a box that was not read.
  {
    number: "FO69110022",
    quantity: 600,
    sheets: [
      { ...PAPER, customer: "Sunpeak", pieces: 200, leaves: 1 },
      { ...PAPER, customer: "Sun Peak Co.", leaves: 3 },
    ],
  },
];
/** So many spots the sheets name. */
export const SHEET_SPOTS = JOBS.reduce(
  (sum, { sheets }) => sum + sheets.length,
  0,
);

export async function seedSheets(
  { write }: Call,
  {
    today,
    spots,
  }: {
    readonly today: string;
    readonly spots: readonly { id: Id<"locations">; code: string }[];
  },
) {
  const free = [...spots];
  for (const { number, quantity, sheets } of JOBS)
    for (const { leaves, pieces, ...said } of sheets) {
      const spot = free.shift()!;
      await write("sheets.saveJobScans", {
        locationText: spot.code,
        location: { locationId: spot.id },
        items: [
          {
            factoryOrder: number,
            quantity,
            ...(pieces === undefined ? {} : { factoryQuantity: pieces }),
            deliveryDate: addDays(today, leaves).split("-").reverse().join("/"),
            source: "MANUAL",
            ...said,
          },
        ],
      });
    }
}
