// Finite actual browser actions for the OFFLINE caller fixture. This is not an
// auth policy: live withSession still does not admit a guard-footer operation.
import {
  assertGuardCase,
  createGuardRouteWitness,
} from "./guard-footer-plan.mjs";
export function createGuardRouteDriver(plan, base, observeProof) {
  assertGuardCase(plan);
  const witness = createGuardRouteWitness(plan, base);
  let index = 0,
    current,
    armed;
  const settle = async (page) => {
    await page.waitForURL(armed, { timeout: 10000 });
    const proof = await observeProof(page);
    witness.observe({ url: page.url(), ...proof });
    current = armed;
    armed = undefined;
    index++;
  };
  return {
    async initial(page) {
      if (index) throw Error("Duplicate guard initial navigation");
      armed = witness.arm();
      await page.goto(armed);
      await settle(page);
    },
    async armNext() {
      if (armed) throw Error("Guard transition already armed");
      armed = witness.arm();
    },
    async settleNext(page) {
      if (!armed) throw Error("Guard transition not armed");
      await settle(page);
    },
    async next(page, kind) {
      if (armed) throw Error("Guard transition already armed");
      armed = witness.arm();
      if (kind === "goto") await page.goto(armed);
      else if (kind === "editor-link") {
        const link = page.locator(`main a[href="${plan.paths.editor}"]`);
        if ((await link.count()) !== 1)
          throw Error("Editor link is not unique");
        await link.click();
      } else if (kind === "back") await page.goBack();
      else if (kind === "forward") await page.goForward();
      else if (kind === "reload") await page.reload();
      else throw Error("Unplanned guard navigation action");
      await settle(page);
    },
    async assertCurrent(page) {
      await page.waitForURL(current, { timeout: 10000 });
    },
    summary: () => witness.summary(),
  };
}
