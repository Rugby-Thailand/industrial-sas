// Exact owned ChildProcess only. Native caffeinate is never invoked by offline tests.
import { execFileSync, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
export function readOwnedProcess(pid) {
  return JSON.parse(
    execFileSync(
      "/usr/bin/python3",
      [
        fileURLToPath(new URL("./owned-process-identity.py", import.meta.url)),
        String(pid),
      ],
      { encoding: "utf8", timeout: 10000 },
    ),
  );
}
export function verifyOwnedChild(child, expected, read = readOwnedProcess) {
  if (
    !child ||
    child.pid !== expected.pid ||
    child.exitCode !== null ||
    child.signalCode !== null
  )
    throw Error("OwnedChildGone");
  const actual = read(child.pid);
  if (
    !actual ||
    actual.error ||
    ["pid", "parentPid", "startedAt", "cwd", "executable"].some(
      (k) => actual[k] !== expected[k],
    )
  )
    throw Error("OwnedChildIdentityMismatch");
  return actual;
}
export function captureOwnedChild(
  child,
  { parentPid = process.pid, cwd = realpathSync(process.cwd()), executable },
  read = readOwnedProcess,
) {
  const actual = read(child.pid);
  if (
    !actual ||
    actual.error ||
    actual.pid !== child.pid ||
    actual.parentPid !== parentPid ||
    actual.cwd !== cwd ||
    actual.executable !== executable ||
    !actual.startedAt
  )
    throw Error("OwnedChildIdentityMismatch");
  return verifyOwnedChild(child, actual, read);
}
export function waitOwnedExit(child, ms = 5000) {
  if (child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      child.off("exit", done);
      resolve(true);
    };
    const timer = setTimeout(() => {
      child.off("exit", done);
      resolve(false);
    }, ms);
    child.once("exit", done);
  });
}
export async function startOwnedSleepGuard(
  child,
  expected,
  {
    read = readOwnedProcess,
    launch = spawn,
    parentPid = process.pid,
    waitExit = waitOwnedExit,
  } = {},
) {
  verifyOwnedChild(child, expected, read);
  const args = ["-i", "-s", "-w", String(expected.pid)];
  const receipt = {
    command: "/usr/bin/caffeinate",
    args,
    target: expected,
    started: false,
    childReverified: false,
    guardIdentity: null,
    earlyExit: false,
    cleanup: "not-started",
    safe: false,
  };
  let guard, identity;
  try {
    guard = launch("/usr/bin/caffeinate", args, {
      cwd: expected.cwd,
      stdio: "ignore",
    });
    await new Promise((resolve, reject) => {
      guard.once("spawn", resolve);
      guard.once("error", reject);
    });
    receipt.started = true;
    identity = captureOwnedChild(
      guard,
      { parentPid, cwd: expected.cwd, executable: "/usr/bin/caffeinate" },
      read,
    );
    receipt.guardIdentity = identity;
    verifyOwnedChild(child, expected, read);
    receipt.childReverified = true;
  } catch (error) {
    // Never signal an unverified/reused PID. Preserve failure even if -w later exits.
    if (guard && identity) {
      try {
        verifyOwnedChild(guard, identity, read);
        guard.kill("SIGTERM");
        receipt.cleanup = (await waitExit(guard))
          ? "owned-guard-stopped"
          : "guard-close-unconfirmed";
      } catch {
        receipt.cleanup = "guard-identity-unconfirmed";
      }
    } else
      receipt.cleanup = guard ? "guard-identity-unconfirmed" : "not-created";
    throw Object.assign(Error("SleepGuardStartFailed"), {
      receipt,
      causeCode:
        error?.message === "OwnedChildGone"
          ? "OwnedChildGone"
          : "IdentityOrLaunchFailure",
    });
  }
  guard.once("exit", () => {
    if (child.exitCode === null && child.signalCode === null)
      receipt.earlyExit = true;
  });
  return {
    receipt,
    assertLive() {
      verifyOwnedChild(child, expected, read);
      verifyOwnedChild(guard, identity, read);
    },
    async close() {
      // Runner must already have exited. Do not extend/terminate its operation.
      if (child.exitCode === null && child.signalCode === null) {
        receipt.cleanup = "runner-still-active";
        return receipt;
      }
      if (await waitExit(guard)) receipt.cleanup = "guard-exited";
      else {
        try {
          verifyOwnedChild(guard, identity, read);
          guard.kill("SIGTERM");
          receipt.cleanup = (await waitExit(guard))
            ? "owned-guard-stopped"
            : "guard-close-unconfirmed";
        } catch {
          receipt.cleanup = "guard-identity-unconfirmed";
        }
      }
      receipt.safe =
        !receipt.earlyExit &&
        ["guard-exited", "owned-guard-stopped"].includes(receipt.cleanup);
      return receipt;
    },
  };
}
