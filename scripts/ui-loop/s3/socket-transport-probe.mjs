// Credential-free transport diagnosis. No app, Clerk, query or business frames.
// Run through the shared heavy wrapper. All servers/contexts are owned here.
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { createAccounting, installContextFence } from "./runtime-guards.mjs";

const report = {
  schema: 1,
  credentialFree: true,
  appNavigation: false,
  clerkCalls: 0,
  sentApplicationFrames: 0,
  cases: [],
};
const sockets = new Set();
const server = createServer((request, response) => {
  if (request.method !== "GET" || request.url !== "/fixture") {
    response.writeHead(403).end();
    return;
  }
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html><title>Credential-free socket fixture</title>");
});
server.on("connection", (socket) => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
});
let upgrades = 0;
server.on("upgrade", (request, socket) => {
  if (request.url !== "/api/offline/sync") return socket.destroy();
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
  // No application frames accepted or sent. Close promptly on browser close frame.
  socket.on("data", () => socket.end());
});
await new Promise((resolve) => server.listen(0, resolve));
const port = server.address().port;
const browser = await chromium.launch();
try {
  for (const target of ["offline", "backend"]) {
    for (const mode of [
      "native",
      "http-fulfilled",
      "ws-routed",
      "http-and-ws-routed",
      "installed-fence",
    ]) {
      if (target === "offline" && mode === "installed-fence") continue;
      const context = await browser.newContext({ serviceWorkers: "block" });
      const result = {
        target,
        mode,
        httpRouteCalls: 0,
        routedSockets: 0,
        handshakeStatus: [],
        frameErrors: [],
        clientSentFrames: 0,
      };
      const base = `http://localhost:${port}`;
      const accounting = createAccounting();
      try {
        if (mode === "installed-fence") {
          await installContextFence(context, {
            base,
            auth: { origin: "https://offline.invalid" },
            accounting,
            nextSocketId: () => ++result.routedSockets,
          });
        } else {
          if (mode.includes("http"))
            await context.route("**/*", async (route) => {
              result.httpRouteCalls++;
              if (
                route.request().url() !== base + "/fixture" ||
                route.request().method() !== "GET"
              )
                return route.abort();
              const response = await route.fetch({
                maxRedirects: 0,
                maxRetries: 0,
                timeout: 5000,
              });
              await route.fulfill({ response });
            });
          if (mode.includes("ws-routed"))
            await context.routeWebSocket(/.*/, (ws) => {
              result.routedSockets++;
              ws.connectToServer();
            });
        }
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send("Network.enable");
        cdp.on("Network.webSocketHandshakeResponseReceived", (event) =>
          result.handshakeStatus.push(event.response.status),
        );
        cdp.on("Network.webSocketFrameSent", () => result.clientSentFrames++);
        cdp.on("Network.webSocketFrameError", (event) => {
          const error = event.errorMessage;
          result.frameErrors.push(
            error.includes("ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS")
              ? "local-network-access-blocked"
              : error.includes("ERR_CONNECTION_REFUSED")
                ? "connection-refused"
                : error.includes("ERR_ADDRESS_UNREACHABLE")
                  ? "address-unreachable"
                  : error.includes("Unexpected response code")
                    ? "unexpected-http-status"
                    : "other-redacted",
          );
        });
        await page.goto(base + "/fixture", { timeout: 10000 });
        const version = JSON.parse(
          readFileSync("node_modules/convex/package.json", "utf8"),
        ).version;
        const url =
          target === "offline"
            ? `ws://localhost:${port}/api/offline/sync`
            : `ws://127.0.0.1:3370/api/${version}/sync`;
        result.outcome = await page.evaluate(
          (url) =>
            new Promise((resolve) => {
              const ws = new WebSocket(url);
              let done = false;
              const finish = (value) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                ws.close();
                resolve(value);
              };
              const timer = setTimeout(() => finish("timeout"), 4000);
              ws.onopen = () => finish("open");
              ws.onerror = () => finish("error");
            }),
          url,
        );
        result.refusals = accounting.state.refusals.length;
        result.uncertainties = accounting.state.uncertainties.length;
        result.authDeliveries = accounting.state.authDeliveries.length;
        result.businessDeliveries = accounting.state.deliveries.length;
      } finally {
        await context.close();
        result.contextClosed = true;
      }
      report.cases.push(result);
      console.log(JSON.stringify(result));
    }
  }
} finally {
  await browser.close();
  for (const socket of sockets) socket.destroy();
  await new Promise((resolve) => server.close(resolve));
  report.browserClosed = true;
  report.localServerClosed = true;
  report.offlineUpgrades = upgrades;
  writeFileSync(
    `output/ui-loop/s3/loop-1/socket-transport-${Date.now()}.json`,
    JSON.stringify(report, null, 2) + "\n",
    { mode: 0o600 },
  );
}
