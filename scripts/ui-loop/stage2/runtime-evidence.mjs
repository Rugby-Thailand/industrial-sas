#!/usr/bin/env node
// Record exact executed caller titles, with the boundary between mocked caller
// tests and browser evidence explicit. Run after the bounded focused test phase.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const loop = process.argv[2];
if (!/^\d+$/.test(loop ?? "")) throw Error("Provide loop number");
const dir = `output/ui-loop/s2/loop-${loop}`;
const commands = existsSync(`${dir}/test-commands.json`)
  ? JSON.parse(readFileSync(`${dir}/test-commands.json`, "utf8"))
  : [];
const tests = JSON.parse(readFileSync(`${dir}/tests.json`, "utf8"));
const attempts = [
  { file: `${dir}/tests.json`, data: tests },
  ...process.argv
    .slice(3)
    .map((file) => ({ file, data: JSON.parse(readFileSync(file, "utf8")) })),
];
const suites = new Map(
  attempts.flatMap(({ data }) =>
    data.testResults.map((suite) => [suite.name, suite]),
  ),
);
const assertions = [...suites.values()].flatMap(
  (suite) => suite.assertionResults,
);
const callerCases = [...suites.values()].flatMap((suite) =>
  suite.assertionResults
    .filter((test) =>
      /back|forward|cancel|close|draft|pending|complet|refresh|unmount|abort|late|discard|origin|locale|query|hash/i.test(
        test.title,
      ),
    )
    .map((test) => ({
      file: suite.name.replace(process.cwd() + "/", ""),
      case: test.title,
      status: test.status,
    })),
);
writeFileSync(
  `${dir}/runtime-qa.json`,
  JSON.stringify(
    {
      sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim(),
      evidence:
        "Executed Vitest caller tests; hardware/network dependencies mocked as defined by each test. Browser runtime evidence is recorded separately and appended after execution.",
      commands,
      command:
        commands[0]?.command.join(" ") ??
        `VITEST_MAX_WORKERS=1 pnpm exec vitest run src/features/finishedGoods/jobScan src/features/finishedGoods/PackageScanScreen.test.tsx src/features/finishedGoods/BarcodeCameraBox.test.tsx src/features/finishedGoods/BarcodeImagePicker.test.tsx --reporter=json --outputFile=${dir}/tests.json`,
      tests: {
        total: assertions.length,
        passed: assertions.filter((test) => test.status === "passed").length,
        failed: assertions.filter((test) => test.status === "failed").length,
        reconciliation:
          "Latest executed result per test file; all earlier attempts retained below.",
      },
      attempts: attempts.map(({ file, data }) => ({
        file,
        total: data.numTotalTests,
        passed: data.numPassedTests,
        failed: data.numFailedTests,
      })),
      callerCases,
      limits: [
        "Admin browser persona only",
        "Emulated camera and viewport do not establish physical hardware or worker field behavior",
        "Unit test assertions are not a substitute for real browser runtime evidence",
      ],
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `Recorded ${callerCases.length} exact caller cases across ${attempts.length} retained attempts`,
);
