"use client";

import { QRCodeSVG } from "qrcode.react";
import { Sign } from "@/components/signs/Sign";
import { code128 } from "@/lib/code128";
import type { StickerPallet } from "@/lib/convex/stockApi";

/** The paper in the printer beside the bay, as CSS says it. */
export const STICKER_PAGE = "100mm 150mm";

/**
 * The words on the sticker are Thai whatever language the app is in: it is for
 * whoever stands by the pallet. So they are not among the app's translations.
 */
const WORDS = {
  pieces: "จำนวน",
  leaves: "ส่ง",
  customer: "ลูกค้า",
  product: "สินค้า",
  job: "งาน",
  no: "พาเลทที่",
  made: "ผลิต",
  spare: "ไม่มีงาน เก็บไว้ที่นี่",
} as const;

/** What the sticker's scanners read: the same text as the labels of the map. */
export const stickerCode = (palletId: string) => `ISAS:PALLET:1:${palletId}`;

/** Millimetres across, inside the white edge. */
const WIDE = 88;
const QR = 40;

/**
 * One pallet's sticker, 100 × 150 mm and black on white, for a ribbon printer.
 * The number, the day and the pieces are read from two metres away.
 */
export function Sticker({
  pallet: { id, code, pieces, packedAt, product, job },
  timeZone,
}: {
  readonly pallet: StickerPallet;
  /** Says which day a pallet was packed. */
  readonly timeZone: string | undefined;
}) {
  const colour = job?.customer.colour ?? null;
  const company = job?.customer.company ?? null;
  const bars = job ? code128(job.barcode) : null;
  return (
    <div
      data-sticker={code}
      className="flex h-[149.6mm] w-[100mm] flex-col overflow-hidden bg-white px-[6mm] py-[4mm] text-left leading-[1.2] [overflow-wrap:anywhere] text-black"
    >
      <Fit text={code} width={WIDE} size={20} className="shrink-0" />
      <div className="mt-[2mm] flex shrink-0 gap-[3mm]">
        <QRCodeSVG
          value={stickerCode(id)}
          level="M"
          size={256}
          aria-hidden="true"
          className="shrink-0"
          style={{ width: `${QR}mm`, height: `${QR}mm` }}
        />
        <div className="min-w-0">
          <p className="truncate text-[3.5mm]">
            {WORDS.pieces}
            {product.unit ? ` (${product.unit})` : ""}
          </p>
          <Fit text={NUMBER.format(pieces)} width={WIDE - QR - 3} size={17} />
          {job ? (
            <>
              <p className="mt-[1.5mm] text-[3.5mm]">{WORDS.leaves}</p>
              <p className="text-[8.5mm] leading-[1.15] font-bold whitespace-nowrap">
                {leavingDay(job.deliveryOn)}
              </p>
            </>
          ) : (
            <p className="mt-[2mm] text-[6mm] font-bold">{WORDS.spare}</p>
          )}
        </div>
      </div>
      <div className="mt-[2mm] min-h-0 overflow-hidden border-t-[0.6mm] border-black pt-[1.5mm]">
        {job ? (
          <div className="flex items-start gap-[2mm]">
            <div className="min-w-0 flex-1">
              <p className="text-[3.2mm]">{WORDS.customer}</p>
              <p
                className="line-clamp-3 font-bold"
                style={{ fontSize: fitting(job.customer.name, 6, 4.5, 30) }}
              >
                {job.customer.name}
              </p>
            </div>
            {/* The customer's round sticker goes on here by hand. */}
            {colour === null ? null : (
              <span
                data-ring=""
                className="size-[19mm] shrink-0 rounded-full border-[0.4mm] border-black"
              />
            )}
            {company ? (
              <Sign
                kind="goods"
                company={company}
                size={MM * 15}
                black
                decorative
                className="shrink-0 [&>svg]:size-[15mm]"
              />
            ) : null}
          </div>
        ) : null}
        <p className="mt-[1mm] text-[3.2mm]">{WORDS.product}</p>
        <p
          className="line-clamp-3 font-bold"
          style={{ fontSize: fitting(product.name, 5.5, 4.5, 60) }}
        >
          {product.name}
        </p>
      </div>
      <div className="mt-auto shrink-0 pt-[1.5mm]">
        {job && bars ? (
          <>
            <svg
              viewBox={`0 0 ${bars.width} 10`}
              preserveAspectRatio="none"
              aria-hidden="true"
              className="mx-auto block h-[9mm]"
              // A short code keeps bars of a usual width.
              style={{ width: `${Math.min(WIDE, bars.width * 0.5)}mm` }}
            >
              {bars.bars.map(([x, width]) => (
                <rect key={x} x={x} width={width} height={10} />
              ))}
            </svg>
            <p className="truncate text-center text-[2.8mm]">{job.barcode}</p>
          </>
        ) : null}
        <div className="mt-[1mm] border-t-[0.6mm] border-black pt-[1mm]">
          {job ? (
            <div className="flex items-baseline justify-between gap-[3mm]">
              <p
                className="line-clamp-2 min-w-0 font-bold"
                style={{ fontSize: fitting(job.number, 5.5, 4.5, 16) }}
              >
                {WORDS.job} {job.number}
              </p>
              <p className="shrink-0 text-[5.5mm] font-bold whitespace-nowrap">
                {WORDS.no} {job.no}
              </p>
            </div>
          ) : null}
          <p className="text-[4mm]">
            {WORDS.made} {madeDay(job?.madeOn ?? null, packedAt, timeZone)}
          </p>
        </div>
      </div>
    </div>
  );
}

/** Millimetres for the letters of a text: smaller when it is a long one. */
const fitting = (text: string, usual: number, long: number, most: number) =>
  `${text.length > most ? long : usual}mm`;

/** CSS pixels in a millimetre. */
const MM = 96 / 25.4;
const NUMBER = new Intl.NumberFormat("th-TH");

const dayOf = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** As a Thai calendar writes them: browsers do not agree on the short form. */
const WEEKDAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];

const leavingDay = (iso: string) =>
  `${WEEKDAYS[dayOf(iso).getUTCDay()]} ${new Intl.DateTimeFormat("th-TH", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(dayOf(iso))}`;

/** The day on the job's sheet, or else the day it was packed. */
const madeDay = (
  madeOn: string | null,
  packedAt: number,
  timeZone: string | undefined,
) =>
  new Intl.DateTimeFormat("th-TH", {
    day: "numeric",
    month: "short",
    ...(madeOn ? { timeZone: "UTC" } : timeZone ? { timeZone } : {}),
  }).format(madeOn ? dayOf(madeOn) : packedAt);

/** One line of big bold figures, squeezed only when it would not fit. */
function Fit({
  text,
  width,
  size,
  className,
}: {
  readonly text: string;
  readonly width: number;
  /** Millimetres. */
  readonly size: number;
  readonly className?: string;
}) {
  const letters = [...text].reduce(
    (sum, letter) => sum + (/[,. -]/.test(letter) ? 0.32 : 0.65),
    0,
  );
  return (
    <svg
      viewBox={`0 0 ${width} ${size}`}
      className={className}
      style={{ display: "block", width: `${width}mm`, height: `${size}mm` }}
    >
      <text
        y={size * 0.86}
        fontSize={size}
        fontWeight={800}
        {...(letters * size > width
          ? { textLength: width, lengthAdjust: "spacingAndGlyphs" }
          : {})}
      >
        {text}
      </text>
    </svg>
  );
}
