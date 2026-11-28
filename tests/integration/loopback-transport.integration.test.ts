import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createLoopbackFetch,
  createOwnedBackendGuard,
} from "../../scripts/lib/loopback-transport.mjs";
import {
  envProxyModeActive,
  redact,
  withLocalConvex,
} from "../../scripts/lib/with-local-convex.mjs";

const TRANSPORT = pathToFileURL(
  join(process.cwd(), "scripts/lib/loopback-transport.mjs"),
).href;
const INSTANCE = "anonymous-agent-0123456789abcdef";

// Synthetic servers only: a fake loopback backend and a proxy trap that
// records the request line of every connection it receives.
let backend: Server;
let backendPort: number;
const backendPaths: string[] = [];
const trapLines: string[] = [];
let trap: ReturnType<typeof createTcpServer>;
let trapPort: number;

beforeAll(async () => {
  backend = createHttpServer((req, res) => {
    backendPaths.push(req.url ?? "");
    res.end(req.url === "/instance_name" ? INSTANCE : "direct-ok");
  });
  await new Promise<void>((done) => backend.listen(0, "127.0.0.1", done));
  backendPort = (backend.address() as AddressInfo).port;
  trap = createTcpServer((socket) => {
    socket.once("data", (chunk) => {
      trapLines.push(chunk.toString("latin1").split("\r\n")[0] ?? "");
      socket.end("HTTP/1.1 502 Trap\r\ncontent-length: 0\r\n\r\n");
    });
    socket.on("error", () => {});
  });
  await new Promise<void>((done) => trap.listen(0, "127.0.0.1", done));
  trapPort = (trap.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise((done) => backend.close(done));
  await new Promise((done) => trap.close(done));
});

describe("loopback transport under an environment proxy", () => {
  const proxied = async (code: string) => {
    const proxy = `http://127.0.0.1:${trapPort}`;
    const result = await promisify(execFile)(
      process.execPath,
      ["--input-type=module", "-e", code],
      {
        encoding: "utf8",
        timeout: 20_000,
        env: {
          NODE_ENV: "test",
          PATH: process.env.PATH ?? "",
          NODE_USE_ENV_PROXY: "1",
          HTTP_PROXY: proxy,
          HTTPS_PROXY: proxy,
          ALL_PROXY: proxy,
          http_proxy: proxy,
          NO_PROXY: "",
        },
      },
    );
    expect(result.stderr).toBe("");
    return JSON.parse(result.stdout);
  };

  it("sends nothing to the proxy while global fetch is captured by it", async () => {
    // Control: Node's own fetch tunnels even 127.0.0.1 through the trap.
    await proxied(`
      let status = "error";
      try { status = (await fetch("http://127.0.0.1:${backendPort}/control")).status; } catch {}
      console.log(JSON.stringify({ status }));
    `);
    expect(trapLines).toEqual([`CONNECT 127.0.0.1:${backendPort} HTTP/1.1`]);
    expect(backendPaths).toEqual([]);

    const out = await proxied(`
      const { createLoopbackFetch } = await import(${JSON.stringify(TRANSPORT)});
      const port = ${backendPort};
      const out = {};
      const direct = createLoopbackFetch({ port, beforeCredentials: () => { throw new Error("DENIED"); } });
      out.direct = await (await direct("http://127.0.0.1:" + port + "/direct")).text();
      out.refused = [];
      for (const target of ["http://localhost:" + port + "/x", "http://127.0.0.2:" + port + "/x", "http://127.0.0.1:" + (port + 1) + "/x", "https://127.0.0.1:" + port + "/x"]) {
        try { await direct(target); out.refused.push("sent"); } catch (e) { out.refused.push(e.message); }
      }
      try { await direct("http://127.0.0.1:" + port + "/secret", { headers: { Authorization: "Convex k" } }); out.secret = "sent"; }
      catch (e) { out.secret = e.message; }
      console.log(JSON.stringify(out));
    `);
    // Zero new trap traffic; only the plain request reached the backend.
    expect(trapLines).toHaveLength(1);
    expect(out.direct).toBe("direct-ok");
    expect(out.refused).toEqual(Array(4).fill("LOOPBACK_DESTINATION_REFUSED"));
    expect(out.secret).toBe("DENIED");
    expect(backendPaths).toEqual(["/direct"]);
  });
});

describe("owned backend guard", () => {
  const child = (pid: number, exited = false) => ({
    pid,
    exitCode: exited ? 0 : null,
    signalCode: null,
  });

  it("verifies PID, sole listener and identity before credentials", async () => {
    const guard = createOwnedBackendGuard({
      child: child(process.pid),
      port: backendPort,
      instanceName: INSTANCE,
    });
    const before = backendPaths.length;
    const response = await guard.fetch(
      `http://127.0.0.1:${backendPort}/authorized`,
      { headers: { Authorization: "Convex synthetic" } },
    );
    expect(await response.text()).toBe("direct-ok");
    expect(backendPaths.slice(before)).toEqual([
      "/instance_name",
      "/authorized",
    ]);
  });

  it.each([
    [
      "another PID owns the port",
      child(process.pid + 1),
      INSTANCE,
      "OWNED_BACKEND_PORT_NOT_OWNED",
    ],
    [
      "the child exited",
      child(process.pid, true),
      INSTANCE,
      "OWNED_BACKEND_EXITED",
    ],
    [
      "the instance name differs",
      child(process.pid),
      "anonymous-agent-ffffffffffffffff",
      "OWNED_BACKEND_IDENTITY_MISMATCH",
    ],
  ])(
    "sends no credential when %s",
    async (_case, owner, instanceName, code) => {
      const guard = createOwnedBackendGuard({
        child: owner,
        port: backendPort,
        instanceName,
      });
      const before = backendPaths.length;
      await expect(
        guard.fetch(`http://127.0.0.1:${backendPort}/authorized`, {
          headers: { Authorization: "Convex synthetic" },
        }),
      ).rejects.toThrow(code);
      expect(backendPaths.slice(before)).not.toContain("/authorized");
    },
  );

  it("fails closed when the listener check is unavailable", async () => {
    const guard = createOwnedBackendGuard({
      child: child(process.pid),
      port: backendPort,
      instanceName: INSTANCE,
      pidsFor: () => null,
    });
    await expect(guard.verify()).rejects.toThrow(
      "OWNED_BACKEND_LISTENER_CHECK_UNAVAILABLE",
    );
  });

  it("never follows redirects or other hosts", async () => {
    const direct = createLoopbackFetch({
      port: backendPort,
      beforeCredentials: () => {},
    });
    await expect(
      direct(`http://user:pw@127.0.0.1:${backendPort}/x`),
    ).rejects.toThrow("LOOPBACK_DESTINATION_REFUSED");
  });
});

describe("withLocalConvex environment", () => {
  it("detects every env-proxy switch", () => {
    expect(envProxyModeActive({}, [])).toBe(false);
    expect(envProxyModeActive({ NODE_USE_ENV_PROXY: "0" }, [])).toBe(false);
    expect(envProxyModeActive({ NODE_USE_ENV_PROXY: "1" }, [])).toBe(true);
    expect(envProxyModeActive({ NODE_OPTIONS: "--use-env-proxy" }, [])).toBe(
      true,
    );
    expect(envProxyModeActive({}, ["--use-env-proxy"])).toBe(true);
  });

  it("refuses env-proxy mode before creating any state", async () => {
    const previous = process.env.NODE_USE_ENV_PROXY;
    process.env.NODE_USE_ENV_PROXY = "1";
    let ran = false;
    try {
      await expect(
        withLocalConvex({ issuer: "https://x.invalid" }, async () => {
          ran = true;
        }),
      ).rejects.toThrow("LOCAL_CONVEX_REFUSES_ENV_PROXY_MODE");
    } finally {
      if (previous === undefined) delete process.env.NODE_USE_ENV_PROXY;
      else process.env.NODE_USE_ENV_PROXY = previous;
    }
    expect(ran).toBe(false);
  });

  it("redacts secrets from CLI output", () => {
    expect(redact("key=abc secret=def ok", ["abc", "def"])).toBe(
      "key=[redacted] secret=[redacted] ok",
    );
  });
});
