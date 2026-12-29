import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, totalmem } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

import { bypassQueue, owner, processAlive, tryAcquire } from "../heavy.mjs";

const GIB = 2 ** 30;
const WAITING = "waiting-";
const run = promisify(execFile);

/**
 * How many dev stacks fit on this machine: about 4 GB each, after 12 GB for
 * macOS, apps and agents. `DEV_SLOTS` overrides it; 0 turns the limit off.
 */
export function devSlotCount(env = process.env, memory = totalmem()) {
  const setting = env.DEV_SLOTS;
  if (setting === undefined)
    return Math.max(2, Math.floor((memory / GIB - 12) / 4));
  if (!/^\d+$/u.test(setting))
    throw new Error("DEV_SLOTS must be a nonnegative integer");
  return Number(setting);
}

const waitingFile = (directory, pid) => join(directory, `${WAITING}${pid}`);

/**
 * Claims one waiting stack, so each one makes a single idle stack stop.
 * @param {string} directory
 */
export function claimWaiter(directory) {
  for (const name of readdirSync(directory)) {
    if (!name.startsWith(WAITING)) continue;
    try {
      rmSync(join(directory, name));
    } catch (error) {
      if (error.code === "ENOENT") continue; // Another idle stack was faster.
      throw error;
    }
    if (processAlive(Number(name.slice(WAITING.length)))) return true;
  }
  return false;
}

/** Whether a browser or another client is connected to the app. */
export async function appInUse(port) {
  try {
    const { stdout } = await run("lsof", [
      "-nP",
      "-t",
      `-iTCP:${port}`,
      "-sTCP:ESTABLISHED",
    ]);
    return stdout.trim() !== "";
  } catch (error) {
    // lsof exits with 1 when nothing matches. Without lsof, never stop a stack.
    return error.code !== 1;
  }
}

/**
 * Waits for one of the machine's dev slots. While it waits, a stack nobody has
 * used for `idleMs` stops and passes its slot on.
 *
 * @param {{
 *   directory?: string, slots?: number, idleMs?: number, checkMs?: number,
 *   inUse?: (port: number) => Promise<boolean>,
 *   log?: (message: string) => void, env?: NodeJS.ProcessEnv,
 * }} [options]
 */
export async function takeDevSlot({
  env = process.env,
  directory = env.DEV_SLOT_DIR || join(homedir(), ".cache/agent-dev"),
  slots = devSlotCount(env),
  idleMs = 10 * 60_000,
  checkMs = 30_000,
  inUse = appInUse,
  log = console.log,
} = {}) {
  if (slots === 0 || bypassQueue(env))
    return { release() {}, async untilYielded() {} };
  mkdirSync(directory, { recursive: true });
  const waiting = waitingFile(directory, process.pid);
  const options = { directory, slots, command: "dev" };
  let release = tryAcquire(options);
  let shown;
  let asked = -Infinity;
  try {
    while (!release) {
      // Ask again after a while: another waiter may have taken the freed slot.
      if (Date.now() - asked >= 60_000) {
        writeFileSync(waiting, "");
        asked = Date.now();
      }
      const holders = Array.from({ length: slots }, (_, index) => {
        const job = owner(join(directory, `slot-${index}`));
        return job ? `${job.cwd} (PID ${job.pid})` : "starting";
      }).join(", ");
      if (holders !== shown)
        log(
          `[dev] Waiting for one of ${slots} dev slots. An unused one frees itself after ${idleMs / 60_000} minutes. In use: ${holders}`,
        );
      shown = holders;
      await setTimeout(Math.min(checkMs, 2_000));
      release = tryAcquire(options);
    }
  } finally {
    rmSync(waiting, { force: true });
  }

  return {
    release,
    /**
     * Resolves true once this stack should stop for a waiting one.
     * @param {number} port
     * @param {AbortSignal} signal
     */
    async untilYielded(port, signal) {
      let lastUsed = Date.now();
      while (!signal.aborted) {
        try {
          await setTimeout(checkMs, undefined, { signal, ref: false });
        } catch {
          return false;
        }
        if (await inUse(port)) lastUsed = Date.now();
        else if (Date.now() - lastUsed >= idleMs && claimWaiter(directory))
          return true;
      }
      return false;
    },
  };
}
