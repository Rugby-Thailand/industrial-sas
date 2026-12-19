/** The ZXing reader binary in `public/`. Its name carries the first eight hex
 * digits of its SHA-256, so a new binary gets a new URL and the old one can be
 * cached as immutable. */
export const BARCODE_WASM_PATH = "/barcode/zxing_reader.aecc1876.wasm";
