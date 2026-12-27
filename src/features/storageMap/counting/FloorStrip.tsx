import { code128 } from "@/lib/code128";

/** Millimetres: one strip is as wide as the text of an A4 page. */
const WIDE = 190;
const HIGH = 38;
/** What the code and the bars may each take. */
const CODE = 82;
const BARS = { x: 108, width: 78, y: 7, height: 24 } as const;
/** How wide a bold capital is, next to its height. */
const LETTER = 0.66;

/** A strip for the floor: an arrow to the spot, its code, and the bars of it. */
export function FloorStrip({
  code,
  label,
}: {
  readonly code: string;
  readonly label: string;
}) {
  const bars = code128(code);
  const size = Math.min(20, CODE / (LETTER * Math.max(1, code.length)));
  const scale = bars ? BARS.width / bars.width : 0;
  return (
    <svg
      viewBox={`0 0 ${WIDE} ${HIGH}`}
      role="img"
      aria-label={label}
      // In print, one on each line to cut apart and glue to the floor.
      className="block w-full rounded-md bg-white text-black print:h-[38mm] print:break-inside-avoid print:rounded-none print:border-b-[0.2mm] print:border-dashed print:border-current"
    >
      <path d="M10 6 L18 17 H13 V32 H7 V17 H2 Z" fill="currentColor" />
      <text
        x={24}
        y={HIGH / 2 + size * 0.36}
        fontSize={size}
        fontWeight={700}
        fill="currentColor"
      >
        {code}
      </text>
      {bars?.bars.map(([x, width]) => (
        <rect
          key={x}
          x={BARS.x + x * scale}
          y={BARS.y}
          width={width * scale}
          height={BARS.height}
          fill="currentColor"
          shapeRendering="crispEdges"
        />
      ))}
    </svg>
  );
}
