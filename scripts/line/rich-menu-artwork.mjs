#!/usr/bin/env node
// Draws the Staff LINE rich menu PNGs and the reply sender icons.
//   node scripts/line/rich-menu-artwork.mjs
// Reads the layout from convex/model/chat/menuLayout.ts (Node strips its
// types), renders each menu as HTML in headless Chromium, and writes
// public/line/rich-menu/<key>.png (2500×843, under 1 MB) and
// public/line/sender/<agent>.png (240×240). After changing the artwork, bump
// MENU_ARTWORK_VERSION in menuLayout.ts so deployments rebuild their menus.
import { mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";
import { Hourglass, Link2, Package, Sun, UserRound } from "lucide-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  MENU_HEADER_HEIGHT,
  MENU_SIZE,
  TAB_BUTTONS,
  TAB_LABELS,
  UNLINKED_KEY,
  UNLINKED_LABEL,
  allTabMenus,
  menuImagePath,
  tabMenuBoxes,
  tabMenuKey,
} from "../../convex/model/chat/menuLayout.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PUBLIC = resolve(ROOT, "public");
const MAX_BYTES = 1024 * 1024;

// White and blue, light only. Matches the app's primary blue.
const BLUE = "#1d4ed8";
const BLUE_SOFT = "#eff6ff";
const BLUE_LINE = "#bfdbfe";
const INK = "#0f172a";
const FONT =
  '"Noto Sans Thai", "Sukhumvit Set", "Thonburi", "Helvetica Neue", Arial, sans-serif';

const ICONS = {
  today: Sun,
  waiting: Hourglass,
  stock: Package,
  myHr: UserRound,
};
const icon = (component, size, color) =>
  renderToStaticMarkup(
    createElement(component, { size, color, strokeWidth: 2.25 }),
  );

/** Reply senders; keep in step with SENDERS in convex/staffLine/reply.ts. */
const SENDER_ICONS = {
  yongkit: "Y",
  ownerBrief: "O",
  warehouse: "W",
  purchasing: "P",
  hr: "H",
};

const page = (body, { width, height }) => `<!doctype html>
<html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: ${width}px; height: ${height}px; background: #fff;
    font-family: ${FONT}; color: ${INK}; overflow: hidden; }
  .abs { position: absolute; display: flex; align-items: center;
    justify-content: center; }
</style></head><body>${body}</body></html>`;

const at = ({ x, y, width, height }) =>
  `left:${x}px;top:${y}px;width:${width}px;height:${height}px;`;

function tabMenuHtml(menu) {
  const { language, tabs, active } = menu;
  const boxes = tabMenuBoxes(menu);
  const header = tabs
    .map((tab, index) => {
      const on = tab === active;
      const color = on ? "#fff" : BLUE;
      return `<div class="abs" style="${at(boxes.tabs[index])}padding:24px 12px 0;">
        <div class="abs" style="position:relative;width:100%;height:100%;gap:28px;
          border-radius:36px 36px 0 0;background:${on ? BLUE : BLUE_SOFT};">
          ${icon(ICONS[tab], 76, color)}
          <span style="font-size:${tabs.length > 3 ? 64 : 76}px;font-weight:700;color:${color};
            white-space:nowrap;">${TAB_LABELS[tab][language]}</span>
        </div></div>`;
    })
    .join("");
  const rule = `<div style="position:absolute;left:0;top:${MENU_HEADER_HEIGHT - 8}px;
    width:${MENU_SIZE.width}px;height:8px;background:${BLUE};"></div>`;
  const buttons = TAB_BUTTONS[active]
    .map((button, index) => {
      const box = boxes.buttons[index];
      return `<div class="abs" style="${at(box)}padding:44px 28px;">
        <div class="abs" style="position:relative;width:100%;height:100%;padding:0 40px;
          border:6px solid ${BLUE_LINE};border-radius:48px;background:#fff;
          text-align:center;font-size:${language === "en" && button.id === "myHr.announcements" ? 52 : 84}px;font-weight:700;line-height:1.25;">
          ${button.label[language]}</div></div>`;
    })
    .join("");
  return page(header + rule + buttons, MENU_SIZE);
}

function unlinkedHtml() {
  return page(
    `<div class="abs" style="left:0;top:0;width:100%;height:100%;padding:110px 320px;">
      <div class="abs" style="position:relative;width:100%;height:100%;gap:72px;
        border-radius:80px;background:${BLUE};color:#fff;">
        ${icon(Link2, 200, "#fff")}
        <div style="display:flex;flex-direction:column;gap:12px;">
          <span style="font-size:150px;font-weight:700;">${UNLINKED_LABEL.th}</span>
          <span style="font-size:96px;font-weight:600;opacity:.92;">${UNLINKED_LABEL.en}</span>
        </div></div></div>`,
    MENU_SIZE,
  );
}

function senderHtml(letter) {
  return page(
    `<div class="abs" style="left:0;top:0;width:240px;height:240px;border-radius:50%;
      background:${BLUE};color:#fff;font-size:132px;font-weight:700;">${letter}</div>`,
    { width: 240, height: 240 },
  );
}

async function render(browser, html, size, file) {
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 1,
  });
  const tab = await context.newPage();
  await tab.setContent(html, { waitUntil: "load" });
  await tab.evaluate(() => document.fonts.ready);
  await tab.screenshot({ path: file, omitBackground: false });
  await context.close();
  const bytes = statSync(file).size;
  if (bytes > MAX_BYTES) throw new Error(`${file} is ${bytes} bytes (> 1 MB)`);
}

const browser = await chromium.launch();
try {
  mkdirSync(resolve(PUBLIC, "line/rich-menu"), { recursive: true });
  mkdirSync(resolve(PUBLIC, "line/sender"), { recursive: true });
  const menus = [
    [UNLINKED_KEY, unlinkedHtml()],
    ...allTabMenus().map((menu) => [tabMenuKey(menu), tabMenuHtml(menu)]),
  ];
  for (const [key, html] of menus)
    await render(
      browser,
      html,
      MENU_SIZE,
      resolve(PUBLIC, menuImagePath(key).slice(1)),
    );
  for (const [agent, letter] of Object.entries(SENDER_ICONS))
    await render(
      browser,
      senderHtml(letter),
      { width: 240, height: 240 },
      resolve(PUBLIC, `line/sender/${agent}.png`),
    );
  console.log(
    `Wrote ${menus.length} rich menus and ${Object.keys(SENDER_ICONS).length} sender icons.`,
  );
} finally {
  await browser.close();
}
