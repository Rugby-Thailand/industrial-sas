// Before/after checkpoint composites: node annotate-checkpoint.mjs <repo> <before> <after>
import { chromium } from "@playwright/test";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const [repo, before, after] = process.argv.slice(2);
const out = join(
  repo,
  "docs/plans/ui-improvement-loop-2026-11-04/stages/s2/annotated",
);
mkdirSync(out, { recursive: true });
const dir = (k) => join(repo, `output/ui-loop/s2/loop-${k}`);
// Median-of-3 scores when present (decision D-gate-median), else the single run.
const scores = (k, a) => {
  const median = join(dir(k), `median-${a}.json`);
  if (existsSync(median))
    return Object.fromEntries(
      JSON.parse(readFileSync(median, "utf8")).screens.map((s) => [
        s.id,
        s.median,
      ]),
    );
  const single = k === "13" ? `audit-${a}-b.json` : `audit-${a}.json`;
  return Object.fromEntries(
    JSON.parse(readFileSync(join(dir(k), single), "utf8")).screens.map((s) => [
      s.id,
      s.score,
    ]),
  );
};
const S = {
  sol: [scores(before, "sol"), scores(after, "sol")],
  opus: [scores(before, "opus"), scores(after, "opus")],
};
const NOTES = {
  "scan-tickets-empty": [
    "Method buttons use short labels that never wrap",
    "One empty-state block: what is missing, then which method to use",
    "Photo AI uses the same icon on every step",
  ],
  "scan-ticket-photo": [
    "Counter and thumbnails share one line; framing hint hides once a photo exists",
    "Camera and shutter stay in view",
    "Choose photos / Read with AI live in the bottom bar",
  ],
  "scan-ticket-incomplete": [
    "Open mode keeps its name with an ✕ instead of a wrapped “Close scanner”",
    "Camera and image sit side by side; formats moved into the error, one privacy line remains",
    "Latest-scan status keeps the code on one line",
  ],
  "scan-image-crop": [
    "While cropping, other image sources are hidden — one task on screen",
    "Crop exit reads “Use whole image” as a plain outline",
    "AI read of the crop is a quiet secondary link",
  ],
  "scan-location-image-read": [
    "Read card names the registered place before you use the code",
    "Unregistered codes get a warning badge instead",
  ],
  "scan-records-all": [
    "Status badge sits beside the job number",
    "Location comes right after the record; date and source drop to a small line",
    "Values never split mid-word; free-text locations say “Noted on ticket”",
  ],
  "scan-records-delete-confirm": [
    "Mapped location is labelled Location, not “Recorded location text”",
    "Cancel sits in the thumb position; Delete above it",
    "Codes use the monospace slashed-zero style",
  ],
  "package-scan-camera-accepted": [
    "Last three scans listed, newest first",
    "Done shows the count",
    "Single short privacy line under the sources",
    "Clear instruction: start from the top box",
  ],
  "package-scan-camera-error": [
    "Shorter Thai error that no longer splits a word",
    "Rejected code is bold; duplicate scans now say so",
  ],
  "scan-ticket-dirty-guard": [
    "Guard opens near the thumb on phones",
    "Copy says exactly what will be lost",
    "Location step shows the kept tickets with Back to tickets",
  ],
  "package-scan-progress": [
    "Move up / Move down fixes the stack order without rescanning",
    "Fullness steps move by 10 for a visual estimate",
    "Verified location shown in mono; button reads Rescan location",
  ],
};
const variant = "th-mobile-light";
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1180, height: 1000 },
  deviceScaleFactor: 1,
});
for (const [id, notes] of Object.entries(NOTES)) {
  // setContent pages cannot read file:// URLs, so images are inlined.
  const img = (k) =>
    "data:image/png;base64," +
    readFileSync(join(dir(k), `${id}__${variant}.png`)).toString("base64");
  const sc = (a) => `${S[a][0][id] ?? "–"} → <b>${S[a][1][id] ?? "–"}</b>`;
  await page.setContent(
    `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;font:15px/1.45 -apple-system,"Thonburi",sans-serif;background:#f4f5f7;color:#111}
    #c{display:inline-block;padding:24px;background:#f4f5f7}
    h1{font-size:20px;margin:0 0 4px} .sub{color:#555;margin:0 0 16px}
    .row{display:flex;gap:20px;align-items:flex-start}
    figure{margin:0;background:#fff;border:1px solid #d9dce1;border-radius:12px;padding:10px}
    figcaption{font-weight:600;margin-bottom:8px} figure img{width:390px;display:block;border-radius:6px}
    .notes{width:300px;background:#fff;border:1px solid #d9dce1;border-radius:12px;padding:14px}
    ol{margin:8px 0 0;padding-left:20px} li{margin:0 0 10px}
    .score{display:flex;gap:16px;margin-bottom:6px} .pill{background:#eef1f5;border-radius:999px;padding:3px 10px}
    .after{outline:3px solid #2563eb}
  </style></head><body><div id="c">
    <h1>${id}</h1><p class="sub">Stage 2 · loop ${before} → loop ${after} · Thai phone, light theme</p>
    <div class="row">
      <figure><figcaption>Before · loop ${before}</figcaption><img src="${img(before)}"></figure>
      <figure class="after"><figcaption>After · loop ${after}</figcaption><img src="${img(after)}"></figure>
      <div class="notes"><div class="score"><span class="pill">Sol ${sc("sol")}</span><span class="pill">Opus ${sc("opus")}</span></div>
      <b>What improved</b><ol>${notes.map((n) => `<li>${n}</li>`).join("")}</ol></div>
    </div></div></body></html>`,
    { waitUntil: "load" },
  );
  await page
    .locator("#c")
    .screenshot({
      path: join(out, `checkpoint-loop-${after}-${id}__${variant}.jpg`),
      type: "jpeg",
      quality: 85,
    });
  console.log(id);
}
await browser.close();
