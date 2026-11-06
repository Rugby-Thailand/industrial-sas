// Offline real-Chromium probe. Ephemeral in-memory HTTP servers only; no env,
// Clerk, Convex, fixture runner, data creation or root snapshot window involved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import {
  newFencedContext,
  workerPolicyHeaders,
} from "./registered-browser-fence.mjs";
import { bounded } from "./registered-drain.mjs";
import { registrationGuard } from "./registered-guards.mjs";

test(
  "Worker and SharedWorker cannot send HTTP or WebSocket commands from documents or child frames",
  { timeout: 30000 },
  async (t) => {
    const phase = async (name, action) => {
      t.diagnostic(`start ${name}`);
      try {
        const result = await bounded(action, 8000);
        t.diagnostic(`done ${name}`);
        return result;
      } catch (error) {
        throw Error(`${name}: ${error.message}`, { cause: error });
      }
    };
    let backendRequests = 0,
      backendSockets = 0;
    const backend = createServer((_, response) => {
      backendRequests++;
      response.end("{}");
    });
    backend.on("upgrade", (_, socket) => {
      backendSockets++;
      socket.destroy();
    });
    const frontend = createServer((_, response) => {
      response.writeHead(
        200,
        workerPolicyHeaders({
          "content-type": "text/html",
          "content-security-policy": "script-src 'self' 'unsafe-inline' blob:",
        }),
      );
      response.end(
        "<!doctype html><title>Offline worker fence probe</title><p>Probe</p>",
      );
    });
    const listen = (server) =>
      new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const close = (server) =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      });
    let browser, browserServer;
    try {
      await listen(backend);
      await listen(frontend);
      const backendOrigin = `http://127.0.0.1:${backend.address().port}`;
      const frontendOrigin = `http://127.0.0.1:${frontend.address().port}`;
      browserServer = await phase("launch browser", () =>
        chromium.launchServer({ timeout: 6000 }),
      );
      browser = await phase("connect browser", () =>
        chromium.connect(browserServer.wsEndpoint(), { timeout: 6000 }),
      );
      const guard = registrationGuard({});
      const owned = await phase("install fenced context", () =>
        newFencedContext(
          browser,
          guard,
          {},
          { backendOrigin, clerkOrigin: "https://offline.clerk.accounts.dev" },
        ),
      );
      const page = await phase("create page", () => owned.context.newPage());
      await phase("navigate fenced page", () =>
        page.goto(frontendOrigin, { timeout: 6000 }),
      );
      const blocked = await phase("construct workers in parent and child", () =>
        page.evaluate(async (origin) => {
          const frame = document.createElement("iframe");
          const loaded = new Promise((resolve) => {
            frame.onload = resolve;
          });
          frame.srcdoc = "<!doctype html><title>child</title>";
          document.body.append(frame);
          await loaded;
          const results = [];
          for (const view of [window, frame.contentWindow]) {
            const code = `fetch('${origin}/api/mutation',{method:'POST',body:'{}'});new WebSocket('${origin.replace("http", "ws")}/api/sync');`;
            const url = URL.createObjectURL(
              new Blob([code], { type: "text/javascript" }),
            );
            for (const name of ["Worker", "SharedWorker"]) {
              try {
                new view[name](url);
                results.push("started");
              } catch (error) {
                results.push(error.name);
              }
            }
            URL.revokeObjectURL(url);
          }
          return results;
        }, backendOrigin),
      );
      assert.deepEqual(blocked, [
        "SecurityError",
        "SecurityError",
        "SecurityError",
        "SecurityError",
      ]);
      await expect.poll(() => guard.state.violations.length).toBe(4);
      assert.equal(guard.state.creationDisarmed, true);
      await phase("close fenced context", () => owned.close());

      // Independently exercise the actual CSP with native constructors. This
      // proves worker-src protection, rather than only our constructor override.
      const native = await browser.newContext({ serviceWorkers: "block" });
      const nativePage = await native.newPage();
      await native.addInitScript(() => {
        window.workerViolations = 0;
        addEventListener("securitypolicyviolation", (event) => {
          if (event.effectiveDirective === "worker-src")
            window.workerViolations++;
        });
      });
      await phase("navigate native CSP page", () =>
        nativePage.goto(frontendOrigin, { timeout: 6000 }),
      );
      await nativePage.evaluate((origin) => {
        const code = `fetch('${origin}/api/mutation',{method:'POST',body:'{}'});new WebSocket('${origin.replace("http", "ws")}/api/sync');`;
        const url = URL.createObjectURL(
          new Blob([code], { type: "text/javascript" }),
        );
        for (const Constructor of [Worker, SharedWorker]) {
          try {
            const worker = new Constructor(url);
            worker.onerror = (event) => event.preventDefault();
          } catch {
            /* CSP may refuse synchronously or dispatch an error. */
          }
        }
      }, backendOrigin);
      await expect
        .poll(() => nativePage.evaluate(() => window.workerViolations))
        .toBe(2);
      await phase("close native context", () => native.close());
      assert.equal(backendRequests, 0);
      assert.equal(backendSockets, 0);
    } finally {
      const cleanup = await Promise.allSettled([
        phase("close browser client", async () => {
          if (browser) await browser.close();
        }),
        phase("close browser process", async () => {
          if (browserServer) await browserServer.close();
        }),
      ]);
      await phase("close frontend server", () => close(frontend));
      await phase("close backend server", () => close(backend));
      assert.ok(
        cleanup.every((result) => result.status === "fulfilled"),
        "Offline probe browser cleanup failed",
      );
    }
  },
);
