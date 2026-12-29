import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { claimWaiter, devSlotCount, takeDevSlot } from "./dev-slot.mjs";

const GIB = 2 ** 30;

describe("dev slots", () => {
  let directory;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "agent-dev-"));
  });
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const take = (options) =>
    takeDevSlot({
      directory,
      env: {},
      slots: 1,
      checkMs: 5,
      log: () => {},
      ...options,
    });

  it("sizes the limit from the machine's memory", () => {
    expect(devSlotCount({}, 16 * GIB)).toBe(2);
    expect(devSlotCount({}, 32 * GIB)).toBe(5);
    expect(devSlotCount({}, 64 * GIB)).toBe(13);
    expect(devSlotCount({ DEV_SLOTS: "1" }, 64 * GIB)).toBe(1);
    expect(() => devSlotCount({ DEV_SLOTS: "many" })).toThrow("DEV_SLOTS");
  });

  it("takes no slot in CI or when the limit is off", async () => {
    await take({ env: { CI: "true" } });
    await take({ slots: 0 });
    expect(readdirSync(directory)).toEqual([]);
  });

  it("passes the slot of an unused stack to a waiting one", async () => {
    const { signal } = new AbortController();
    const idle = await take({ idleMs: 0, inUse: async () => false });
    const messages = [];
    const waiter = take({ log: (message) => messages.push(message) });
    await expect(idle.untilYielded(18000, signal)).resolves.toBe(true);
    idle.release();
    const next = await waiter;
    expect(messages).toEqual([expect.stringContaining(process.cwd())]);
    expect(readdirSync(directory)).toEqual(["slot-0"]);
    next.release();
    expect(readdirSync(directory)).toEqual([]);
  });

  it("keeps a stack that is in use, or that nobody is waiting for", async () => {
    const used = await take({ idleMs: 0, inUse: async () => true });
    writeFileSync(join(directory, `waiting-${process.pid}`), "");
    await expect(
      used.untilYielded(18000, AbortSignal.timeout(60)),
    ).resolves.toBe(false);
    used.release();

    const alone = await take({ idleMs: 0, inUse: async () => false });
    await expect(
      alone.untilYielded(18000, AbortSignal.timeout(60)),
    ).resolves.toBe(false);
    alone.release();
  });

  it("claims each waiter once and ignores one that has exited", () => {
    const { pid } = spawnSync(process.execPath, ["-e", ""]);
    writeFileSync(join(directory, `waiting-${pid}`), "");
    expect(claimWaiter(directory)).toBe(false);
    expect(existsSync(join(directory, `waiting-${pid}`))).toBe(false);

    writeFileSync(join(directory, `waiting-${process.pid}`), "");
    expect(claimWaiter(directory)).toBe(true);
    expect(claimWaiter(directory)).toBe(false);
  });
});
