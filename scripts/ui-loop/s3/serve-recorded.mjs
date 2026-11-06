// Starts only this stage's recorded frontend. Never builds, kills, or changes backend state.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { relative } from "node:path";
import { recordedBuild } from "./recorded-build.mjs";
const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "")) throw Error("Expected numeric loop");
const record = recordedBuild(loop);
await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once("error", reject);
  probe.listen(3173, "127.0.0.1", () => probe.close(resolve));
});
const child = spawn(
  "node",
  ["node_modules/next/dist/bin/next", "start", "--port", "3173"],
  {
    env: {
      ...process.env,
      NEXT_DIST_DIR: relative(process.cwd(), record.distDir),
      NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3173",
    },
    stdio: "inherit",
  },
);
writeFileSync(
  `output/ui-loop/s3/loop-${loop}/app-process.json`,
  JSON.stringify(
    {
      ownerPid: process.pid,
      appPid: child.pid,
      cwd: process.cwd(),
      distDir: record.distDir,
      buildId: record.build.buildId,
      buildFingerprint: record.fingerprint,
    },
    null,
    2,
  ) + "\n",
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => child.kill(signal));
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("close", (code) => {
  process.exitCode = code ?? 1;
});
