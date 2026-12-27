/**
 * What the old sheets of one job say together. Where all that say something
 * say the same, nobody is asked; where they differ or say nothing, a person
 * chooses. Nothing is filled in that no sheet says.
 */
import type { OldSheet, OldSheets, PackJob } from "@/lib/convex/stockApi";
import { amountOk, MOST_ON_PALLET } from "../../../convex/model/stock/amounts";
import type { BoardProduct } from "../../../convex/model/stock/board";
import {
  orderedChoices,
  piecesOnSheet,
} from "../../../convex/model/stock/oldSheets";
import { roundPieces } from "../../../convex/model/stock/shipping";
import { productOf } from "./sheetRead";

/** One answer that sheets give, and how many of them. */
export interface Said<Value> {
  readonly id: string;
  readonly value: Value;
  readonly sheets: number;
}
export interface Asked<Value> {
  readonly said: readonly Said<Value>[];
  /** What other sheets say, and the app does not know. */
  readonly unknown: readonly string[];
  /** What some of those may mean: a person is asked. */
  readonly offered: readonly Value[];
}

export interface SheetsRead {
  readonly days: Asked<string>;
  readonly customers: Asked<PackJob["customer"]>;
  readonly products: Asked<BoardProduct>;
}

function asked<Value>(
  sheets: readonly OldSheet[],
  read: (
    sheet: OldSheet,
  ) => { readonly id: string; readonly value: Value } | null,
  text: (sheet: OldSheet) => string,
  offer: (sheet: OldSheet) => Value | undefined = () => undefined,
): Asked<Value> {
  const offered = new Set<Value>();
  const said = new Map<string, Said<Value>>();
  const unknown = new Set<string>();
  for (const sheet of sheets) {
    const own = read(sheet);
    if (own)
      said.set(own.id, {
        ...own,
        sheets: (said.get(own.id)?.sheets ?? 0) + 1,
      });
    else {
      if (text(sheet)) unknown.add(text(sheet));
      const maybe = offer(sheet);
      if (maybe !== undefined) offered.add(maybe);
    }
  }
  return {
    said: [...said.values()],
    unknown: [...unknown],
    offered: [...offered],
  };
}

export const readSheets = (
  sheets: readonly OldSheet[],
  products: ReadonlyMap<string, BoardProduct>,
): SheetsRead => ({
  days: asked(
    sheets,
    ({ deliveryOn }) =>
      deliveryOn === null ? null : { id: deliveryOn, value: deliveryOn },
    () => "",
  ),
  customers: asked(
    sheets,
    ({ customer }) => customer && { id: customer.id, value: customer },
    ({ customerText }) => customerText,
  ),
  products: asked(
    sheets,
    (sheet) => {
      const { product } = meantBy(sheet, products);
      return product ? { id: product.id, value: product } : null;
    },
    ({ barcode, partName }) => partName || barcode,
    (sheet) => meantBy(sheet, products).offer,
  ),
});

const meantBy = (
  { barcode, partName, productIds }: OldSheet,
  products: ReadonlyMap<string, BoardProduct>,
) => productOf({ productBarcodeText: barcode, partName }, productIds, products);

/** The one answer of all sheets that say something, if there is one. */
export const agreed = <Value>({
  said,
  unknown,
}: Asked<Value>): Said<Value> | undefined =>
  said.length === 1 && !unknown.length ? said[0] : undefined;

/** What a person chose. What is not here is still as the sheets say it. */
export interface SheetsDraft {
  readonly deliveryOn?: string;
  readonly customerId?: string;
  /** Null: the one of the sheets is not right, and none is chosen yet. */
  readonly productId?: string | null;
  readonly ordered?: number;
  readonly buildingId?: string;
  /** By the id of its sheet. */
  readonly pieces: Readonly<Record<string, number | null>>;
}
export const NOTHING_CHOSEN: SheetsDraft = { pieces: {} };

/** What has to be answered before the tap, in the order of the page. */
export const QUESTIONS = [
  "customerId",
  "productId",
  "deliveryOn",
  "buildingId",
  "pieces",
  "ordered",
] as const;
export type SheetsQuestion = (typeof QUESTIONS)[number];

export interface SheetsAnswers {
  readonly customer: string | undefined;
  readonly product: BoardProduct | undefined;
  readonly day: string | undefined;
  /** For the sheets that name none. Null: each of them names its own. */
  readonly buildingId: string | null | undefined;
  readonly ordered: number | undefined;
  /** More than one: a person says which it is. */
  readonly orderedChoices: readonly number[];
  /** Pieces of each sheet, null while nobody knows them. */
  readonly pieces: ReadonlyMap<string, number | null>;
  /** Pieces on all pallets that are here, null while one is not known. */
  readonly here: number | null;
  readonly missing: readonly SheetsQuestion[];
}

/** What the sheets and the person say together. */
export function answersOf(
  { sheets, gone, buildings }: Pick<OldSheets, "sheets" | "gone" | "buildings">,
  read: SheetsRead,
  draft: SheetsDraft,
  products: ReadonlyMap<string, BoardProduct>,
): SheetsAnswers {
  const customer = draft.customerId || agreed(read.customers)?.id;
  const productId =
    draft.productId === undefined ? agreed(read.products)?.id : draft.productId;
  const product = productId ? products.get(productId) : undefined;
  const day = draft.deliveryOn || agreed(read.days)?.id;
  const unit = product?.unit ?? "";
  const typed = (id: string) => {
    const own = draft.pieces[id] ?? null;
    return own !== null && amountOk(own, unit, MOST_ON_PALLET) ? own : null;
  };
  const pieces = new Map(
    sheets.map((sheet) => [
      sheet.id as string,
      piecesOnSheet(sheet, unit) ?? typed(sheet.id),
    ]),
  );
  const known = [...pieces.values()].filter((one) => one !== null);
  const here =
    known.length === sheets.length
      ? roundPieces(known.reduce((sum, one) => sum + one, 0))
      : null;
  const choices =
    here === null
      ? []
      : orderedChoices(
          {
            totals: sheets.map(({ quantity }) => quantity),
            here,
            gone: gone.pieces,
          },
          unit,
        );
  const ordered =
    choices.length === 1
      ? choices[0]
      : choices.find((choice) => choice === draft.ordered);
  // With one building there is nothing to choose.
  const buildingId = sheets.every((sheet) => sheet.buildingId !== null)
    ? null
    : (draft.buildingId ??
      (buildings.length === 1 ? buildings[0]!.id : undefined));
  const has: Record<SheetsQuestion, boolean> = {
    customerId: customer !== undefined,
    productId: product !== undefined,
    deliveryOn: day !== undefined,
    buildingId: buildingId !== undefined,
    pieces: here !== null,
    // Asked once it is known what is here.
    ordered: here === null || ordered !== undefined,
  };
  return {
    ...{ customer, product, day, buildingId, ordered, pieces, here },
    orderedChoices: choices,
    missing: QUESTIONS.filter((question) => !has[question]),
  };
}
