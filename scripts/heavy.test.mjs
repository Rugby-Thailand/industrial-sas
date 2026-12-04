import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { tryAcquire } from "./heavy.mjs";

const script = fileURLToPath(new URL("./heavy.mjs", import.meta.url));

describe("shared heavy queue", () => {
  let directory;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "agent-heavy-"));
  });
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("holds distinct slots, reports their owners, and releases only its own slot", () => {
    const first = tryAcquire({ directory, slots: 2, command: "build" });
    const second = tryAcquire({ directory, slots: 2, command: "test" });
    expect(tryAcquire({ directory, slots: 2, command: "wait" })).toBeNull();
    const owner = JSON.parse(
      readFileSync(join(directory, "slot-0/owner.json"), "utf8"),
    );
    expect(owner).toMatchObject({
      project: expect.any(String),
      pid: process.pid,
      command: "build",
      startTime: expect.any(String),
    });

    first();
    const third = tryAcquire({ directory, slots: 2, command: "replacement" });
    first();
    expect(tryAcquire({ directory, slots: 2, command: "wait" })).toBeNull();
    third();
    second();
    expect(readdirSync(directory)).toEqual([]);
  });

  it("reclaims a slot whose owning PID no longer exists", () => {
    const slot = join(directory, "slot-0");
    mkdirSync(slot);
    writeFileSync(
      join(slot, "owner.json"),
      JSON.stringify({ pid: 2_147_483_647 }),
    );
    const release = tryAcquire({ directory, slots: 1, command: "new" });
    expect(release).toBeTypeOf("function");
    expect(
      JSON.parse(readFileSync(join(slot, "owner.json"), "utf8")),
    ).toMatchObject({
      pid: process.pid,
      command: "new",
    });
    release();
    expect(readdirSync(directory)).toEqual([]);
  });

  it("names the busy job and releases nothing when a waiter is interrupted", async () => {
    const holder = tryAcquire({
      directory,
      slots: 1,
      command: "running build",
    });
    const waiter = spawn(
      process.execPath,
      [script, process.execPath, "-e", ""],
      {
        env: { HEAVY_DIR: directory, HEAVY_SLOTS: "1" },
        stdio: ["ignore", "ignore", "pipe"],
        timeout: 3_000,
      },
    );
    try {
      let output = "";
      waiter.stderr.setEncoding("utf8").on("data", (chunk) => {
        output += chunk;
        if (output.includes("waiting for a slot") && output.endsWith("\n")) {
          waiter.kill("SIGTERM");
        }
      });
      await expect(once(waiter, "close")).resolves.toEqual([143, null]);
      expect(output).toContain(`running build (PID ${process.pid}, started `);
      expect(readdirSync(directory)).toEqual(["slot-0"]);
    } finally {
      holder();
    }
  });

  it("runs a nested command in the parent's slot and cleans up on nonzero exit", () => {
    const nested = `
      const { spawnSync } = require("node:child_process");
      const { readdirSync } = require("node:fs");
      const [wrapper, directory] = process.argv.slice(1);
      if (readdirSync(directory).length !== 1) process.exit(90);
      const child = spawnSync(process.execPath, [wrapper, process.execPath, "-e", "process.exit(7)"]);
      process.exit(child.status ?? 91);
    `;
    const result = spawnSync(
      process.execPath,
      [script, process.execPath, "-e", nested, script, directory],
      {
        env: { HEAVY_DIR: directory, HEAVY_SLOTS: "1" },
        encoding: "utf8",
        timeout: 3_000,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(7);
    expect(readdirSync(directory)).toEqual([]);
  });

  it("bypasses the queue in CI without creating its root", () => {
    const queue = join(directory, "absent");
    const output = execFileSync(
      process.execPath,
      [script, process.execPath, "-e", "console.log('ran')"],
      {
        env: { CI: "true", HEAVY_DIR: queue, HEAVY_SLOTS: "1" },
        encoding: "utf8",
        timeout: 3_000,
      },
    );
    expect(output.trim()).toBe("ran");
    expect(existsSync(queue)).toBe(false);
  });
});
