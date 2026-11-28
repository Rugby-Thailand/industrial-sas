import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ConvexHttpClient } from "convex/browser";
import { downloadPinnedBackend } from "../ci/check-convex-codegen.mjs";
import { createOwnedBackendGuard } from "./loopback-transport.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
async function unusedPort() {
  const server = createServer();
  await new Promise((done, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

/**
 * True when Node may route global fetch/WebSocket through an environment
 * proxy. Guarded HTTP never does, but WebSocket callers (ConvexClient) would.
 */
/**
 * @param {Record<string, string | undefined>} [env]
 * @param {string[]} [execArgv]
 */
export function envProxyModeActive(
  env = process.env,
  execArgv = process.execArgv,
) {
  const flag = (value) => /(^|\s)--use-env-proxy(\s|=|$)/.test(value ?? "");
  return (
    !["", "0", undefined].includes(env.NODE_USE_ENV_PROXY) ||
    flag(env.NODE_OPTIONS) ||
    execArgv.some((arg) => flag(arg))
  );
}

/**
 * Test-only tables for a fixture: copy the module (exporting FIXTURE_TABLES)
 * and splice it into the PRIVATE copy's schema. The repository schema is
 * never modified, so these tables cannot reach a real deployment.
 */
function addFixtureTables(convexDir, { source, module }) {
  assert.match(module, /^[A-Za-z]+\.ts$/, "FIXTURE_TABLES_MODULE_INVALID");
  cpSync(source, join(convexDir, module));
  const schemaPath = join(convexDir, "schema.ts");
  const schema = readFileSync(schemaPath, "utf8");
  const anchor = "const schema = defineSchema({\n";
  assert.equal(schema.split(anchor).length, 2, "FIXTURE_TABLES_ANCHOR_MISSING");
  writeFileSync(
    schemaPath,
    `import { FIXTURE_TABLES } from "./${module.slice(0, -3)}";\n` +
      schema.replace(anchor, `${anchor}  ...FIXTURE_TABLES,\n`),
  );
}

export function redact(text, secrets) {
  let out = String(text ?? "");
  for (const secret of secrets)
    if (secret) out = out.split(secret).join("[redacted]");
  return out.slice(-2000);
}

async function stopChild(child) {
  const running = () => child.exitCode === null && child.signalCode === null;
  if (!running()) return true;
  child.kill("SIGTERM");
  for (let retry = 0; retry < 30 && running(); retry++) await pause(100);
  if (running()) child.kill("SIGKILL");
  for (let retry = 0; retry < 20 && running(); retry++) await pause(100);
  return !running();
}

/**
 * Run an acceptance test against its own disposable copy of the functions and
 * database. Ports are probed then bound by the backend; if another process
 * takes a port in between, startup or the ownership check fails closed and
 * no credential is sent (rerun to pick new ports).
 * @param {{ issuer: string, fixture?: { source: URL | string, module: string },
 *   fixtureTables?: { source: URL | string, module: string },
 *   allowLocalSeed?: boolean, deploymentEnv?: Record<string, string> }} options
 * @param {(context: any) => Promise<any>} run
 */
export async function withLocalConvex(
  { issuer, fixture, fixtureTables, allowLocalSeed, deploymentEnv = {} },
  run,
) {
  if (envProxyModeActive())
    throw new Error("LOCAL_CONVEX_REFUSES_ENV_PROXY_MODE");
  const owned = mkdtempSync(join(tmpdir(), "convex-acceptance-"));
  const project = join(owned, "project");
  const env = { PATH: process.env.PATH, HOME: owned, CI: "1" };
  let backend;
  let stopped = true;
  const abort = new AbortController();
  const interrupted = () => {
    abort.abort();
    backend?.kill("SIGTERM");
  };
  process.on("SIGINT", interrupted);
  process.on("SIGTERM", interrupted);
  try {
    mkdirSync(project);
    cpSync(join(root, "convex"), join(project, "convex"), { recursive: true });
    cpSync(join(root, "package.json"), join(project, "package.json"));
    symlinkSync(
      join(root, "node_modules"),
      join(project, "node_modules"),
      "dir",
    );
    if (fixture)
      cpSync(fixture.source, join(project, "convex", fixture.module));
    if (fixtureTables) addFixtureTables(join(project, "convex"), fixtureTables);
    // Public, checksum-verified artifact download; no credential involved.
    const binary = await downloadPinnedBackend(owned, env, fetch, abort.signal);
    const instanceName = `anonymous-agent-${randomBytes(8).toString("hex")}`;
    const instanceSecret = randomBytes(32).toString("hex");
    const keyResult = spawnSync(
      binary,
      [
        "keygen",
        "admin-key",
        "--instance-name",
        instanceName,
        "--instance-secret",
        instanceSecret,
      ],
      {
        env,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 10000,
      },
    );
    assert.equal(keyResult.status, 0, "LOCAL_KEYGEN_FAILED");
    const key = keyResult.stdout.trim();
    const cloudPort = await unusedPort();
    let sitePort = await unusedPort();
    while (sitePort === cloudPort) sitePort = await unusedPort();
    const state = join(owned, "state");
    mkdirSync(state);
    backend = spawn(
      binary,
      [
        "--interface",
        "127.0.0.1",
        "--port",
        String(cloudPort),
        "--site-proxy-port",
        String(sitePort),
        "--instance-name",
        instanceName,
        "--instance-secret",
        instanceSecret,
        "--disable-beacon",
        "--local-storage",
        join(state, "storage"),
        join(state, "database.sqlite3"),
      ],
      { env, stdio: "ignore" },
    );
    let spawnFailure = false;
    backend.on("error", () => {
      spawnFailure = true;
    });
    const guard = createOwnedBackendGuard({
      child: backend,
      port: cloudPort,
      instanceName,
    });
    const { url } = guard;
    let ready = false;
    for (let retry = 0; retry < 100; retry++) {
      assert(
        !abort.signal.aborted &&
          !spawnFailure &&
          backend.exitCode === null &&
          backend.signalCode === null,
        "OWNED_BACKEND_START_FAILED",
      );
      try {
        const response = await guard.plainFetch(`${url}/instance_name`, {
          signal: AbortSignal.timeout(500),
        });
        if (response.ok) {
          assert.equal(await response.text(), instanceName);
          ready = true;
          break;
        }
      } catch {
        /* Starting the owned backend can take a moment. */
      }
      await pause(100);
    }
    assert(ready, "OWNED_BACKEND_NOT_READY");
    // Prove PID, sole listener and identity before any credential leaves.
    await guard.verify();
    const envFile = join(owned, "deployment.env");
    writeFileSync(
      envFile,
      `CONVEX_SELF_HOSTED_URL=${url}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${key}\n`,
      { mode: 0o600 },
    );
    const secrets = [key, instanceSecret, ...Object.values(deploymentEnv)];
    async function cli(args) {
      await guard.verify();
      const result = spawnSync(
        process.execPath,
        [
          `--env-file=${envFile}`,
          join(root, "node_modules/convex/bin/main.js"),
          ...args,
        ],
        {
          cwd: project,
          env,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 300000,
        },
      );
      if (result.status !== 0)
        throw new Error(
          `LOCAL_CLI_${args[0]}_FAILED (exit ${result.status}): ${redact(result.stderr, secrets)}`,
        );
    }
    await cli(["env", "set", "CLERK_JWT_ISSUER_DOMAIN", issuer]);
    if (allowLocalSeed)
      await cli(["env", "set", "ALLOW_LOCAL_TEST_SEED", "true"]);
    for (const [name, value] of Object.entries(deploymentEnv))
      await cli(["env", "set", name, value]);
    await cli([
      "dev",
      "--once",
      "--typecheck",
      "disable",
      "--codegen",
      "disable",
    ]);
    /** HTTP client on the guarded transport; identity → admin acting as that user. */
    const client = (identity) => {
      const result = new ConvexHttpClient(url, {
        logger: false,
        fetch: guard.fetch,
      });
      result.setAdminAuth(key, identity);
      return result;
    };
    return await run({
      admin: client(),
      client,
      guard,
      key,
      url,
      pid: backend.pid,
      instanceName,
    });
  } finally {
    try {
      stopped = backend?.pid === undefined || (await stopChild(backend));
      if (stopped) rmSync(owned, { recursive: true, force: true });
    } finally {
      process.off("SIGINT", interrupted);
      process.off("SIGTERM", interrupted);
    }
    if (!stopped) throw new Error("OWNED_BACKEND_STOP_FAILED");
  }
}
