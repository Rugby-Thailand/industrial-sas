"use client";

import { QRCodeSVG } from "qrcode.react";
import { useSyncExternalStore, type ReactNode } from "react";
import { Sign } from "@/components/signs/Sign";
import { code128 } from "@/lib/code128";
import type { StickerPallet } from "@/lib/convex/stockApi";
import { SIGN_KINDS } from "../../../convex/model/stock/nextSigns";
import {
  DEFAULT_STICKER,
  type StickerStyle,
} from "../../../convex/model/stock/prints";

/** The paper in the printer beside the bay, as CSS says it. */
export const STICKER_PAGE = "100mm 150mm";

/**
 * The words on the sticker are Thai whatever language the app is in: it is for
 * whoever stands by the pallet. So they are not among the app's translations.
 */
const WORDS = {
  pieces: "จำนวน",
  leaves: "ส่ง",
  /** There is no day yet: it stays here for them. */
  kept: "เก็บไว้ให้",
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
/** The sign of what comes next, beside the number, in millimetres. */
const NEXT = 15;
/** The ring for the customer's round sticker, in millimetres. */
export const RING = 19;
/** A dot of the printer, 203 to the inch. A bar is never thinner than two. */
const DOT = 25.4 / 203;

/**
 * One pallet's sticker, 100 × 150 mm and black on white, for a ribbon printer.
 * The number, the day and the pieces are read from two metres away.
 */
export function Sticker({
  pallet: { id, code, pieces, packedAt, product, job, shares, barcode, next },
  timeZone,
  dot,
  style = DEFAULT_STICKER,
}: {
  readonly pallet: StickerPallet;
  /** Says which day a pallet was packed. */
  readonly timeZone: string | undefined;
  /** On the screen only: the customer's round sticker, on its ring. */
  readonly dot?: ReactNode;
  /** What the business switched on in Settings. */
  readonly style?: StickerStyle;
}) {
  const colour = job?.customer.colour ?? null;
  const company = job?.customer.company ?? null;
  // Its own job, and so many others whose pieces stand on it as well.
  const number = `${job?.number}${shares.length > 1 ? ` +${shares.length - 1}` : ""}`;
  const bars = code128(barcode);
  // Whole dots, four at most. Under two no scanner reads them: then the code
  // is only written.
  const thick = bars ? Math.min(4, Math.floor(WIDE / DOT / bars.width)) : 0;
  return (
    <div
      data-sticker={code}
      className="flex h-[149.6mm] w-[100mm] flex-col overflow-hidden bg-white px-[6mm] py-[4mm] text-left leading-[1.35] [overflow-wrap:break-word] [word-break:normal] text-black"
    >
      {next ? (
        // Beside the number, so the sticker is no longer than without it.
        <div className="flex shrink-0 items-center justify-between">
          <Fit text={code} width={WIDE - NEXT - 2} size={18} />
          <Sign
            kind={next === "READY" ? "ready" : SIGN_KINDS[next]}
            size={MM * NEXT}
            black
            decorative
            className="[&>svg]:size-[15mm]"
          />
        </div>
      ) : (
        <Fit text={code} width={WIDE} size={18} className="shrink-0" />
      )}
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
          {job && job.deliveryOn === null ? (
            // Whose it is stands here also when the customer is switched off.
            <div data-kept="">
              <p className="mt-[1.5mm] text-[3.5mm]">{WORDS.kept}</p>
              <p
                className="line-clamp-2 leading-[1.15] font-bold"
                style={{
                  fontSize: fitting(job.customer.name, 5, [30, 4], [60, 3.4]),
                }}
              >
                <Words text={job.customer.name} />
              </p>
            </div>
          ) : job?.deliveryOn ? (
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
      <div
        data-middle=""
        className="mt-[2mm] min-h-0 overflow-hidden border-t-[0.6mm] border-black pt-[1.5mm]"
      >
        {job ? (
          <div className="flex items-start justify-end gap-[2mm]">
            {style.customer ? (
              <div className="min-w-0 flex-1">
                <p className="text-[3.2mm]">{WORDS.customer}</p>
                <p
                  className="line-clamp-3 font-bold"
                  style={{
                    fontSize: fitting(
                      job.customer.name,
                      6,
                      [30, 4.2],
                      [60, 3.6],
                    ),
                  }}
                >
                  <Words text={job.customer.name} />
                </p>
              </div>
            ) : null}
            {colour === null || !company ? null : (
              <CustomerColour
                style={style}
                colour={colour}
                company={company}
                dot={dot}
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
          style={{ fontSize: fitting(product.name, 5.5, [60, 4.2], [90, 3.6]) }}
        >
          <Words text={product.name} />
        </p>
      </div>
      <div className="mt-auto shrink-0 pt-[1.5mm]">
        {!style.barcode ? null : bars && thick >= 2 ? (
          <>
            <svg
              viewBox={`0 0 ${bars.width} 10`}
              preserveAspectRatio="none"
              aria-hidden="true"
              data-bars={(thick * DOT).toFixed(3)}
              className="mx-auto block h-[8mm]"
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
                style={{ fontSize: fitting(number, 5.5, [16, 4.5]) }}
              >
                {WORDS.job} {number}
              </p>
              <p className="shrink-0 text-[5.5mm] font-bold whitespace-nowrap">
                {WORDS.no} {job.no}
              </p>
            </div>
          ) : null}
          {style.madeOn ? (
            <p className="text-[4mm]">
              {WORDS.made} {madeDay(job?.madeOn || null, packedAt, timeZone)}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * Whose colour it is: an empty ring for the round sticker that is put on by
 * hand, the sign itself from a colour printer, or only the colour's number.
 */
function CustomerColour({
  style,
  colour,
  company,
  dot,
}: {
  readonly style: StickerStyle;
  readonly colour: number;
  readonly company: { readonly code: string; readonly name: string };
  readonly dot: ReactNode;
}) {
  if (style.colour === "printer")
    return (
      <span data-colour="printer" className="shrink-0">
        <Sign
          kind="customer"
          colour={colour}
          company={company}
          size={MM * RING}
          decorative
          className="[&>svg]:size-[19mm] [&>svg]:[print-color-adjust:exact]"
        />
      </span>
    );
  const number = style.colour === "none";
  return (
    <span
      {...(number ? { "data-colour": "none" } : { "data-ring": "" })}
      className="grid shrink-0 place-items-center rounded-full border-[0.4mm] border-black"
      style={{ width: `${RING}mm`, height: `${RING}mm` }}
    >
      {number ? (
        <span className="text-[9mm] leading-none font-extrabold">{colour}</span>
      ) : (
        dot
      )}
    </span>
  );
}

/** Millimetres for the letters of a text: smaller the longer it is. */
export const fitting = (
  text: string,
  usual: number,
  ...longer: readonly (readonly [over: number, size: number])[]
) =>
  `${[...longer].reverse().find(([over]) => text.length > over)?.[1] ?? usual}mm`;

/**
 * A name breaks at its spaces first, so that a Thai word stays whole. Only a
 * part that is longer than the line breaks inside.
 */
export function Words({ text }: { readonly text: string }) {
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
export const NUMBER = new Intl.NumberFormat("th-TH");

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

/** A guess at how wide, in sizes of its letters, where nothing can measure. */
const guessed = (text: string) =>
  [...text].reduce(
    (sum, letter) =>
      sum + (MARKS.test(letter) ? 0 : /[,. ]/.test(letter) ? 0.32 : 0.66),
    0,
  );

/** Set on the line and on its measure alike, whatever is around them. */
const FIGURES = {
  fontVariantNumeric: "tabular-nums",
  letterSpacing: "normal",
} as const;

/**
 * How wide the bold letters really are, in sizes of their letters: fonts differ
 * from device to device. An unseen line of the same drawing tells.
 */
function measured(text: string, size: number) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const line = svg.appendChild(
    document.createElementNS(svg.namespaceURI, "text"),
  );
  if (!("getComputedTextLength" in line)) return guessed(text);
  const drawn = line as SVGTextElement;
  drawn.textContent = text;
  drawn.setAttribute("font-size", String(size));
  drawn.setAttribute("font-weight", "800");
  Object.assign(drawn.style, FIGURES);
  svg.setAttribute("style", "position:absolute;visibility:hidden;width:0");
  document.body.append(svg);
  const ems = drawn.getComputedTextLength() / size;
  svg.remove();
  return ems || guessed(text);
}

/**
 * The size at which a line is at most `width` wide. Some fonts are wider in
 * small letters than in large, so it is asked again at the size found.
 */
function fitted(
  text: string,
  width: number,
  size: number,
  emsAt: (text: string, size: number) => number,
) {
  let fits = size;
  for (let turn = 0; turn < 3; turn++)
    // A little to spare for letters that lean out of their room.
    fits = Math.min(fits, width / (emsAt(text, fits) * 1.02));
  return fits;
}

/** Measures again when a font has arrived. */
function onFonts(again: () => void) {
  document.fonts?.addEventListener?.("loadingdone", again);
  return () => document.fonts?.removeEventListener?.("loadingdone", again);
}

/** One line of big bold letters, made smaller until it fits. */
export function Fit({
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
  const fits = useSyncExternalStore(
    onFonts,
    () => fitted(text, width, size, measured),
    () => fitted(text, width, size, guessed),
  );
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
      <text y={size * 0.9} fontSize={fits} fontWeight={800} style={FIGURES}>
        {text}
      </text>
    </svg>
  );
}
