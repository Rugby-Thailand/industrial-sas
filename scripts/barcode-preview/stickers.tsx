/**
 * The pallet sticker with made-up pallets, the longest of everything among
 * them: `?screen=stickers` for five of them on paper, `&year` for one for
 * every day of a year.
 */
import { decodeBarcodeImage } from "@/features/finishedGoods/barcodeDecoder";
import { Sticker } from "@/features/pallets/Sticker";
import { StickerPrint } from "@/features/pallets/StickerPrint";
import type { StickerPallet } from "@/lib/convex/stockApi";

declare global {
  interface Window {
    stickerPreview: { read: (png: string) => Promise<string[]> };
  }
}
window.stickerPreview = {
  read: async (png) => {
    const bytes = Uint8Array.from(atob(png), (letter) => letter.charCodeAt(0));
    return decodeBarcodeImage(
      new File([bytes], "sticker.png", { type: "image/png" }),
    );
  },
};

const LONG_PRODUCT =
  "กล่องกระดาษลูกฟูกห้าชั้นพิมพ์สี่สีเคลือบกันความชื้นสำหรับบรรจุชิ้นส่วนอิเล็กทรอนิกส์ส่งออก 450x350x300 Rev.01";
const LONG_CUSTOMER =
  "บริษัท โปรเทเรียล อิเล็กทรอนิกส์ แมนูแฟคเจอริ่ง (ประเทศไทย) จำกัด (มหาชน) สาขานิคมอุตสาหกรรมอมตะซิตี้";

function pallet(
  no: number,
  {
    pieces = 400,
    product = "CARTON BOX RSC",
    customer = "PROTERIAL",
    number = "FO69120145",
    barcode = "PRT-RSC450-BOX-01A",
    deliveryOn = "2027-04-30",
    job = true,
    next = null as StickerPallet["next"],
  } = {},
): StickerPallet {
  const code = `P-${String(no).padStart(6, "0")}`;
  return {
    id: `preview${no}`,
    rev: 1,
    code,
    pieces,
    packedAt: Date.UTC(2027, 3, 27, 3),
    product: { productId: "p", sku: barcode, name: product, unit: "pcs" },
    barcode,
    job: job
      ? {
          id: "j",
          number,
          deliveryOn,
          customer: {
            id: "c",
            name: customer,
            colour: 7,
            company: { code: "MKC", name: "MKC", colour: 3 },
          },
          ordered: 1000,
          here: 400,
          left: 0,
          no,
          madeOn: null,
        }
      : null,
    shares: [],
    open: true,
    here: true,
    next,
    undone: false,
  } satisfies Record<keyof StickerPallet, unknown> as unknown as StickerPallet;
}

const worst = {
  product: LONG_PRODUCT,
  customer: LONG_CUSTOMER,
  number: "FO69120145-REVISED-SPECIAL-2026-CUSTOMER-REQUEST",
};
const FIVE = [
  pallet(1, { next: "CUT" }),
  // 45 letters: too many for bars two dots wide.
  pallet(2, {
    ...worst,
    barcode: "PRT-RSC450-BOX-01A-LONG-CUSTOMER-CODE-REV-007",
    next: "PRINT",
  }),
  pallet(3, {
    ...worst,
    barcode: "กล่อง-450x350",
    pieces: 9_999_999.999,
    next: "MIX",
  }),
  // 26 letters, the longest code that still gets bars.
  pallet(4, {
    ...worst,
    barcode: "PRT-RSC450-BOX-01A-LONG-CU",
    next: "READY",
  }),
  pallet(5, { job: false, pieces: 1_234_567, product: LONG_PRODUCT }),
];

export function Stickers() {
  const year = new URLSearchParams(window.location.search).has("year");
  const pallets = year
    ? Array.from({ length: 366 }, (_, day) =>
        pallet(day + 1, {
          deliveryOn: new Date(Date.UTC(2028, 0, 1 + day))
            .toISOString()
            .slice(0, 10),
        }),
      )
    : FIVE;
  return (
    <main className="flex flex-wrap gap-4 p-4">
      {pallets.map((one) => (
        <Sticker key={one.id} pallet={one} timeZone="Asia/Bangkok" />
      ))}
      {year ? null : <StickerPrint pallets={pallets} onDone={() => {}} />}
    </main>
  );
}
