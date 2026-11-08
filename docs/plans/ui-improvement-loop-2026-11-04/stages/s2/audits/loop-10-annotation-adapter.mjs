// Stage-owned offline input adapter; exact shared rendering functions, no shared-file edits.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { chromium } from "@playwright/test";
const out = resolve("output/ui-loop/s2/loop-10"),
  stage = resolve("docs/plans/ui-improvement-loop-2026-11-04/stages/s2");
const batch = Number(process.argv[2]);
if (![1, 2, 3, 4].includes(batch))
  throw Error("One bounded batch1..4 required");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const original = readFileSync(join(out, "captures.json"));
const captions = JSON.parse(
  readFileSync(join(out, "annotation-items-draft.json"), "utf8"),
);
if (sha(original) !== captions.originalCaptureIndexSha256)
  throw Error("Frozen original capture index changed");
const scored = {};
for (const model of ["sol", "opus"]) {
  const report = JSON.parse(
    readFileSync(join(out, `audit-${model}.json`), "utf8"),
  );
  if (report.screens.length !== 26)
    throw Error("Require full26 current scored screens");
  scored[model] = Object.fromEntries(
    report.screens.map((s) => [s.id, s.score]),
  );
}
const before = {};
for (const model of ["sol", "opus"])
  before[model] = Object.fromEntries(
    JSON.parse(
      readFileSync(
        resolve(`output/ui-loop/s2/loop-9/audit-${model}.json`),
        "utf8",
      ),
    ).screens.map((s) => [s.id, s.score]),
  );
const binding = JSON.parse(
  readFileSync(join(out, "annotation-renderer-binding.json"), "utf8"),
);
const renderer = readFileSync("scripts/ui-loop/annotate.mjs", "utf8");
if (sha(renderer) !== binding.rendererSha256) throw Error("Renderer changed");
const esc = renderer.slice(
  renderer.indexOf("const esc ="),
  renderer.indexOf("\n\n/** Scores"),
);
const compose = renderer.slice(
  renderer.indexOf("const STYLE ="),
  renderer.indexOf("\nfunction gallery()"),
);
if (
  sha(esc) !== binding.escSha256 ||
  sha(compose) !== binding.styleAndComposeSha256
)
  throw Error("Rendering function mismatch");
const render = runInNewContext(`${esc}\n${compose}\ncompose`, {
  N: "2",
  args: {
    before: "9",
    loop: "10",
    title:
      "Loop10 captions; marker coordinates unmeasured; protocol/runtime gate not established",
  },
});
const plan = JSON.parse(readFileSync(join(out, "capture-plan.json"), "utf8"))
  .batches[batch - 1];
if (plan.definitions.length > 8)
  throw Error("Bounded batch exceeds8 definitions");
const captures = JSON.parse(original).results.filter((r) =>
  plan.definitions.includes(r.screen),
);
const spec = JSON.parse(readFileSync(join(stage, "screens.json"), "utf8"));
const staged = JSON.parse(original);
for (const r of staged.results)
  r.annotationItems = captions.items
    .filter((c) => c.screen === r.screen)
    .map((c) => ({ ...c, box: null }));
const index = join(out, `captures-annotation-only-batch-${batch}.json`);
if (existsSync(index)) throw Error("Preserve prior annotation attempt");
writeFileSync(index, JSON.stringify(staged, null, 2) + "\n");
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1.5 });
const files = [];
try {
  for (const r of captures) {
    const png = join(out, r.name + ".png"),
      old = resolve(`output/ui-loop/s2/loop-9/${r.name}.png`);
    const paired = existsSync(old);
    if (
      !paired &&
      ![
        "package-scan-review__th-desktop-light",
        "package-scan-review__en-desktop-dark",
      ].includes(r.name)
    )
      throw Error("Missing exact before image");
    const items = captions.items
      .filter((c) => c.screen === r.screen)
      .map((c) => ({
        box: null,
        summary: `Loop ${c.explanationLoop}: ${c.summary.replace(/^Loop10: /, "")}`,
        why: `${c.why} Marker coordinates were not measured; the renderer's not-visible label denotes missing marker evidence here, not proof that the UI element is absent.`,
        source: (c.findingIds ?? []).join(", "),
      }));
    let html = render(
      spec.screens.find((s) => s.id === r.screen),
      r.viewport,
      "file://" + old,
      "file://" + png,
      items,
      { before: paired ? before : {}, after: scored },
      r,
    );
    if (!paired) {
      const beforeColumn = /<div class="col"><h2>Before[^]*?<\/div><\/div>/;
      if (!beforeColumn.test(html))
        throw Error("Before column contract changed");
      html = html.replace(
        beforeColumn,
        '<div class="col"><h2>No prior matching capture</h2><p>New desktop review coverage in Loop10; no before pixels or inferred comparison.</p></div>',
      );
    }
    const temp = join(out, `annotation-only-${r.name}.html`);
    if (existsSync(temp)) throw Error("Preserve prior annotation HTML");
    writeFileSync(temp, html);
    const target = join(stage, "annotated", `loop-10-${r.name}.jpg`);
    if (existsSync(target)) throw Error("Preserve prior rendered frame");
    await page.goto("file://" + temp);
    await page.waitForLoadState("load");
    await page
      .locator("#sheet")
      .screenshot({ path: target, type: "jpeg", quality: 74 });
    files.push({
      path: target,
      sha256: sha(readFileSync(target)),
      beforeSha256: paired ? sha(readFileSync(old)) : null,
      comparison: paired
        ? "exact matching capture"
        : "new coverage; no before frame",
      afterSha256: sha(readFileSync(png)),
      markerCoordinates: "none; explicit null boxes",
    });
  }
} finally {
  await browser.close();
}
if (!readFileSync(join(out, "captures.json")).equals(original))
  throw Error("Original capture metadata changed");
const receipt = join(out, `annotation-adapter-batch-${batch}.json`);
writeFileSync(
  receipt,
  JSON.stringify(
    {
      batch,
      sourceCommit: "4cb6cdc1e97db15336e6ea7da0425fee23425faa",
      rendererBinding: binding,
      frames: files,
      originalCaptureIndexUnchanged: true,
      markerMeasurementsUnavailable: true,
      limits: [
        "68 exact paired original PNGs plus2 new current-only desktop review frames; no invented before image or selector coordinates.",
        "Numeric scores displayed without repairing protocol; Loop10 mandatory-input limitations and package-completion gap remain.",
        "No source, runtime, auth or business execution.",
      ],
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `${files.length} offline annotated frames; no original metadata or pixel changes`,
);
