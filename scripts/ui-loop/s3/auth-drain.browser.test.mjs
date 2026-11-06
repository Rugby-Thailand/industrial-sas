// Disposable local HTTP only. Fake cache action/identity proof; no app/Clerk/backend.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import { createAuthDrain } from "./auth-drain.mjs";
import { createAccounting, createFencedContext } from "./runtime-guards.mjs";
import { closeOwnedRuntime } from "./session-teardown.mjs";
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
test(
  "actual Chromium installed route.fetch drains delayed local POST body and fulfillment before close",
  { timeout: 30000 },
  async () => {
    const received = deferred(),
      release = deferred(),
      connections = new Set(),
      order = [];
    let posts = 0;
    const server = createServer(async (req, res) => {
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers.authorization, undefined);
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("<!doctype html><title>Offline drain fixture</title>");
        return;
      }
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/th/sign-in");
      let body = "";
      for await (const part of req) body += part;
      assert.equal(body, "[]");
      posts++;
      received.resolve();
      await release.promise;
      res.writeHead(200, { "content-type": "text/x-component" });
      res.end("0:null\n");
    });
    server.on("connection", (s) => {
      connections.add(s);
      s.on("close", () => connections.delete(s));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch(),
      accounting = createAccounting(),
      events = [];
    const drain = createAuthDrain(accounting, (e) => {
      events.push(e);
      if (e.phase === "complete") order.push("handler-complete");
    });
    let ctx;
    try {
      ctx = await createFencedContext(browser, {}, [], {
        base,
        auth: {
          origin: "https://offline.invalid",
          sessionId: "sess_fake",
          cacheAction: { matches: (id) => id === "fake-action" },
        },
        accounting,
        authDrain: drain,
        nextSocketId: () => assert.fail("No sockets"),
        documents: {
          install: async () => {},
          capture: async () => ({
            available: () => true,
            signIn: () => true,
            matchesUrl: (url) => url === base + "/th/sign-in",
          }),
          verify: async () => true,
        },
      });
      const page = await ctx.newPage();
      await page.goto(base + "/th/sign-in");
      const request = page
        .evaluate(() =>
          fetch(location.href, {
            method: "POST",
            headers: {
              "next-action": "fake-action",
              accept: "text/x-component",
              "content-type": "text/plain;charset=utf-8",
              "next-router-state-tree": encodeURIComponent(
                JSON.stringify(["", {}]),
              ),
            },
            body: "[]",
          }).then((r) => r.text()),
        )
        .catch(() => null);
      await received.promise;
      const closing = closeOwnedRuntime({
        contexts: [
          {
            close: async () => {
              order.push("context-close");
              await ctx.close();
            },
          },
        ],
        browser: {
          close: async () => {
            order.push("browser-close");
            await browser.close();
          },
        },
        ownedAuth: {
          close: async () => {
            order.push("owned-auth-cleanup");
            return [];
          },
        },
        accounting,
        authDrain: drain,
      });
      await Promise.resolve();
      assert.ok(!order.includes("context-close"));
      release.resolve();
      assert.deepEqual(await closing, []);
      await request;
      assert.deepEqual(order, [
        "handler-complete",
        "context-close",
        "browser-close",
        "owned-auth-cleanup",
      ]);
      assert.equal(posts, 1);
      accounting.closed();
      assert.equal(accounting.safe(), true);
      assert.equal(accounting.state.deliveries.length, 0);
      assert.equal(accounting.state.authDeliveries[0].status, "responded");
      assert.equal(drain.summary().deliveries[0].fulfilled, true);
      console.log(
        JSON.stringify({
          offlineFixtureOnly: true,
          clerkCalls: 0,
          backendCalls: 0,
          businessWrites: 0,
          localFakeAuthPosts: posts,
          order,
          drain: drain.summary(),
          safe: accounting.safe(),
        }),
      );
    } finally {
      release.resolve();
      await ctx?.close();
      await browser.close();
      for (const s of connections) s.destroy();
      await new Promise((r) => server.close(r));
    }
  },
);
