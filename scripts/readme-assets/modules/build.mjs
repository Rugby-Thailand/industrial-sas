// Writes docs/readme/modules/<slug>.svg for every module listed here.
// Usage: node scripts/readme-assets/modules/build.mjs [slug ...]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import attendance from "./attendance.mjs";
import customerLine from "./customer-line.mjs";
import goods from "./goods.mjs";
import { createKit, LOOP, renderCard } from "./kit.mjs";
import purchasing from "./purchasing.mjs";
import scan from "./scan.mjs";
import storage from "./storage.mjs";

const modules = {
  storage,
  goods,
  scan,
  purchasing,
  "customer-line": customerLine,
  attendance,
};
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "../../../docs/readme/modules");
const only = process.argv.slice(2);
const unknown = only.filter((slug) => !(slug in modules));
if (unknown.length) throw new Error(`Unknown module: ${unknown.join(", ")}`);

mkdirSync(out, { recursive: true });
for (const slug of only.length ? only : Object.keys(modules)) {
  const kit = createKit(LOOP);
  const card = modules[slug](kit);
  const svg = renderCard(kit, card);
  writeFileSync(join(out, `${slug}.svg`), svg);
  console.log(
    `${slug}.svg ${(svg.length / 1024).toFixed(1)} KB, ${card.height}px tall`,
  );
}
