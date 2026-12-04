import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, test } from "vitest";

import { requireHrPortFree } from "./lib/hr-e2e-ports.mjs";
import { findLoopbackPort, isLoopbackPortFree } from "./lib/loopback-ports.mjs";
import { worktreeSeedSelector } from "./lib/worktree-convex.mjs";
import {
  assignedPorts,
  git,
  linkWorktreeEnv,
  mainCheckout,
  readWorktree,
  worktreeEnvironment,
  WORKTREE_FILE,
} from "./lib/worktree.mjs";

const serveLoop = resolve("scripts/ui-loop/serve-loop.mjs");
const scratch = [];
const temporary = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "worktree-setup-test-")));
  scratch.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const config = {
  instanceName: "anonymous-agent-1234567890abcdef",
  instanceSecret: "a".repeat(64),
  ports: { app: 18100, cloud: 18101, site: 18102, capture: 18103 },
};

test("links shared env files, names missing .env.local, and preserves existing files", () => {
  const main = temporary();
  const worktree = temporary();
  expect(() => linkWorktreeEnv(worktree, main)).toThrow("Missing .env.local");
  writeFileSync(
    join(main, ".env.local"),
    "CONVEX_DEPLOYMENT=anonymous:shared\n",
  );
  writeFileSync(join(main, ".env.example"), "example");
  writeFileSync(join(main, ".env.other"), "shared");
  writeFileSync(join(worktree, ".env.other"), "existing");
  linkWorktreeEnv(worktree, main);
  linkWorktreeEnv(worktree, main);
  expect(readlinkSync(join(worktree, ".env.local"))).toBe(
    join(main, ".env.local"),
  );
  expect(readFileSync(join(worktree, ".env.other"), "utf8")).toBe("existing");
  expect(() => readFileSync(join(worktree, ".env.example"))).toThrow(/ENOENT/u);
  rmSync(join(worktree, ".env.local"));
  writeFileSync(join(worktree, ".env.local"), "replacement");
  expect(() => linkWorktreeEnv(worktree, main)).toThrow(/must be a symlink/u);
});

test("rejects an unconfigured linked worktree and reserves ports even while its peer is stopped", () => {
  const main = temporary();
  const peer = join(main, "peer");
  git(main, ["init", "--quiet"]);
  git(main, [
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.test",
    "-c",
    "core.hooksPath=/dev/null",
    "commit",
    "--allow-empty",
    "--quiet",
    "-m",
    "fixture",
  ]);
  git(main, ["worktree", "add", "--quiet", "--detach", peer]);
  expect(mainCheckout(peer)).toBe(git(main, ["rev-parse", "--show-toplevel"]));
  expect(readWorktree(main)).toBeNull();
  expect(() => readWorktree(peer)).toThrow("pnpm worktree:setup");
  writeFileSync(join(peer, WORKTREE_FILE), JSON.stringify(config));
  expect(readWorktree(peer)).toEqual(config);
  expect(assignedPorts(main)).toEqual(
    new Set([3100, 3320, 3321, 3171, ...Object.values(config.ports)]),
  );
  expect(worktreeEnvironment(config)).toMatchObject({
    CONVEX_DEPLOYMENT: `anonymous:${config.instanceName}`,
    NEXT_PUBLIC_APP_URL: "http://localhost:18100",
    NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:18101",
    NEXT_PUBLIC_CONVEX_SITE_URL: "http://127.0.0.1:18102",
  });
  writeFileSync(
    join(peer, WORKTREE_FILE),
    JSON.stringify({
      ...config,
      ports: { ...config.ports, cloud: 3320 },
    }),
  );
  expect(() => readWorktree(peer)).toThrow(/Invalid .worktree.json/u);
});

test("uses only a selector matching this worktree's deployment and URL", () => {
  const root = temporary();
  const directory = join(root, ".convex", "worktree");
  mkdirSync(directory, { recursive: true });
  const path = join(directory, "deployment.env");
  const selector = (port) =>
    `CONVEX_SELF_HOSTED_URL=http://127.0.0.1:${port}\nCONVEX_SELF_HOSTED_ADMIN_KEY=${config.instanceName}|example\n`;
  writeFileSync(path, selector(3320));
  expect(() => worktreeSeedSelector(root, config)).toThrow(/does not match/u);
  writeFileSync(path, selector(config.ports.cloud));
  expect(worktreeSeedSelector(root, config)).toBe(path);
});

test("the shared port probe rejects a wildcard listener and skips assigned ports", async () => {
  const server = createServer();
  server.listen(0, "0.0.0.0");
  await once(server, "listening");
  try {
    const { port } = server.address();
    expect(await isLoopbackPortFree(port)).toBe(false);
    await expect(requireHrPortFree(port)).rejects.toThrow(
      `HR_E2E_PORT_IN_USE: ${port}`,
    );
    const first = await findLoopbackPort(new Set([port]));
    const second = await findLoopbackPort(new Set([port, first]));
    expect(second).not.toBe(first);
  } finally {
    await new Promise((done) => server.close(done));
  }
});

test("capture stop ignores a stale PID record for an unrelated live process", async () => {
  const root = temporary();
  const output = join(root, "output", "ui-loop");
  mkdirSync(output, { recursive: true });
  const pidFile = join(output, "serve-loop.pid");
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  const closed = once(other, "close");
  await once(other, "spawn");
  try {
    writeFileSync(
      pidFile,
      JSON.stringify({
        pid: other.pid,
        token: "12345678-1234-1234-1234-123456789abc",
      }),
    );
    execFileSync(process.execPath, [serveLoop, "--stop"], { cwd: root });
    expect(() => process.kill(other.pid, 0)).not.toThrow();
    expect(() => readFileSync(pidFile)).toThrow(/ENOENT/u);
  } finally {
    other.kill();
    await closed;
  }
});

test("capture stop signals the supervisor recorded by this checkout", async () => {
  const root = temporary();
  const scripts = join(root, "scripts", "ui-loop");
  const script = join(scripts, "serve-loop.mjs");
  const output = join(root, "output", "ui-loop");
  mkdirSync(scripts, { recursive: true });
  mkdirSync(output, { recursive: true });
  writeFileSync(script, "console.log('ready'); setInterval(() => {}, 1000);");
  const token = "abcdef12-1234-1234-1234-123456789abc";
  const owner = spawn(process.execPath, [script, "--serve", token]);
  const closed = once(owner, "close", { signal: AbortSignal.timeout(3_000) });
  try {
    await once(owner.stdout, "data");
    writeFileSync(
      join(output, "serve-loop.pid"),
      JSON.stringify({ pid: owner.pid, token }),
    );
    execFileSync(process.execPath, [serveLoop, "--stop"], { cwd: root });
    expect(await closed).toEqual([null, "SIGTERM"]);
  } finally {
    owner.kill();
    await closed;
  }
});
