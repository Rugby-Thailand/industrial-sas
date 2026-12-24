// @vitest-environment node
import {
  BinaryBitmap,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from "@zxing/library";
import { describe, expect, it } from "vitest";
import { code128 } from "./code128";

/** Paints the bars and reads them with the app's own scanner library. */
function scanned(text: string) {
  const code = code128(text)!;
  const scale = 3;
  const width = code.width * scale;
  const height = 60;
  const light = new Uint8ClampedArray(width * height).fill(255);
  for (const [x, wide] of code.bars)
    for (let row = 0; row < height; row++)
      light.fill(0, row * width + x * scale, row * width + (x + wide) * scale);
  const result = new MultiFormatReader().decodeWithState(
    new BinaryBitmap(
      new HybridBinarizer(new RGBLuminanceSource(light, width, height)),
    ),
  );
  return result.getText();
}

describe("Code 128", () => {
  it.each(["A1", "FG1-L01", "PD-F1-12-3", "ab~ 0"])(
    "a scanner reads %s",
    (code) => expect(scanned(code)).toBe(code),
  );
  it("leaves white on both sides", () => {
    const { bars, width } = code128("A1")!;
    const [x, wide] = bars.at(-1)!;
    expect(bars[0]![0]).toBe(10);
    expect(width - x - wide).toBe(10);
  });
  it("says when it cannot hold a text", () => {
    expect(code128("ช่อง 1")).toBeNull();
    expect(code128("")).toBeNull();
  });
});
