// Credential-free executable fixture only: real Python scheduler -> phase -> harmless Node.
// Never imports the capture runtime or starts a native power guard.
import { fork } from "node:child_process";
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sha256 } from "./recorded-build.mjs";
import { admitDiagnostic } from "./setup-diagnostic02-wrapper.mjs";
import {
  DIAGNOSTIC_BOUNDARY,
  createDiagnosticStore,
  verifyDiagnosticBoundary,
  awaitDiagnosticGuard,
} from "./setup-diagnostic02-control.mjs";
import { verifyOwnedChild, readOwnedProcess } from "./owned-sleep-guard.mjs";
const root = process.env.S3_OFFLINE_CHAIN_ROOT;
if (
  !root ||
  !realpathSync(root).startsWith(
    realpathSync(tmpdir()) + "/s3-diagnostic02-chain-",
  )
)
  throw Error("DisposableFixtureRootRequired");
const store = createDiagnosticStore(join(root, "state"));
const verify = () =>
  verifyDiagnosticBoundary(undefined, { requireRelease: false });
const hash = () => sha256(readFileSync(DIAGNOSTIC_BOUNDARY));
if (process.argv[2] === "phase") {
  const report = await admitDiagnostic({
    store,
    checkBoundary: verify,
    boundaryHash: hash,
    readOwner: () => readFileSync(join(root, "scheduler/owner"), "utf8"),
    createChild: () =>
      fork(import.meta.filename, ["5", "1"], {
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
          return receipt;
        },
      };
    },
    persist: (report) =>
      writeFileSync(
        join(root, "phase.json"),
        JSON.stringify(report, null, 2) + "\n",
        { flag: "wx" },
      ),
  });
  process.exitCode = report.fullSuccess ? 0 : 1;
} else if (process.argv[2] === "5" && process.argv[3] === "1") {
  const admission = await awaitDiagnosticGuard({
    checkBoundary: verify,
    readState: () => store.read(),
  });
  const actual = readOwnedProcess(process.pid);
  writeFileSync(
    join(root, "harmless-child.json"),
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
  // Synthetic runtime result solely for supervisor control flow, never a capture/cleanup claim.
  store.update(admission, { status: "running", runtimeStatus: "passed" });
  if (process.connected) process.disconnect();
} else throw Error("OfflineFixtureModeRequired");
