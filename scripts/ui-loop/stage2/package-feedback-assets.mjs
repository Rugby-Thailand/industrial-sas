#!/usr/bin/env node
// Read-only scanner inputs, never assignment fixtures. Run under the shared lock.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
const require = createRequire(import.meta.url);
const entry = require.resolve("zxing-wasm/writer");
const { prepareZXingModule, writeBarcode } = await import(entry);
const wasm = readFileSync(
  entry.replace(/dist\/.*$/, "dist/writer/zxing_writer.wasm"),
);
prepareZXingModule({
  overrides: { wasmBinary: new Uint8Array(wasm).buffer },
  fireImmediately: true,
});
const out = "output/ui-loop/assets";
mkdirSync(out, { recursive: true });
const receipts = [];
for (const [name, code] of [
  ["package-accepted", "P-000006"],
  ["package-rejected", "UILOOP-NOT-A-PACKAGE"],
]) {
  const result = await writeBarcode(code, {
    format: "Code128",
    scale: 4,
    addHRT: true,
    addQuietZones: true,
  });
  if (result.error || !result.image)
    throw Error(result.error || "Missing barcode image");
  const bytes = Buffer.from(await result.image.arrayBuffer());
  const path = `${out}/${name}.png`;
  writeFileSync(path, bytes);
  receipts.push({
    path,
    code,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
}
writeFileSync(
  `${out}/stage2-package-feedback-assets.json`,
  JSON.stringify(
    { purpose: "Read-only resolve feedback; no package assignment", receipts },
    null,
    2,
  ) + "\n",
);
