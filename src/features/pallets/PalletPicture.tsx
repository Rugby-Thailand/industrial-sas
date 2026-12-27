import {
  pointsAttribute,
  projectIsometricPoint,
} from "@/lib/storageLayouts/isometricGeometry";

/** Boxes along, across and up. More than fits is not drawn. */
const [ALONG, ACROSS, UP] = [2, 2, 4];
const BOX = { x: 30, y: 25, z: 19 };
const WOOD = 7;
const EDGE = 14;
/** What fits in front of the pallet, still large enough to read. */
const PLACE = { letters: 12, width: 74 };

type Corner = readonly [x: number, y: number, z: number];
const face = (corners: readonly Corner[]) =>
  pointsAttribute(
    corners.map(([x, y, z]) => projectIsometricPoint({ x, y, z })),
  );

/** The three sides of a box that are seen, from its corner at the back. */
export function Box({
  at: [x, y, z],
  size: [w, d, h],
  paint = "var(--plan-wood)",
}: {
  readonly at: Corner;
  readonly size: Corner;
  readonly paint?: string | undefined;
}) {
  const [right, front, top] = [x + w, y + d, z + h];
  const sides: readonly (readonly [shade: number, ...corners: Corner[]])[] = [
    [0, [x, y, top], [right, y, top], [right, front, top], [x, front, top]],
    [
      12,
      [x, front, z],
      [right, front, z],
      [right, front, top],
      [x, front, top],
    ],
    [
      26,
      [right, y, z],
      [right, front, z],
      [right, front, top],
      [right, y, top],
    ],
  ];
  return sides.map(([shade, ...corners]) => (
    <polygon
      key={shade}
      points={face(corners)}
      fill={`color-mix(in srgb, var(--scene-shade) ${shade}%, ${paint})`}
      stroke="var(--plan-background)"
      strokeWidth="0.8"
      strokeLinejoin="round"
    />
  ));
}

/** Cardboard, and paler for each other job that shares the pallet. */
export const jobPaint = (index: number) =>
  `color-mix(in srgb, var(--plan-wood) ${[100, 50, 25, 8][index] ?? 8}%, var(--plan-background))`;

/** Which job each box is of, from the wood up: of every other one at least one. */
function boxesOf(full: number, others: readonly number[]) {
  const boxes = (part: number) =>
    Math.round(Math.min(1, Math.max(0, part)) * ALONG * ACROSS * UP);
  const above = others.flatMap((part, index) =>
    Array<number>(Math.max(1, boxes(part))).fill(index + 1),
  );
  const own = Math.max(0, boxes(full) - above.length);
  return [...Array<number>(own).fill(0), ...above];
}

/** The pallet that is being packed, as full as its number of pieces says. */
export function PalletPicture({
  full,
  others = [],
  job: first = 0,
  place,
}: {
  /** 1 is a pallet as it was planned. */
  readonly full: number;
  /** How much of that is of each other job on it. */
  readonly others?: readonly number[];
  /** Which job of the pallet it is, when it is not the first one. */
  readonly job?: number;
  /** Written on the floor beside it. */
  readonly place?: string | undefined;
}) {
  const [w, d] = [ALONG * BOX.x, ACROSS * BOX.y];
  const name =
    place && place.length > PLACE.letters
      ? `${place.slice(0, PLACE.letters - 1)}…`
      : place;
  const word = projectIsometricPoint({ x: w / 2, y: d + EDGE + 5, z: 0 });
  return (
    <svg
      viewBox="-90 -92 180 176"
      aria-hidden="true"
      className="mx-auto h-44 max-w-full [@media(max-height:40rem)]:h-28"
    >
      <polygon
        points={face([
          [-EDGE, -EDGE, 0],
          [w + EDGE, -EDGE, 0],
          [w + EDGE, d + EDGE + 8, 0],
          [-EDGE, d + EDGE + 8, 0],
        ])}
        fill="var(--plan-floor)"
        stroke="var(--plan-wall)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {name ? (
        <text
          transform={`matrix(1 0.5 -1 0.5 ${word.x} ${word.y})`}
          textAnchor="middle"
          fontSize={Math.min(12, 100 / name.length)}
          // A wide letter would otherwise reach over the edge of the floor.
          {...(name.length > 8
            ? { textLength: PLACE.width, lengthAdjust: "spacingAndGlyphs" }
            : {})}
          fontWeight="700"
          fill="var(--plan-muted)"
        >
          {name}
        </text>
      ) : null}
      <Box at={[0, 0, 0]} size={[w, d, WOOD]} />
      {boxesOf(full, others).map((job, i) => {
        const at = i % (ALONG * ACROSS);
        return (
          <Box
            key={i}
            at={[
              (at % ALONG) * BOX.x,
              Math.floor(at / ALONG) * BOX.y,
              WOOD + Math.floor(i / (ALONG * ACROSS)) * BOX.z,
            ]}
            size={[BOX.x, BOX.y, BOX.z]}
            paint={job + first ? jobPaint(job + first) : undefined}
          />
        );
      })}
    </svg>
  );
}
