"use client";

import { Printer, Scissors, Truck, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { CANCELLED_SIGN_COLOUR } from "../../../convex/model/customers/signs";

/**
 * The signs on the factory's wall: a shape says what, a colour says whose.
 *
 * `<Sign kind="customer" colour={8} company={company} />` is the round sticker,
 * `kind="goods" | "raw"` the company's heart or square, and `print`, `cut`,
 * `mix` and `ready` what happens to a pallet; `cancelled` stops it. `black` is how a ribbon printer
 * prints it. The company's code is always written with its sign: inside it
 * from 28 px, beside it when smaller. Every sign has a spoken name;
 * `decorative` hides it where words next to it already say the same.
 */
export type SignProps = {
  /** Height in px; 16 in a list, larger on a sticker. */
  readonly size?: number;
  readonly black?: boolean;
  readonly decorative?: boolean;
  readonly className?: string;
} & (
  | {
      readonly kind: "customer";
      /** 1–15, the customer's `signColour`. */
      readonly colour: number;
      readonly company: { readonly code: string; readonly name: string };
    }
  | {
      readonly kind: "goods" | "raw";
      readonly company: {
        readonly code: string;
        readonly name: string;
        readonly colour: number;
      };
    }
  | { readonly kind: "print" | "cut" | "mix" | "ready" | "cancelled" }
);

/** Where the words of a sign fit inside it; smaller signs put them beside. */
const WORDS_INSIDE = 28;

const paint = (colour: number) => `var(--token-sign-${colour})`;
const inkOn = (colour: number) => `var(--token-sign-${colour}-contrast)`;

const STAR = Array.from({ length: 10 }, (_, index) => {
  const radius = index % 2 ? 6.4 : 11.7;
  const angle = (Math.PI * index) / 5 - Math.PI / 2;
  return `${(12 + radius * Math.cos(angle)).toFixed(2)},${(12.9 + radius * Math.sin(angle)).toFixed(2)}`;
}).join(" ");
/** Six petals as one outline, so no petal's edge crosses another. */
const FLOWER = (() => {
  // Where two neighbouring petals (radius 4.3, centres 6.6 out) meet outside.
  const reach =
    6.6 * Math.cos(Math.PI / 6) +
    Math.sqrt(4.3 ** 2 - (6.6 * Math.sin(Math.PI / 6)) ** 2);
  const meet = (index: number) => {
    const angle = (Math.PI * index) / 3 - Math.PI / 6;
    return `${(12 + reach * Math.cos(angle)).toFixed(2)} ${(12 + reach * Math.sin(angle)).toFixed(2)}`;
  };
  const petals = Array.from(
    { length: 6 },
    (_, index) => `A4.3 4.3 0 0 1 ${meet(index + 1)}`,
  );
  return `M${meet(0)}${petals.join("")}Z`;
})();
/** The widest a code of three or four letters may be inside each shape. */
const CODE_WIDTH = { circle: 17, square: 18, heart: 15 } as const;
const HEART =
  "M12 22C5 16.8 1 13 1 8.4C1 5 3.6 2.5 6.7 2.5c2.2 0 4.2 1.2 5.3 3.1c1.1-1.9 3.1-3.1 5.3-3.1C20.4 2.5 23 5 23 8.4C23 13 19 16.8 12 22z";

interface Drawing {
  readonly shape: "circle" | "square" | "heart" | "star" | "flower";
  readonly fill: string;
  readonly ink: string;
  readonly code?: string;
  readonly icon?: {
    readonly Icon: typeof Printer;
    readonly x: number;
    readonly y: number;
    readonly size: number;
  };
  /** In black, filled instead of outlined, so twins of a shape differ. */
  readonly solid?: boolean;
}

/** The sign's outline, filled and edged as `look` says. */
function shape(kind: Drawing["shape"], look: Record<string, string | number>) {
  if (kind === "circle") return <circle cx="12" cy="12" r="11" {...look} />;
  if (kind === "square")
    return <rect x="1" y="3.5" width="22" height="17" rx="2.5" {...look} />;
  if (kind === "heart") return <path d={HEART} {...look} />;
  if (kind === "star")
    return <polygon points={STAR} strokeLinejoin="round" {...look} />;
  return <path d={FLOWER} strokeLinejoin="round" {...look} />;
}

export function Sign(props: SignProps) {
  const { size = 24, black = false, decorative = false, className } = props;
  const t = useTranslations("Signs");
  const rainbow = useId();
  const gloss = useId();
  const inside = size >= WORDS_INSIDE;
  const cutSticker = props.kind === "customer" && !black;

  let drawing: Drawing;
  let spoken: string;
  if (props.kind === "customer") {
    drawing = {
      shape: "circle",
      fill: paint(props.colour),
      ink: inkOn(props.colour),
      code: props.company.code,
    };
    spoken = t("spoken.customer", {
      company: props.company.name,
      colour: t(`colours.${props.colour}` as never),
    });
  } else if (props.kind === "goods" || props.kind === "raw") {
    drawing = {
      shape: props.kind === "goods" ? "heart" : "square",
      fill: paint(props.company.colour),
      ink: inkOn(props.company.colour),
      code: props.company.code,
    };
    spoken = t("spoken.company", {
      sign: t(`names.${props.kind}`),
      company: props.company.name,
    });
  } else {
    spoken = t(`names.${props.kind}`);
    drawing = {
      print: {
        shape: "heart" as const,
        fill: paint(16),
        ink: inkOn(16),
        icon: { Icon: Printer, x: 6.6, y: 5.6, size: 10.8 },
        solid: true,
      },
      cut: {
        shape: "star" as const,
        fill: paint(6),
        ink: inkOn(6),
        icon: { Icon: Scissors, x: 8.4, y: 9.2, size: 7.2 },
      },
      mix: { shape: "flower" as const, fill: paint(8), ink: inkOn(8) },
      ready: {
        shape: "star" as const,
        fill: `url(#${rainbow})`,
        ink: inkOn(9),
        icon: { Icon: Truck, x: 8.2, y: 9.2, size: 7.6 },
        solid: true,
      },
      cancelled: {
        shape: "circle" as const,
        fill: paint(CANCELLED_SIGN_COLOUR),
        ink: inkOn(CANCELLED_SIGN_COLOUR),
        icon: { Icon: X, x: 5, y: 5, size: 14 },
        solid: true,
      },
    }[props.kind];
  }

  const { code, icon } = drawing;
  const fill = black ? (drawing.solid ? "black" : "white") : drawing.fill;
  const ink = black ? (drawing.solid ? "white" : "black") : drawing.ink;
  const edge = black
    ? { stroke: "black", strokeWidth: 1.5 }
    : { stroke: "var(--token-sign-edge)", strokeWidth: 0.8 };
  const words: ReactNode =
    code && inside ? (
      <text
        x="12"
        y={
          drawing.shape === "heart"
            ? 14
            : drawing.shape === "square"
              ? 15
              : 15.2
        }
        fontSize={code.length > 3 ? 6.4 : code.length > 2 ? 7.2 : 9.6}
        fontWeight="800"
        textAnchor="middle"
        // A long code is squeezed to the shape's width, whatever the letters.
        {...(code.length > 2
          ? {
              textLength: CODE_WIDTH[drawing.shape as keyof typeof CODE_WIDTH],
              lengthAdjust: "spacingAndGlyphs",
            }
          : {})}
        fill={ink}
      >
        {code}
      </text>
    ) : null;

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 align-middle",
        className,
      )}
      {...(decorative
        ? { "aria-hidden": true }
        : { role: "img", "aria-label": spoken })}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        data-sign={props.kind}
        className={cutSticker ? "cut-sticker" : undefined}
      >
        {props.kind === "ready" && !black ? (
          <defs>
            <linearGradient id={rainbow} x1="0" y1="0" x2="1" y2="1">
              {[16, 3, 5, 11, 9].map((colour, index) => (
                <stop
                  key={colour}
                  offset={0.12 + index * 0.195}
                  stopColor={paint(colour)}
                />
              ))}
            </linearGradient>
          </defs>
        ) : null}
        {cutSticker ? (
          <defs>
            <linearGradient id={gloss} x1="0" y1="0" x2="0.7" y2="1">
              <stop offset="0" stopColor="white" stopOpacity="0.52" />
              <stop offset="0.42" stopColor="white" stopOpacity="0.06" />
              <stop offset="0.44" stopColor="white" stopOpacity="0" />
              <stop offset="1" stopColor="black" stopOpacity="0.1" />
            </linearGradient>
          </defs>
        ) : null}
        {shape(drawing.shape, { fill, ...edge })}
        {drawing.shape === "flower" ? (
          <circle cx="12" cy="12" r="4" fill={black ? "black" : paint(1)} />
        ) : null}
        {cutSticker ? (
          <>
            <circle
              className="sticker-rim"
              display="none"
              cx="12"
              cy="12"
              r="10.8"
              fill="none"
              stroke="white"
              strokeWidth={size < 20 ? 1.1 : 1.5}
            />
            <circle
              className="sticker-rim"
              display="none"
              cx="12"
              cy="12"
              r="11.55"
              fill="none"
              stroke="var(--token-sign-edge)"
              strokeOpacity="0.45"
              strokeWidth="0.45"
            />
            <circle
              className="sticker-gloss"
              display="none"
              cx="12"
              cy="12"
              r="10.05"
              fill={`url(#${gloss})`}
            />
          </>
        ) : null}
        {words}
        {icon ? (
          <icon.Icon
            x={icon.x}
            y={icon.y}
            width={icon.size}
            height={icon.size}
            color={ink}
            strokeWidth={2.7}
          />
        ) : null}
      </svg>
      {code && !inside ? (
        <span
          className={cn(
            "leading-none font-bold",
            black ? "text-black" : "text-text",
          )}
          style={{ fontSize: Math.max(10, size * 0.6) }}
        >
          {code}
        </span>
      ) : null}
    </span>
  );
}
