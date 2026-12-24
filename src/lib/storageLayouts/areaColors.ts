import { normalizeAreaColor } from "../../../convex/model/storageLayout/areaColor";

// A computed copy of --scene-unavailable for contrast math;
// theme-contrast.test.ts keeps them equal.
const DEFAULT_AREA_COLOR = "#46566A";

export function resolveAreaColor(color?: string): string {
  return (color && normalizeAreaColor(color)) || DEFAULT_AREA_COLOR;
}

export function areaColorText(color?: string): string {
  const hex = resolveAreaColor(color).slice(1);
  const channels = [0, 2, 4].map((offset) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance =
    channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
  return luminance > 0.179 ? "#000000" : "#FFFFFF";
}
