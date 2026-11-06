// Context-wide interception must finish before even the sign-in page is created.
export async function newFencedContext(browser, guard, options, fenceOptions) {
  const context = await browser.newContext({
    ...options,
    serviceWorkers: "block",
  });
  try {
    const fence = await installBrowserFence(context, guard, fenceOptions);
    return { context, close: () => fence.close() };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function installBrowserFence(
  context,
  guard,
  { backendOrigin, clerkOrigin, variant = "auth", expectedCompletion },
) {
  if (context.pages().length)
    throw Error("Refusing to install a fixture fence after a page exists");
  const sockets = new Set();
  let closing = false;
  await context.route("**/*", async (route) => {
    if (closing) {
      await route.abort("blockedbyclient");
      return;
    }
    const request = route.request();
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
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) {
        try {
          const response = await route.fetch({
            maxRedirects: 0,
            timeout: 30000,
          });
          if (response.status() >= 300 && response.status() < 400) {
            guard.deny("Browser write redirect blocked");
            await route.abort("blockedbyclient");
          } else await route.fulfill({ response });
        } catch {
          guard.deny("Allowed browser POST failed before settlement");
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
      try {
        const results = await Promise.allSettled(
          [...sockets].flatMap(({ ws, server }) =>
            [ws, server].map((socket) =>
              socket.close({
                code: 1000,
                reason: "Owned fixture capture ended",
              }),
            ),
          ),
        );
        if (results.some((result) => result.status === "rejected"))
          guard.deny("Owned socket closure failed");
      } finally {
        sockets.clear();
        await context.close();
      }
    },
  };
}
