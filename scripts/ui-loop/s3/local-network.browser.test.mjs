// Real Chromium, disposable HTTP/WS fixture only. No app/backend/Clerk calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { chromium } from "@playwright/test";
import { grantAppLocalNetwork } from "./local-network.mjs";
import { createAccounting, createFencedContext } from "./runtime-guards.mjs";

test(
  "origin-scoped LNA fixes fulfilled+routed sockets without granting another origin or bypassing installed endpoint fence",
  { timeout: 45000 },
  async () => {
    const connections = new Set();
    let upgrades = 0;
    const server = createServer((request, response) => {
      assert.equal(request.method, "GET");
      assert.equal(request.url, "/fixture");
      assert.equal(request.headers.cookie, undefined);
      assert.equal(request.headers.authorization, undefined);
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<!doctype html><title>Offline LNA fixture</title>");
    });
    server.on("connection", (socket) => {
      connections.add(socket);
      socket.on("close", () => connections.delete(socket));
    });
    server.on("upgrade", (request, socket) => {
      assert.equal(request.url, "/api/offline/sync");
      assert.equal(request.headers.cookie, undefined);
      assert.equal(request.headers.authorization, undefined);
      upgrades++;
      const accept = createHash("sha1")
        .update(
          request.headers["sec-websocket-key"] +
            "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
        )
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
          accept +
          "\r\n\r\n",
      );
      socket.on("data", (data) => {
        assert.equal(
          data[0] & 0x0f,
          8,
          "Only a closing control frame may reach offline server",
        );
        socket.end(Buffer.from([0x88, 0x00]));
      });
    });
    await new Promise((resolve) => server.listen(0, resolve));
    const base = `http://localhost:${server.address().port}`;
    const other = `http://127.0.0.1:${server.address().port}`;
    const wsUrl = base.replace("http:", "ws:") + "/api/offline/sync";
    const browser = await chromium.launch();
    const receipts = [];
    try {
      for (const mode of [
        "ungranted-control",
        "selected-origin",
        "distinct-origin",
        "installed-endpoint-denial",
      ]) {
        const accounting = createAccounting();
        const installed = mode === "installed-endpoint-denial";
        const context = installed
          ? await createFencedContext(browser, {}, [], {
              base,
              auth: { origin: "https://offline.invalid" },
              accounting,
              nextSocketId: () => assert.fail("Unexpected endpoint connected"),
            })
          : await browser.newContext({ serviceWorkers: "block" });
        const receipt = {
          mode,
          status: [],
          localNetworkBlocked: 0,
          sentApplicationFrames: 0,
          closeCodes: [],
        };
        try {
          if (!installed) {
            await context.route("**/*", async (route) => {
              assert.equal(route.request().method(), "GET");
              assert.ok(
                [base + "/fixture", other + "/fixture"].includes(
                  route.request().url(),
                ),
              );
              await route.fulfill({
                response: await route.fetch({
                  maxRedirects: 0,
                  maxRetries: 0,
                  timeout: 5000,
                }),
              });
            });
            await context.routeWebSocket(wsUrl, (ws) => ws.connectToServer());
          }
          if (mode !== "ungranted-control")
            await grantAppLocalNetwork(context, base);
          const page = await context.newPage();
          const cdp = await context.newCDPSession(page);
          await cdp.send("Network.enable");
          cdp.on("Network.webSocketHandshakeResponseReceived", (event) =>
            receipt.status.push(event.response.status),
          );
          cdp.on("Network.webSocketFrameSent", (event) => {
            if ([1, 2].includes(event.response.opcode))
              receipt.sentApplicationFrames++;
          });
          cdp.on("Network.webSocketFrameError", (event) => {
            if (
              event.errorMessage.includes(
                "ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS",
              )
            )
              receipt.localNetworkBlocked++;
          });
          await page.goto(
            (mode === "distinct-origin" ? other : base) + "/fixture",
          );
          const result = await page.evaluate(
            (url) =>
              new Promise((resolve) => {
                const ws = new WebSocket(url);
                let opened = false,
                  errored = false;
                const timer = setTimeout(() => {
                  ws.close();
                  resolve({ timeout: true });
                }, 5000);
                ws.onopen = () => {
                  opened = true;
                  ws.close();
                };
                ws.onerror = () => {
                  errored = true;
                };
                ws.onclose = (event) => {
                  clearTimeout(timer);
                  resolve({ opened, errored, closeCode: event.code });
                };
              }),
            wsUrl,
          );
          assert.equal(result.timeout, undefined);
          receipt.closeCodes.push(result.closeCode);
          receipt.opened = result.opened;
          assert.equal(result.opened, mode === "selected-origin");
          assert.deepEqual(
            receipt.status,
            mode === "selected-origin" ? [101] : [],
          );
          assert.equal(
            receipt.localNetworkBlocked,
            ["ungranted-control", "distinct-origin"].includes(mode) ? 1 : 0,
          );
          assert.equal(accounting.state.refusals.length, installed ? 1 : 0);
          assert.equal(accounting.state.authDeliveries.length, 0);
          assert.equal(accounting.state.deliveries.length, 0);
          assert.equal(receipt.sentApplicationFrames, 0);
          receipt.refusals = accounting.state.refusals.length;
        } finally {
          await context.close();
          receipt.contextClosed = true;
        }
        receipts.push(receipt);
      }
      assert.equal(upgrades, 1);
    } finally {
      await browser.close();
      for (const socket of connections) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
    console.log(
      JSON.stringify({
        offlineOnly: true,
        authCalls: 0,
        backendCalls: 0,
        businessWrites: 0,
        browserClosed: true,
        serverClosed: true,
        upgrades,
        receipts,
      }),
    );
  },
);
