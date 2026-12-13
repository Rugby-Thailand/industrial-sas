// Writes docs/readme/modules/<slug>.svg for every module file listed here.
// Usage: node scripts/readme-assets/modules/build.mjs [slug ...]
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createKit, renderCard } from "./kit.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "../../../docs/readme/modules");
const slugs = [
  "storage",
  "goods",
  "scan",
  "purchasing",
  "customer-line",
  "attendance",
];
const only = process.argv.slice(2);

mkdirSync(out, { recursive: true });
for (const slug of only.length ? only : slugs) {
  const { default: build } = await import(`./${slug}.mjs`);
  const kit = createKit(build.loop ?? 12);
  const card = build(kit);
  const svg = renderCard(kit, card);
  writeFileSync(join(out, `${slug}.svg`), svg);
  console.log(
    `${slug}.svg ${(svg.length / 1024).toFixed(1)} KB, ${card.height}px tall`,
  );
}
