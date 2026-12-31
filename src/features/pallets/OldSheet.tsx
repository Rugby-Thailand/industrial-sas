"use client";

import { QRCodeSVG } from "qrcode.react";
import type { ReactNode } from "react";
import type { StickerPallet } from "@/lib/convex/stockApi";
import { Fit, fitting, NUMBER, stickerCode, Words } from "./Sticker";

/**
 * The words of the factory's paper sheet FM-PD-02, as they stand on it. Like
 * the sticker's own they are the same whatever language the app is in.
 */
const WORDS = {
  job: "JOB NO.",
  customer: "ลูกค้า / CUSTOMER",
  product: "ชื่อสินค้า / PART NAME",
  code: "รหัสสินค้า / PART NO.",
  pieces: "จำนวน / QUANTITY",
  no: "พาเลทที่ / PALLET",
  leaves: "วันที่ส่งสินค้า",
  made: "วันที่ผลิต",
} as const;

/** Millimetres across, inside the frame. */
const WIDE = 82;
const HALF = WIDE / 2 - 4;
const QR = 26;

/**
 * What the paper sheet said, on the sticker's own paper, for a customer who
 * still wants it. It follows the pallet's sticker out of the same printer.
 */
export function OldSheet({
  pallet: { id, code, pieces, packedAt, product, job, shares, barcode },
  timeZone,
}: {
  readonly pallet: StickerPallet;
  /** Says which day a pallet was packed. */
  readonly timeZone: string | undefined;
}) {
  if (!job) return null;
  return (
    <div
      data-old-sheet={code}
      className="flex h-[149.6mm] w-[100mm] flex-col bg-white px-[6mm] py-[4mm] text-left leading-[1.35] [overflow-wrap:break-word] [word-break:normal] text-black"
    >
      <div className="flex min-h-0 flex-1 flex-col divide-y-[0.4mm] divide-black overflow-hidden border-[0.6mm] border-black">
        <Box label={WORDS.job}>
          {shares.length > 1 ? (
            // Each job that shares the pallet, with its own pieces.
            <ul className="text-[5mm] font-bold">
              {shares.map(({ id, number, pieces }) => (
                <li key={id} className="flex justify-between gap-[3mm]">
                  <span className="min-w-0 truncate">{number}</span>
                  <span className="shrink-0">{NUMBER.format(pieces)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Fit text={job.number} width={WIDE} size={11} />
          )}
        </Box>
        <Box label={WORDS.customer}>
          <Name text={job.customer.name} />
        </Box>
        <Box label={WORDS.product}>
          <Name text={product.name} />
        </Box>
        <Box label={WORDS.code}>
          <p
            className="line-clamp-2 font-bold [overflow-wrap:anywhere]"
            style={{ fontSize: fitting(barcode, 5, [30, 4]) }}
          >
            {barcode}
          </p>
        </Box>
        <Pair>
          <Box
            label={`${WORDS.pieces}${product.unit ? ` (${product.unit})` : ""}`}
          >
            <Fit text={NUMBER.format(pieces)} width={HALF} size={10} />
          </Box>
          <Box label={WORDS.no}>
            <Fit text={String(job.no)} width={HALF} size={10} />
          </Box>
        </Pair>
        <Pair>
          <Box label={WORDS.leaves}>
            <Day text={job.deliveryOn ? onPaper(job.deliveryOn) : NO_DAY} />
          </Box>
          <Box label={WORDS.made}>
            <Day
              text={
                job.madeOn ? onPaper(job.madeOn) : onPaper(packedAt, timeZone)
              }
            />
          </Box>
        </Pair>
        <div className="flex flex-1 items-center gap-[4mm] px-[2mm] py-[1.5mm]">
          <QRCodeSVG
            value={stickerCode(id)}
            level="M"
            size={256}
            aria-hidden="true"
            className="shrink-0"
            style={{ width: `${QR}mm`, height: `${QR}mm` }}
          />
          <Fit text={code} width={WIDE - QR - 4} size={11} />
        </div>
      </div>
    </div>
  );
}

function Box({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0 px-[2mm] py-[1mm]">
      <p className="truncate text-[3mm]">{label}</p>
      {children}
    </div>
  );
}

const Pair = ({ children }: { readonly children: ReactNode }) => (
  <div className="grid grid-cols-2 divide-x-[0.4mm] divide-black">
    {children}
  </div>
);

const Name = ({ text }: { readonly text: string }) => (
  <p
    className="line-clamp-3 font-bold"
    style={{ fontSize: fitting(text, 5, [50, 4], [90, 3.4]) }}
  >
    <Words text={text} />
  </p>
);

/** Thai like the rest of the sheet. */
const NO_DAY = "ยังไม่มีวัน";
const Day = ({ text }: { readonly text: string }) => (
  <p className="text-[5.5mm] font-bold whitespace-nowrap">{text}</p>
);

/** "28/12/2569", as people write a day on the sheet. */
const onPaper = (day: string | number, timeZone?: string) =>
  new Intl.DateTimeFormat("th-TH", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(typeof day === "string"
      ? { timeZone: "UTC" }
      : timeZone
        ? { timeZone }
        : {}),
  }).format(typeof day === "string" ? new Date(`${day}T00:00:00Z`) : day);
