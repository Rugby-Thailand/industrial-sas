// A Director that also numbers the steps: each step() puts its caption beside
// the app, and tap() outlines the control before pressing it.
import { Director } from "../readme-assets/director.mjs";

// Thai reads at roughly 15 characters a second; nobody should have to pause.
const readingMs = (text) => Math.min(2200, 500 + text.length * 32);

export class Guide extends Director {
  steps = [];

  /** Shows the next numbered caption and waits long enough to read it. */
  async step(text, { wait = readingMs(text) } = {}) {
    this.steps.push({ text, at: this.recorder.now() });
    await this.wait(wait);
  }

  /** The closing caption: what the viewer should now see. */
  async done(text, { hold = 2400 } = {}) {
    this.steps.push({ text, at: this.recorder.now(), done: true });
    await this.wait(hold);
  }

  /** Outlines a control; pass null to remove the outline. */
  async outline(target) {
    const box = target ? await target.boundingBox() : null;
    await this.page.evaluate((box) => {
      document.getElementById("__ro")?.remove();
      if (!box) return;
      const ring = document.createElement("div");
      ring.id = "__ro";
      ring.style.cssText = `position:fixed;z-index:2147483645;pointer-events:none;box-sizing:border-box;
left:${box.x - 5}px;top:${box.y - 5}px;width:${box.width + 10}px;height:${box.height + 10}px;
border:3px solid #f97316;border-radius:12px;box-shadow:0 0 0 4px rgb(249 115 22/.22)`;
      document.body.append(ring);
    }, box);
  }

  /**
   * Scrolls to a control, then waits until it has stopped sliding and nothing
   * covers its centre, so a tap can never land on another button.
   */
  async still(target) {
    let last = "";
    for (let i = 0; i < 50; i += 1) {
      const { box, clear } = await target.evaluate((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
        return {
          box: [x, y, width, height].map(Math.round).join(),
          clear:
            node.contains(hit) ||
            Boolean(hit?.closest("label")?.contains(node)),
        };
      });
      if (box === last && clear) return;
      if (box === last)
        await target.evaluate((node) =>
          node.scrollIntoView({ block: "center", behavior: "smooth" }),
        );
      last = box;
      await this.wait(clear ? 60 : 250);
    }
    throw new Error(`Covered or still moving: ${target}`);
  }

  /** Points at something to read, without pressing it. */
  async show(target, { ms = 1800 } = {}) {
    await target.waitFor();
    await target.evaluate((node) => {
      const { top, bottom } = node.getBoundingClientRect();
      if (top < 0 || bottom > innerHeight)
        node.scrollIntoView({ block: "center", behavior: "smooth" });
    });
    let last;
    for (let i = 0; i < 30; i += 1) {
      await this.wait(150);
      const box = JSON.stringify(await target.boundingBox());
      if (box === last) break;
      last = box;
    }
    await this.outline(target);
    await this.wait(ms);
    await this.outline(null);
  }

  async tap(target, { ms = 550, pause = 350 } = {}) {
    await this.still(target);
    await this.outline(target);
    await this.move(target, ms);
    await this.wait(300);
    await this.outline(null);
    await this.click(target, { ms: 0, pause });
  }

  async enter(target, text, options) {
    await this.still(target);
    await this.outline(target);
    await this.move(target, 550);
    await this.outline(null);
    await this.type(target, text, { delay: 55, ...options });
  }

  /** Sets a date or time field in one go, as its picker would. */
  async set(target, value) {
    await this.still(target);
    await this.outline(target);
    await this.move(target, 550);
    await this.wait(250);
    await target.fill(value);
    await this.outline(null);
    await this.wait(500);
  }
}
