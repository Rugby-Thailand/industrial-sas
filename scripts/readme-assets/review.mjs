// Builds output/readme/review.png: for each finished clip, three frames decoded
// from the WebP itself and 4× zooms of the frame's corners. Look at it before
// `pnpm readme:publish`; it shows mask, frame and encoding flaws that are too
// small to notice at normal size.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ZOOM = 4;
const CROP = 60;
const FRAME_HEIGHT = 420;

// The box whose corners should be round: the phone screen or the browser window.
function outline(l) {
  return l.sh
    ? { x: l.sx, y: l.sy, w: l.cw, h: l.sh }
    : { x: l.x, y: l.y - l.bar, w: l.cw, h: l.ch + l.bar };
}

export async function reviewSheet(browser, finalDir, names, out) {
  const clips = names
    .filter((n) => existsSync(join(finalDir, `${n}.layout.json`)))
    .map((name) => ({
      name,
      webp: readFileSync(join(finalDir, `${name}.webp`)).toString("base64"),
      box: outline(
        JSON.parse(readFileSync(join(finalDir, `${name}.layout.json`), "utf8")),
      ),
    }));
  const page = await browser.newPage();
  try {
    // ImageDecoder needs a secure context.
    await page.route("https://review.test/", (r) =>
      r.fulfill({ body: "<html></html>", contentType: "text/html" }),
    );
    await page.goto("https://review.test/");
    const png = await page.evaluate(
      async ({ clips, ZOOM, CROP, FRAME_HEIGHT }) => {
        const rows = [];
        for (const clip of clips) {
          const data = Uint8Array.from(atob(clip.webp), (c) => c.charCodeAt(0));
          const decoder = new ImageDecoder({ data, type: "image/webp" });
          await decoder.tracks.ready;
          const count = decoder.tracks.selectedTrack.frameCount;
          const frames = [];
          for (const at of [0.25, 0.55, 0.85]) {
            const { image } = await decoder.decode({
              frameIndex: Math.floor(count * at),
            });
            frames.push(await createImageBitmap(image));
            image.close();
          }
          rows.push({ ...clip, frames });
        }
        const z = CROP * ZOOM;
        const rowHeight = Math.max(FRAME_HEIGHT, 2 * z + 8) + 48;
        const width =
          Math.max(
            ...rows.map((r) =>
              r.frames.reduce(
                (w, f) => w + (f.width * FRAME_HEIGHT) / f.height + 12,
                0,
              ),
            ),
          ) +
          2 * z +
          40;
        const canvas = new OffscreenCanvas(
          Math.ceil(width),
          rowHeight * rows.length + 16,
        );
        const g = canvas.getContext("2d");
        g.fillStyle = "#fff";
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.imageSmoothingEnabled = false;
        rows.forEach((r, i) => {
          const top = i * rowHeight + 16;
          g.fillStyle = "#0f172a";
          g.font = "600 22px sans-serif";
          g.fillText(r.name, 16, top + 22);
          let left = 16;
          for (const f of r.frames) {
            const w = (f.width * FRAME_HEIGHT) / f.height;
            g.drawImage(f, left, top + 36, w, FRAME_HEIGHT);
            left += w + 12;
          }
          left += 12;
          const { x, y, w, h } = r.box;
          const m = CROP / 4;
          const corners = [
            [x - m, y - m],
            [x + w + m - CROP, y - m],
            [x - m, y + h + m - CROP],
            [x + w + m - CROP, y + h + m - CROP],
          ];
          corners.forEach(([cx, cy], k) => {
            const dx = left + (k % 2) * (z + 8);
            const dy = top + 36 + Math.floor(k / 2) * (z + 8);
            g.drawImage(r.frames[1], cx, cy, CROP, CROP, dx, dy, z, z);
            g.strokeStyle = "#cbd5e1";
            g.strokeRect(dx, dy, z, z);
          });
        });
        const blob = await canvas.convertToBlob({ type: "image/png" });
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let text = "";
        for (let k = 0; k < bytes.length; k += 0x8000)
          text += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
        return btoa(text);
      },
      { clips, ZOOM, CROP, FRAME_HEIGHT },
    );
    writeFileSync(out, Buffer.from(png, "base64"));
  } finally {
    await page.close();
  }
  return out;
}
