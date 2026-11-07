// Credential-free executable fixture only: real Python scheduler -> phase -> harmless Node.
// Never imports the capture runtime or starts a native power guard.
import { fork } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { openRemainingAttempt } from "./remaining-setup-ledger.mjs";
import { offlineSafeReceipt } from "./remaining-setup-test-fixture.mjs";
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sha256 } from "./recorded-build.mjs";
import { admitRemaining } from "./remaining-setup-wrapper.mjs";
import {
  REMAINING_BOUNDARY,
  createRemainingStore,
  verifyRemainingBoundary,
  awaitRemainingGuard,
} from "./remaining-setup-control.mjs";
import { verifyOwnedChild, readOwnedProcess } from "./owned-sleep-guard.mjs";
const root = process.env.S3_OFFLINE_CHAIN_ROOT;
if (
  !root ||
  !realpathSync(root).startsWith(
    realpathSync(tmpdir()) + "/s3-remaining-chain-",
  )
)
  throw Error("DisposableFixtureRootRequired");
const number = Number(process.argv[3]);
const store = createRemainingStore(number, join(root, "state"));
const verify = () =>
  verifyRemainingBoundary(undefined, { requireRelease: false });
const hash = () => sha256(readFileSync(REMAINING_BOUNDARY));
if (process.argv[2] === "phase") {
  const report = await admitRemaining(number, {
    store,
    checkBoundary: verify,
    boundaryHash: hash,
    readOwner: () => readFileSync(join(root, "scheduler/owner"), "utf8"),
    createChild: () =>
      fork(import.meta.filename, ["5", String(number)], {
        cwd: process.cwd(),
        execPath: process.execPath,
        env: { ...process.env, S3_OFFLINE_CHAIN_ROOT: root },
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      }),
    startGuard: async (child, expected) => {
      verifyOwnedChild(child, expected);
      const receipt = {
        kind: "OFFLINE no-power guard",
        childReverified: true,
        nativeGuardCreated: false,
        safe: false,
      };
      return {
        receipt,
        assertLive() {
          verifyOwnedChild(child, expected);
        },
        async close() {
          receipt.safe = child.exitCode === 0;
          receipt.earlyExit = false;
          receipt.cleanup = "guard-exited";
          return receipt;
        },
      };
    },
    persist: (report) =>
      writeFileSync(
        store.paths.supervision,
        JSON.stringify(
          {
            ...report,
            operation: number,
            kind: "OFFLINE remaining supervision",
          },
          null,
          2,
        ) + "\n",
        { flag: "wx" },
      ),
  });
  process.exitCode = report.fullSuccess ? 0 : 1;
} else if (
  process.argv[2] === "5" &&
  /^([2-9]|10)$/.test(process.argv[3] ?? "")
) {
  const admission = await awaitRemainingGuard({
    checkBoundary: verify,
    readState: () => store.read(),
  });
  const actual = readOwnedProcess(process.pid);
  writeFileSync(
    join(store.paths.operationRoot, "harmless-child.json"),
    JSON.stringify(
      {
        kind: "OFFLINE harmless waiting Node",
        identity: actual,
        tokenHandshakeMatched: true,
        authOrNetworkCalls: 0,
        nativeGuardCreated: false,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
  const attempt = openRemainingAttempt(admission, store),
    plan = attempt.loadPlan(),
    receipt = offlineSafeReceipt(plan, admission);
  if (process.env.S3_OFFLINE_CHAIN_SCENARIO === "bad-response")
    receipt.authDrainSummary.deliveries[0].fulfilled = false;
  mkdirSync(dirname(store.paths.runtime), { recursive: true });
  writeFileSync(store.paths.runtime, JSON.stringify(receipt, null, 2) + "\n", {
    flag: "wx",
  });
  try {
    attempt.finish(store.paths.runtime);
  } catch {
    process.exitCode = 1;
  }
  if (process.connected) process.disconnect();
} else throw Error("OfflineFixtureModeRequired");
