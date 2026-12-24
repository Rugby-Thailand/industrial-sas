import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";

const qr = (value, size = 170) =>
  renderToStaticMarkup(
    createElement(QRCodeSVG, { value, size, marginSize: 2 }),
  );

/** Where every camera feed for `dir` is written. */
export const cameraFile = (dir) => resolve(dir, "camera.y4m");

/** Something on a desk, as a looping camera feed with a slight hand-held drift. */
async function film(browser, dir, card, panX) {
  mkdirSync(dir, { recursive: true });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  await page.setContent(`<body style="margin:0;height:720px;display:grid;place-items:center;
background:radial-gradient(circle at 30% 20%,#8a7560,#4b3d30);font-family:Helvetica,Arial,'Sukhumvit Set',sans-serif">
<div style="transform:rotate(-2deg);background:#fdfcf8;padding:30px 40px;border-radius:8px;box-shadow:0 30px 60px rgb(0 0 0/.45)">${card}</div></body>`);
  const png = resolve(dir, "camera.png");
  await page.screenshot({ path: png });
  await page.close();
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-loop",
    "1",
    "-i",
    png,
    "-t",
    "14",
    "-r",
    "15",
    "-vf",
    `scale=1700:-1,crop=960:540:${panX}+10*sin(t*1.7):205+8*cos(t*1.3),format=yuv420p`,
    cameraFile(dir),
  ]);
  return cameraFile(dir);
}

/** A printed job ticket; pans like a phone, Job No. first, then the product code. */
export async function ticketCamera(browser, dir, ticket) {
  const code = (label, value) =>
    `<div style="text-align:center;font-size:15px;font-weight:600;color:#333">${qr(value)}<div>${label}</div></div>`;
  return film(
    browser,
    dir,
    `<div style="width:980px"><div style="display:flex;justify-content:space-between;font-weight:700;font-size:32px">${ticket.heading}<span style="font-size:22px;color:#555">${ticket.maker}</span></div>
<div style="display:flex;gap:34px;margin-top:22px;align-items:center">${code(ticket.codeLabels[0], ticket.order)}
<div style="flex:1;font-size:24px;line-height:1.65">${ticket.rows.map(([name, value]) => `<b>${name}</b> ${value}`).join("<br>")}</div>
${code(ticket.codeLabels[1], ticket.product)}</div></div>`,
    "740*(0.5-0.5*cos(PI*min(max(t-1.2\\,0)/2.2\\,1)))",
  );
}

/** A QR label on a rack or a pallet. */
export async function labelCamera(browser, dir, { title, code, value }) {
  return film(
    browser,
    dir,
    `<div style="text-align:center;padding:6px 26px"><div style="font-weight:700;font-size:34px">${title}</div>
${qr(value, 230)}<div style="font-size:22px;font-weight:600;color:#333">${code}</div></div>`,
    "370",
  );
}
