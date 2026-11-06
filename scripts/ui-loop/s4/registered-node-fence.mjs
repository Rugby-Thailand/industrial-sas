// The only Node backend transport: queries plus one exact admitted creation.
// Buffer the response before settlement; timeout never proves non-delivery.
export function fencedNodeTransport({
  backendOrigin,
  guard,
  validateAdmission,
  fetchImpl = fetch,
  timeoutMs = 30000,
}) {
  const active = new Set();
  let closed = false;
  return {
    async fetch(input, init = {}) {
      const url = new URL(String(input));
      if (
        closed ||
        url.origin !== backendOrigin ||
        url.search ||
        url.hash ||
        init.method !== "POST" ||
        !["/api/query", "/api/mutation"].includes(url.pathname)
      ) {
        guard.deny("Node transport outside query/creation allowlist blocked");
        throw Error("Node backend transport rejected");
      }
      let body;
      try {
        body = JSON.parse(init.body);
      } catch {
        throw Error("Invalid Node request body");
      }
      if (
        Object.keys(body).sort().join() !== "args,format,path" ||
        body.format !== "convex_encoded_json" ||
        !Array.isArray(body.args) ||
        body.args.length !== 1
      )
        throw Error("Unexpected Node backend request shape");
      const mutation = url.pathname === "/api/mutation";
      if (mutation) {
        await validateAdmission();
        if (closed) throw Error("Transport closed during admission");
        guard.claimCreation(body.path, body.args[0]);
      }
      const controller = new AbortController();
      const entry = { controller };
      active.add(entry);
      let timer;
      const actual = Promise.resolve().then(async () => {
        const response = await fetchImpl(input, {
          ...init,
          signal: controller.signal,
          redirect: "error",
        });
        const bytes = await response.arrayBuffer();
        return new Response(bytes, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        });
      });
      entry.settled = actual.then(
        () => active.delete(entry),
        () => active.delete(entry),
      );
      try {
        return await Promise.race([
          actual,
          new Promise((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(
                Error(
                  "Backend transport deadline exceeded; delivery uncertain",
                ),
              );
            }, timeoutMs);
          }),
        ]);
      } catch (error) {
        if (mutation) guard.creationFailed();
        throw error;
      } finally {
        clearTimeout(timer);
      }
    },
    async drain(timeout = 5000) {
      closed = true;
      for (const entry of active) entry.controller.abort();
      let timer;
      try {
        await Promise.race([
          Promise.allSettled([...active].map((entry) => entry.settled)),
          new Promise((resolve) => {
            timer = setTimeout(resolve, timeout);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
      return { inFlightHttp: active.size, closed };
    },
  };
}
