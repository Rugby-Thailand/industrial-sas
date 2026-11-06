// Context-wide interception must finish before even the sign-in page is created.
import { bounded } from "./registered-drain.mjs";

export function workerPolicyHeaders(headers = {}) {
  return {
    ...headers,
    "content-security-policy": [
      headers["content-security-policy"],
      "worker-src 'none'",
    ]
      .filter(Boolean)
      .join(", "),
  };
}

export function denyWorkerConstructors() {
  const notifyRefusal = globalThis.__s4WorkerRefused.bind(globalThis);
  const report = () => {
    void notifyRefusal().catch(() => {});
  };
  for (const name of ["Worker", "SharedWorker"]) {
    Object.defineProperty(globalThis, name, {
      configurable: false,
      writable: false,
      value: class DisabledFixtureWorker {
        constructor() {
          report();
          throw new DOMException(
            "Workers are disabled during fixture capture",
            "SecurityError",
          );
        }
      },
    });
  }
  addEventListener("securitypolicyviolation", (event) => {
    if (event.effectiveDirective === "worker-src") report();
  });
}

export async function newFencedContext(browser, guard, options, fenceOptions) {
  const context = await browser.newContext({
    ...options,
    serviceWorkers: "block",
  });
  try {
    const fence = await installBrowserFence(context, guard, fenceOptions);
    return { context, close: () => fence.close() };
  } catch (error) {
    await bounded(() => context.close());
    throw error;
  }
}

export async function installBrowserFence(
  context,
  guard,
  {
    backendOrigin,
    clerkOrigin,
    variant = "auth",
    expectedCompletion,
    closeTimeoutMs = 5000,
  },
) {
  if (context.pages().length)
    throw Error("Refusing to install a fixture fence after a page exists");
  const sockets = new Set();
  let closing = false;
  await context.exposeBinding("__s4WorkerRefused", () =>
    guard.deny("Worker or SharedWorker construction blocked"),
  );
  await context.addInitScript(denyWorkerConstructors);
  await context.route("**/*", async (route) => {
    if (closing) {
      await route.abort("blockedbyclient");
      return;
    }
    const request = route.request();
    if (
      ["worker", "sharedworker", "serviceworker"].includes(
        request.headers()["sec-fetch-dest"],
      )
    ) {
      guard.deny("Worker script request blocked");
      await route.abort("blockedbyclient");
      return;
    }
    if (
      guard.browserHttp(
        request.method(),
        request.url(),
        backendOrigin,
        clerkOrigin,
      )
    ) {
      // route.continue follows redirects without another route callback. Buffer
      // every allowed POST with redirects disabled so 307/308 cannot evade us.
      const document = request.resourceType() === "document";
      if (document || !["GET", "HEAD", "OPTIONS"].includes(request.method())) {
        try {
          const response = await route.fetch({
            maxRedirects: 0,
            timeout: 30000,
          });
          if (response.status() >= 300 && response.status() < 400) {
            guard.deny(
              document
                ? "Document redirect blocked before worker policy could be guaranteed"
                : "Browser write redirect blocked",
            );
            await route.abort("blockedbyclient");
          } else
            await route.fulfill({
              response,
              ...(document
                ? { headers: workerPolicyHeaders(response.headers()) }
                : {}),
            });
        } catch {
          guard.deny("Fenced browser response failed before settlement");
          await route.abort("failed").catch(() => {});
        }
      } else await route.continue();
    } else await route.abort("blockedbyclient");
  });
  const socketOrigin = backendOrigin.replace(/^http/, "ws");
  await context.routeWebSocket(/.*/, (ws) => {
    const address = new URL(ws.url());
    if (
      closing ||
      address.origin !== socketOrigin ||
      !address.pathname.startsWith("/api/")
    ) {
      guard.deny("Unexpected websocket endpoint blocked");
      void ws.close().catch(() => guard.deny("Unknown socket close failed"));
      return;
    }
    const server = ws.connectToServer();
    const pair = { ws, server };
    sockets.add(pair);
    ws.onMessage((raw) => {
      if (closing) return;
      const decision = guard.websocket(raw, variant, expectedCompletion);
      if (decision.forward)
        guard.forwardReadFrame(raw, (message) => server.send(message));
      // Held/blocked frames are discarded here, with no release capability.
    });
    server.onMessage((message) => ws.send(message));
    ws.onClose((code, reason) => {
      sockets.delete(pair);
      void server
        .close({ code, reason })
        .catch(() => guard.deny("Server socket close failed"));
    });
    server.onClose((code, reason) => {
      sockets.delete(pair);
      void ws
        .close({ code, reason })
        .catch(() => guard.deny("Client socket close failed"));
    });
  });
  return {
    async close() {
      closing = true;
      // Start context closure even if a socket close never settles. Normal
      // per-variant closure is bounded too, so the runner reaches its finally.
      const results = await Promise.allSettled([
        ...[...sockets].flatMap(({ ws, server }) =>
          [ws, server].map((socket) =>
            bounded(
              () =>
                socket.close({
                  code: 1000,
                  reason: "Owned fixture capture ended",
                }),
              closeTimeoutMs,
            ),
          ),
        ),
        bounded(() => context.close(), closeTimeoutMs),
      ]);
      if (results.some((result) => result.status === "rejected")) {
        guard.deny("Owned context or socket closure failed");
        throw Error("Owned context or socket closure failed");
      }
      sockets.clear();
    },
  };
}
