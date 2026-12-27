"use client";

import { QRCodeSVG } from "qrcode.react";
import type { ReactNode } from "react";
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
const QR = 38;
/** The ring for the customer's round sticker, in millimetres. */
export const RING = 19;
/** A dot of the printer, 203 to the inch. A bar is never thinner than two. */
const DOT = 25.4 / 203;

/**
 * One pallet's sticker, 100 × 150 mm and black on white, for a ribbon printer.
 * The number, the day and the pieces are read from two metres away.
 */
export function Sticker({
  pallet: { id, code, pieces, packedAt, product, job, barcode },
  timeZone,
  dot,
}: {
  readonly pallet: StickerPallet;
  /** Says which day a pallet was packed. */
  readonly timeZone: string | undefined;
  /** On the screen only: the customer's round sticker, on its ring. */
  readonly dot?: ReactNode;
}) {
  const colour = job?.customer.colour ?? null;
  const company = job?.customer.company ?? null;
  const bars = code128(barcode);
  // Whole dots, four at most. Under two no scanner reads them: then the code
  // is only written.
  const thick = bars ? Math.min(4, Math.floor(WIDE / DOT / bars.width)) : 0;
  return (
    <div
      data-sticker={code}
      className="flex h-[149.6mm] w-[100mm] flex-col overflow-hidden bg-white px-[6mm] py-[4mm] text-left leading-[1.35] [overflow-wrap:break-word] [word-break:normal] text-black"
    >
      <Fit text={code} width={WIDE} size={18} className="shrink-0" />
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
              <Fit
                text={leavingDay(job.deliveryOn)}
                width={WIDE - QR - 3}
                size={8.5}
              />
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
                style={{ fontSize: fitting(job.customer.name, 6, 4.2, 30) }}
              >
                <Words text={job.customer.name} />
              </p>
            </div>
            {/* The customer's round sticker goes on here by hand. */}
            {colour === null || !company ? null : (
              <span
                data-ring=""
                className="grid shrink-0 place-items-center rounded-full border-[0.4mm] border-black"
                style={{ width: `${RING}mm`, height: `${RING}mm` }}
              >
                {dot}
              </span>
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
          style={{ fontSize: fitting(product.name, 5.5, 4.2, 60) }}
        >
          <Words text={product.name} />
        </p>
      </div>
      <div className="mt-auto shrink-0 pt-[1.5mm]">
        {bars && thick >= 2 ? (
          <>
            <svg
              viewBox={`0 0 ${bars.width} 10`}
              preserveAspectRatio="none"
              aria-hidden="true"
              data-bars={(thick * DOT).toFixed(3)}
              className="mx-auto block h-[9mm]"
              style={{ width: `${bars.width * thick * DOT}mm` }}
            >
              {bars.bars.map(([x, width]) => (
                <rect key={x} x={x} width={width} height={10} />
              ))}
            </svg>
            <p className="line-clamp-2 text-center text-[2.8mm] [overflow-wrap:anywhere]">
              {barcode}
            </p>
          </>
        ) : (
          <p className="line-clamp-2 text-center text-[4mm] font-bold [overflow-wrap:anywhere]">
            {barcode}
          </p>
        )}
        <div className="mt-[1mm] border-t-[0.6mm] border-black pt-[2mm]">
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
            {WORDS.made} {madeDay(job?.madeOn || null, packedAt, timeZone)}
          </p>
        </div>
      </div>
    </div>
  );
}

/** Millimetres for the letters of a text: smaller when it is a long one. */
const fitting = (text: string, usual: number, long: number, most: number) =>
  `${text.length > most ? long : usual}mm`;

/**
 * A name breaks at its spaces first, so that a Thai word stays whole. Only a
 * part that is longer than the line breaks inside.
 */
function Words({ text }: { readonly text: string }) {
  return text.split(" ").map((part, index) => (
    // The parts of one name, which never move.
    <span key={index}>
      {index > 0 ? " " : null}
      <span className="inline-block max-w-full">{part}</span>
    </span>
  ));
}

/** CSS pixels in a millimetre. */
export const MM = 96 / 25.4;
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

/** Thai vowels and tone marks above or below take no room of their own. */
const MARKS = /[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/u;

/** At most this wide, for each letter and millimetre of its size. */
const widthOf = (letter: string) =>
  MARKS.test(letter) ? 0 : /[,. ]/.test(letter) ? 0.32 : 0.66;

/** One line of big bold letters, made smaller until it fits. */
function Fit({
  text,
  width,
  size,
  className,
}: {
  readonly text: string;
  readonly width: number;
  /** Millimetres, when the line is short enough for it. */
  readonly size: number;
  readonly className?: string;
}) {
  const units = [...text].reduce((sum, letter) => sum + widthOf(letter), 0);
  const fits = Math.min(size, width / units);
  return (
    <svg
      viewBox={`0 0 ${width} ${size * 1.15}`}
      className={className}
      style={{
        display: "block",
        width: `${width}mm`,
        height: `${size * 1.15}mm`,
      }}
    >
      <text y={size * 0.9} fontSize={fits} fontWeight={800}>
        {text}
      </text>
    </svg>
  );
}
