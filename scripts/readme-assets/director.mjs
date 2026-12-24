// Records a page through the Chrome DevTools screencast and gives scenes a
// small vocabulary: an eased fake cursor, click ripples, typing and smooth zoom.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OVERLAY = (touch) => {
  if (document.getElementById("__rc")) return;
  const css = document.createElement("style");
  css.textContent = `
#__rc{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:26px;height:26px;
  transition:transform var(--rc-ms,700ms) cubic-bezier(.65,0,.35,1);filter:drop-shadow(0 2px 3px rgb(0 0 0/.3))}
.__rr{position:fixed;z-index:2147483646;pointer-events:none;width:44px;height:44px;margin:-22px 0 0 -22px;
  border-radius:50%;background:rgb(37 99 235/.28);border:2px solid rgb(37 99 235/.55);animation:__rr .55s ease-out forwards}
@keyframes __rr{from{transform:scale(.2);opacity:1}to{transform:scale(1.25);opacity:0}}
html.__rz{transition:transform var(--rz-ms,800ms) cubic-bezier(.65,0,.35,1)}
*::-webkit-scrollbar{display:none}`;
  document.head.append(css);
  const cursor = document.createElement("div");
  cursor.id = "__rc";
  // A finger tip on phones, an arrow on desktops; both point at their (4, 2).
  cursor.innerHTML = touch
    ? '<i style="position:absolute;left:-14px;top:-16px;width:36px;height:36px;border-radius:50%;background:rgb(15 23 42/.28);border:2px solid rgb(255 255 255/.9);box-sizing:border-box"></i>'
    : '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 2.5v17l4.6-4.3 3 6.6 3.1-1.4-3-6.4H18z" fill="#0f172a" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  document.body.append(cursor);
  document.documentElement.classList.add("__rz");
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Director {
  constructor(page, { touch = false } = {}) {
    this.page = page;
    this.touch = touch;
    this.at = { x: 0, y: 0 };
  }

  async ready() {
    await this.page.evaluate(OVERLAY, this.touch);
    await this.place(this.at.x, this.at.y, 0);
  }

  async place(x, y, ms) {
    await this.page.evaluate(
      ([x, y, ms]) => {
        const c = document.getElementById("__rc");
        c.style.setProperty("--rc-ms", `${ms}ms`);
        c.style.transform = `translate(${x - 4}px, ${y - 2}px)`;
      },
      [x, y, ms],
    );
    this.at = { x, y };
  }

  /** Glide the cursor to a locator (or {x,y}) and hover it for real. */
  async move(target, ms = 600) {
    const { x, y } = await this.point(target);
    await this.ready();
    await this.place(x, y, ms);
    await this.page.mouse.move(x, y, { steps: 8 });
    await sleep(ms + 60);
  }

  async click(target, { ms = 600, pause = 300 } = {}) {
    await this.move(target, ms);
    await this.page.evaluate(
      ([x, y]) => {
        const r = document.createElement("div");
        r.className = "__rr";
        r.style.left = `${x}px`;
        r.style.top = `${y}px`;
        document.body.append(r);
        setTimeout(() => r.remove(), 700);
      },
      [this.at.x, this.at.y],
    );
    await this.page.mouse.down();
    await sleep(90);
    await this.page.mouse.up();
    await sleep(pause);
  }

  async type(target, text, { delay = 75 } = {}) {
    await this.click(target);
    await target.fill("");
    await this.page.keyboard.type(text, { delay });
    await sleep(300);
  }

  /** Smoothly scale the page around a locator; zoom(null) resets. */
  async zoom(target, scale = 1.35, ms = 900) {
    const origin = target ? await this.point(target) : this.at;
    await this.page.evaluate(
      ([x, y, s, ms]) => {
        const h = document.documentElement;
        h.style.setProperty("--rz-ms", `${ms}ms`);
        h.style.transformOrigin = `${x}px ${y}px`;
        h.style.transform = s === 1 ? "" : `scale(${s})`;
      },
      [origin.x, origin.y, target ? scale : 1, ms],
    );
    await sleep(ms + 80);
  }

  /** Eased scroll by dy pixels, like a finger flick. */
  async scroll(dy, ms = 1200) {
    const steps = Math.round(ms / 16);
    let done = 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const target = dy * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
      await this.page.mouse.wheel(0, target - done);
      done = target;
      await sleep(16);
    }
    await sleep(200);
  }

  async drag(from, to, ms = 1400) {
    const a = await this.point(from);
    const b = await this.point(to);
    await this.move(a, 500);
    await this.page.mouse.down();
    const steps = Math.round(ms / 16);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const x = a.x + (b.x - a.x) * e;
      const y = a.y + (b.y - a.y) * e;
      await this.place(x, y, 0);
      await this.page.mouse.move(x, y);
      await sleep(16);
    }
    await this.page.mouse.up();
  }

  async point(target) {
    if ("x" in target) return target;
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error(`Not visible: ${target}`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  wait(ms) {
    return sleep(ms);
  }

  /** Hard cut: stop recording until ready() resolves, so slow loads never show. */
  async cut(ready) {
    this.recorder?.pause();
    try {
      await ready();
      await sleep(400);
    } finally {
      this.recorder?.resume();
      // Nudge the cursor so the screencast emits the settled page at once.
      await this.place(this.at.x + 0.5, this.at.y, 0);
    }
  }
}

/** Shows other names on screen for the `[from, to]` pairs, and hides Next.js dev tools. */
export async function swapText(page, pairs) {
  await page.addInitScript((pairs) => {
    const swap = (node) => {
      for (const [from, to] of pairs)
        if (node.nodeValue.includes(from))
          node.nodeValue = node.nodeValue.replaceAll(from, to);
    };
    const walk = (root) => {
      const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (it.nextNode()) swap(it.currentNode);
    };
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") swap(r.target);
        r.addedNodes.forEach((n) =>
          n.nodeType === 3 ? swap(n) : n.nodeType === 1 && walk(n),
        );
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    document.addEventListener("DOMContentLoaded", () => {
      walk(document.body);
      const hide = document.createElement("style");
      hide.textContent = "nextjs-portal{display:none!important}";
      document.head.append(hide);
    });
  }, pairs);
}

/**
 * Start a screencast. Returns { now, stop, pause, resume }; stop() resolves to
 * { frames, end } with paused time removed, so a cut hides slow loads.
 */
export async function record(page, dir, { width, height }) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  let paused = false;
  let pausedAt = 0;
  let offset = 0;
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    if (paused) return;
    const file = join(dir, `${String(frames.length).padStart(5, "0")}.jpg`);
    writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ file, t: metadata.timestamp - offset });
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 94,
    maxWidth: width,
    maxHeight: height,
  });
  return {
    /** Seconds on the clip's own clock, which stops during cuts. */
    now: () => (paused ? pausedAt : Date.now() / 1000) - offset,
    pause() {
      paused = true;
      pausedAt = Date.now() / 1000;
    },
    resume() {
      offset += Date.now() / 1000 - pausedAt;
      paused = false;
    },
    async stop() {
      const end = Date.now() / 1000 - offset;
      await cdp.send("Page.stopScreencast");
      await sleep(100);
      writeFileSync(join(dir, "frames.json"), JSON.stringify(frames));
      return { frames, end };
    },
  };
}
