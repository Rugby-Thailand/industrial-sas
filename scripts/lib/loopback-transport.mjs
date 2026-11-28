/**
 * Proxy-immune HTTP transport for an owned loopback Convex backend.
 *
 * Node 24's global fetch (and WebSocket) can honour NODE_USE_ENV_PROXY /
 * HTTP_PROXY even for 127.0.0.1. This transport uses node:http directly with
 * no agent, a literal IPv4 host and one owned port, so no proxy, DNS or pooled
 * socket is ever involved. Any request carrying credentials first passes the
 * caller's ownership check.
 */
import { spawnSync } from "node:child_process";
import { request } from "node:http";

const HOST = "127.0.0.1";

/** PIDs listening on the TCP port (any address) according to lsof, or null if unavailable. */
export function listeningPids(port) {
  const result = spawnSync(
    "lsof",
    ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fp"],
    { encoding: "utf8", timeout: 5000 },
  );
  if (result.error || (result.status !== 0 && result.status !== 1)) return null;
  return new Set(
    result.stdout
      .split("\n")
      .filter((line) => line.startsWith("p"))
      .map((line) => Number(line.slice(1))),
  );
}

function headerObject(headers) {
  const out = {};
  new Headers(headers ?? {}).forEach((value, name) => {
    out[name] = value;
  });
  return out;
}

async function bodyBytes(body) {
  if (body == null) return undefined;
  if (typeof body === "string") return Buffer.from(body);
  if (body instanceof Blob) return Buffer.from(await body.arrayBuffer());
  if (ArrayBuffer.isView(body))
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  throw new Error("LOOPBACK_BODY_UNSUPPORTED");
}

/**
 * A fetch-compatible function that only reaches http://127.0.0.1:<port>.
 * `beforeCredentials` runs before any request with an Authorization header.
 */
export function createLoopbackFetch({ port, beforeCredentials }) {
  return async function loopbackFetch(input, init = {}) {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (
      url.protocol !== "http:" ||
      url.hostname !== HOST ||
      Number(url.port) !== port ||
      url.username ||
      url.password
    )
      throw new Error("LOOPBACK_DESTINATION_REFUSED");
    const headers = headerObject(init.headers);
    if (headers.authorization !== undefined) await beforeCredentials();
    const body = await bodyBytes(init.body);
    if (body) headers["content-length"] = String(body.length);
    return await new Promise((resolve, reject) => {
      const req = request(
        {
          host: HOST,
          family: 4,
          port,
          path: `${url.pathname}${url.search}`,
          method: init.method ?? "GET",
          headers,
          agent: false,
          signal: init.signal ?? undefined,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("error", reject);
          res.on("end", () => {
            const responseHeaders = new Headers();
            for (const [name, value] of Object.entries(res.headers))
              for (const item of [value].flat())
                if (item !== undefined) responseHeaders.append(name, item);
            const status = res.statusCode ?? 502;
            const empty = [101, 204, 205, 304].includes(status);
            resolve(
              new Response(empty ? null : Buffer.concat(chunks), {
                status,
                statusText: res.statusMessage,
                headers: responseHeaders,
              }),
            );
          });
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  };
}

/**
 * Ownership guard for one spawned backend. `verify()` proves the child is
 * alive, is the only listener on its loopback port and answers with its own
 * random instance name. Credentialed requests re-verify after `maxAgeMs`.
 */
export function createOwnedBackendGuard({
  child,
  port,
  instanceName,
  maxAgeMs = 1000,
  pidsFor = listeningPids,
}) {
  let verifiedAt = -Infinity;
  const alive = () => child.exitCode === null && child.signalCode === null;
  const plainFetch = createLoopbackFetch({
    port,
    beforeCredentials: () => {
      throw new Error("LOOPBACK_UNVERIFIED_CREDENTIALS");
    },
  });
  async function verify() {
    verifiedAt = -Infinity;
    if (!alive()) throw new Error("OWNED_BACKEND_EXITED");
    const pids = pidsFor(port);
    if (pids === null)
      throw new Error("OWNED_BACKEND_LISTENER_CHECK_UNAVAILABLE");
    if (pids.size !== 1 || !pids.has(child.pid))
      throw new Error("OWNED_BACKEND_PORT_NOT_OWNED");
    const response = await plainFetch(`http://${HOST}:${port}/instance_name`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok || (await response.text()) !== instanceName)
      throw new Error("OWNED_BACKEND_IDENTITY_MISMATCH");
    if (!alive()) throw new Error("OWNED_BACKEND_EXITED");
    verifiedAt = performance.now();
  }
  const fetch = createLoopbackFetch({
    port,
    beforeCredentials: async () => {
      if (!alive()) throw new Error("OWNED_BACKEND_EXITED");
      if (performance.now() - verifiedAt > maxAgeMs) await verify();
    },
  });
  return { verify, fetch, plainFetch, url: `http://${HOST}:${port}` };
}
