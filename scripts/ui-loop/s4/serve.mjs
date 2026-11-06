// Persistent production server on the assigned port, with owned PID provenance.
// Builds and browser phases remain separate shared-lock commands.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { buildEvidence } from "./build-evidence.mjs";
const dir = process.argv[2];
if (!dir) throw Error("Pass the built loop directory");
const identity = buildEvidence(dir, { requireServer: false });
const child = spawn(
  process.execPath,
  [
    "node_modules/next/dist/bin/next",
    "start",
    "--hostname",
    "127.0.0.1",
    "--port",
    "3174",
  ],
  {
    env: {
      ...process.env,
      NEXT_DIST_DIR: ".next-loop",
      NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3174",
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
const record = {
  ...identity,
  pid: child.pid,
  port: 3174,
  startedAt: new Date().toISOString(),
};
let ready = false;
child.stdout.on("data", (data) => {
  process.stdout.write(data);
  if (!ready && data.toString().includes("Ready")) {
    ready = true;
    writeFileSync(
      `${dir}/server-build.json`,
      JSON.stringify(record, null, 2) + "\n",
    );
  }
});
child.stderr.pipe(process.stderr);
process.on("SIGTERM", () => child.kill("SIGTERM"));
process.on("SIGINT", () => child.kill("SIGINT"));
const code = await new Promise((done, fail) => {
  child.on("close", done);
  child.on("error", fail);
});
if (ready)
  writeFileSync(
    `${dir}/server-build.json`,
    JSON.stringify(
      {
        ...record,
        endedAt: new Date().toISOString(),
        exitCode: code,
      },
      null,
      2,
    ) + "\n",
  );
process.exitCode = code ?? 1;
